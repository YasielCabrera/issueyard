import {
  ChannelScheme,
  DriveCollectionId,
  PollBehavior,
  ReactorBuilder,
  ReactorClientBuilder,
  type DeadLetterPage,
  type IEventBus,
  type InProcessReactorModule,
  type IWriteCache,
  type IReactorClient,
  type ISyncAdmin,
  type ISyncInspector,
  type ISyncManager,
  SyncStatus,
} from "@powerhousedao/reactor";
import { driveDocumentModelModule } from "@powerhousedao/shared/document-drive";
import { createRenownTrustPolicy } from "@renown/sdk/trust";
import type { DocumentModelModule, Operation } from "document-model";
import { documentModelDocumentModelModule } from "document-model";
import type { RenownDouble, TestIdentity } from "../renown/index.js";
import {
  projectFeatureFlags,
  startTestSwitchboard,
  type FeatureFlags,
  type TestSwitchboard,
  type TestSwitchboardOptions,
} from "../switchboard/index.js";

type SyncManager = ISyncManager & ISyncInspector & ISyncAdmin;

/**
 * The network between the client peer and the Switchboard. The `gql` channel
 * sends every request through `fetch`; while the link is down it fails as a
 * dropped connection does.
 */
export class Link {
  online = true;
  readonly fetch: typeof fetch = (input, init) =>
    this.online
      ? fetch(input, init)
      : Promise.reject(new TypeError("fetch failed: test link is offline"));
}

export type ObservedOperation = {
  index: number;
  /** How many earlier operations this one replaced on a reorder; 0 when none. */
  skip: number;
  type: string;
  input: unknown;
  error: string | null;
  timestampUtcMs: string;
  actionId: string;
  signerAddress: string | null;
  signerAppKey: string | null;
};

export type PeerObservation = {
  revision: number;
  state: unknown;
  operations: ObservedOperation[];
  syncStatus: SyncStatus | undefined;
  deadLetters: Pick<
    DeadLetterPage["results"][number],
    "id" | "documentId" | "errorSource" | "errorType" | "errorMessage"
  >[];
};

export type ClientPeer = {
  name: string;
  identity: TestIdentity;
  client: IReactorClient;
  syncManager: SyncManager;
  /** The reactor's event bus, for job timings (`JobExecutorEventTypes`). */
  eventBus: IEventBus;
  writeCache: IWriteCache;
  reactor: InProcessReactorModule["reactor"];
  link: Link;
  /** Adds a `gql` remote for the drive, as Connect's `addRemoteDrive` does. */
  attachDrive(driveId: string): Promise<string>;
  stop(): Promise<void>;
};

export type ClientPeerOptions = {
  name: string;
  identity: TestIdentity;
  renown: RenownDouble;
  /** Only its GraphQL URL is used, so a Switchboard started another way fits too. */
  switchboard: Pick<TestSwitchboard, "graphqlUrl">;
  /** Model modules such as `Spike`; materialized versions type-check as `object`. */
  documentModels: object[];
  featureFlags?: Partial<FeatureFlags>;
  /**
   * Changes the reactor builder after the harness has set it up, e.g. to
   * store through `withGroupCommitPGlite` as Connect does, or to set keyframes.
   */
  configureReactor?: (builder: ReactorBuilder) => void;
};

function syncManagerOf(module: { reactorModule?: unknown }): SyncManager {
  const reactorModule = module.reactorModule as
    | { syncModule?: { syncManager?: SyncManager } }
    | undefined;
  const syncManager = reactorModule?.syncModule?.syncManager;
  if (!syncManager) throw new Error("The reactor was built without sync");
  return syncManager;
}

/**
 * A reactor built the way Connect builds its own (`createBrowserReactor` in
 * @powerhousedao/connect): the CONNECT channel scheme, the user's signer, and
 * under `authEnforcement` a Renown trust policy pointed at the double. Its
 * store is an in-memory PGlite.
 */
export async function startClientPeer(
  options: ClientPeerOptions,
): Promise<ClientPeer> {
  const flags = { ...projectFeatureFlags(), ...options.featureFlags };
  const { identity, renown, switchboard } = options;
  const trustPolicy = flags.authEnforcement
    ? createRenownTrustPolicy({
        renownUrl: renown.url,
        ownSigner: identity.signer,
      })
    : undefined;
  const reactorBuilder = new ReactorBuilder()
    .withDocumentModelSources([
      driveDocumentModelModule,
      documentModelDocumentModelModule,
      ...options.documentModels,
    ] as DocumentModelModule[])
    .withExecutorConfig({ featureFlags: flags })
    // Without `aud`, as Connect's ambientRenownTokenProvider asks: the
    // Switchboard's verifier refuses a token that carries an audience.
    .withJwtHandler(() => identity.bearerToken())
    .withChannelScheme(ChannelScheme.CONNECT);
  options.configureReactor?.(reactorBuilder);
  const module = await new ReactorClientBuilder()
    .withSigner(
      trustPolicy
        ? { signer: identity.signer, trustPolicy }
        : { signer: identity.signer },
    )
    .withReactorBuilder(reactorBuilder)
    .buildModule();
  const syncManager = syncManagerOf(module);
  const inProcess = module.reactorModule as InProcessReactorModule;
  const link = new Link();
  const remotes = new Map<string, string>();
  return {
    name: options.name,
    identity,
    client: module.client,
    syncManager,
    eventBus: inProcess.eventBus,
    writeCache: inProcess.writeCache,
    reactor: inProcess.reactor,
    link,
    async attachDrive(driveId) {
      const remoteName = `${options.name}-${driveId}`;
      await syncManager.add(
        remoteName,
        DriveCollectionId.forDrive(driveId),
        {
          type: "gql",
          parameters: {
            url: switchboard.graphqlUrl,
            fetchFn: link.fetch,
            retryBaseDelayMs: 50,
            retryMaxDelayMs: 250,
          },
        },
        undefined,
        { pollBehavior: PollBehavior.Manual },
      );
      remotes.set(driveId, remoteName);
      return remoteName;
    },
    async stop() {
      // A channel left behind keeps retrying its push after the shutdown
      // and logs once the test worker has closed, which Vitest reports as
      // an unhandled error.
      for (const remoteName of remotes.values())
        await syncManager.remove(remoteName).catch(() => undefined);
      remotes.clear();
      const reactorModule = module.reactorModule as
        | { shutdown?: () => Promise<void> }
        | undefined;
      if (reactorModule?.shutdown) await reactorModule.shutdown();
      else await module.reactor.kill().completed;
    },
  };
}

/**
 * Switchboard keeps the remotes Connect registers on its own sync manager.
 * `SwitchboardReactor` doesn't type it; the object `startSwitchboard`
 * returns carries the API, whose `syncManager` is the one a subgraph gets.
 */
export function switchboardSyncManager(
  switchboard: TestSwitchboard,
): SyncManager {
  const api = (
    switchboard.handle as unknown as { api?: { syncManager?: SyncManager } }
  ).api;
  if (!api?.syncManager) throw new Error("Switchboard exposes no sync manager");
  return api.syncManager;
}

function signerOf(operation: Operation) {
  const signer = operation.action.context?.signer;
  return {
    signerAddress: signer?.user?.address?.toLowerCase() ?? null,
    signerAppKey: signer?.app?.key ?? null,
  };
}

/** Every operation of one scope, oldest first, paged as Connect's history pages. */
export async function readOperations(
  client: IReactorClient,
  documentId: string,
  scope = "global",
): Promise<ObservedOperation[]> {
  const observed: ObservedOperation[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await client.read.getOperations(
      documentId,
      { scopes: [scope] },
      undefined,
      { cursor: cursor ?? "", limit: 500 },
    );
    const operations: Operation[] = page.results;
    for (const operation of operations) {
      observed.push({
        index: operation.index,
        skip: operation.skip,
        type: operation.action.type,
        input: operation.action.input,
        error: operation.error ?? null,
        timestampUtcMs: operation.timestampUtcMs,
        actionId: operation.action.id,
        ...signerOf(operation),
      });
    }
    if (!page.nextCursor || operations.length === 0) break;
    cursor = page.nextCursor;
  }
  return observed;
}

async function deadLettersOf(syncManager: SyncManager, documentId: string) {
  const letters: PeerObservation["deadLetters"] = [];
  for (const remote of syncManager.list()) {
    const page = await syncManager.listDeadLetters(
      remote.meta.name,
      undefined,
      100,
    );
    for (const letter of page.results) {
      if (letter.documentId !== documentId) continue;
      letters.push({
        id: letter.id,
        documentId: letter.documentId,
        errorSource: letter.errorSource,
        errorType: letter.errorType,
        errorMessage: letter.errorMessage,
      });
    }
  }
  return letters;
}

export async function observe(
  client: IReactorClient,
  syncManager: SyncManager,
  documentId: string,
): Promise<PeerObservation> {
  const document = await client.read.get(documentId).catch(() => undefined);
  return {
    revision: document?.header.revision.global ?? 0,
    state: document?.state,
    operations: await readOperations(client, documentId).catch(() => []),
    syncStatus: syncManager.getSyncStatus(documentId),
    deadLetters: await deadLettersOf(syncManager, documentId),
  };
}

export type TwoReactors = {
  switchboard: TestSwitchboard;
  /** The first client peer. */
  peer: ClientPeer;
  peers: ClientPeer[];
  /** Starts another client peer, e.g. a second device or a second member. */
  addPeer(name: string, identity: TestIdentity): Promise<ClientPeer>;
  /**
   * Pulls on every online peer and waits until nothing changes for
   * `documentIds` and no mailbox between online peers holds work. Offline
   * peers, and the Switchboard's remotes for them, are left out. Throws when
   * work stays pending with nothing changing for `stallMs` (20 s), or after
   * `timeoutMs` (30 s).
   */
  settle(
    documentIds: string[],
    options?: { timeoutMs?: number; stallMs?: number },
  ): Promise<void>;
  /** The Switchboard's view, then each peer's, by peer name. */
  observe(documentId: string): Promise<Record<string, PeerObservation>>;
  stop(): Promise<void>;
};

const BUSY: readonly (SyncStatus | undefined)[] = [
  SyncStatus.Outgoing,
  SyncStatus.Incoming,
  SyncStatus.OutgoingAndIncoming,
];

type AnyRemote = ReturnType<SyncManager["list"]>[number];

function mailboxesBusy(remotes: AnyRemote[]) {
  return remotes.some(
    (remote) =>
      remote.channel.inbox.items.length > 0 ||
      remote.channel.outbox.items.length > 0,
  );
}

/**
 * A Switchboard (the owner) and client peers (Connects) joined by the `gql`
 * channel over loopback HTTP. Each peer's `link` takes it offline.
 */
export async function startTwoReactors(options: {
  renown: RenownDouble;
  user: TestIdentity;
  documentModels: object[];
  switchboard?: Omit<TestSwitchboardOptions, "renown">;
  featureFlags?: Partial<FeatureFlags>;
  configureReactor?: ClientPeerOptions["configureReactor"];
}): Promise<TwoReactors> {
  const switchboard = await startTestSwitchboard({
    renown: options.renown,
    featureFlags: options.featureFlags,
    ...options.switchboard,
  });
  const serverSync = switchboardSyncManager(switchboard);
  const peers: ClientPeer[] = [];
  const addPeer = async (name: string, identity: TestIdentity) => {
    const peer = await startClientPeer({
      name,
      identity,
      renown: options.renown,
      switchboard,
      documentModels: options.documentModels,
      featureFlags: options.featureFlags,
      configureReactor: options.configureReactor,
    });
    peers.push(peer);
    return peer;
  };
  const first = await addPeer("peer", options.user);

  const onlinePeers = () => peers.filter((peer) => peer.link.online);
  const serverRemotesForOnlinePeers = () => {
    const offlineIds = new Set(
      peers
        .filter((peer) => !peer.link.online)
        .flatMap((peer) =>
          peer.syncManager.list().map((remote) => remote.meta.id),
        ),
    );
    return serverSync
      .list()
      .filter((remote) => !offlineIds.has(remote.meta.name));
  };

  async function fingerprint(documentIds: string[]) {
    const parts: string[] = [];
    for (const id of documentIds) {
      for (const [name, client, sync] of [
        ["switchboard", switchboard.client, serverSync] as const,
        ...peers.map(
          (peer) => [peer.name, peer.client, peer.syncManager] as const,
        ),
      ]) {
        const document = await client.read.get(id).catch(() => undefined);
        parts.push(
          `${name}:${id}:${JSON.stringify(document?.header.revision ?? null)}:${sync.getSyncStatus(id)}`,
        );
      }
    }
    for (const remote of [
      ...peers.flatMap((peer) => peer.syncManager.list()),
      ...serverSync.list(),
    ]) {
      parts.push(
        `${remote.meta.name}:${remote.channel.inbox.items.length}:${remote.channel.outbox.items.length}:${remote.channel.deadLetter.items.length}`,
      );
    }
    return parts.join("|");
  }

  return {
    switchboard,
    peer: first,
    peers,
    addPeer,
    async settle(documentIds, settleOptions = {}) {
      const deadline = Date.now() + (settleOptions.timeoutMs ?? 30_000);
      const stallMs = settleOptions.stallMs ?? 20_000;
      let last = "";
      let lastChange = Date.now();
      let stableRounds = 0;
      while (stableRounds < 3) {
        if (Date.now() > deadline) {
          throw new Error(
            `settle timed out: ${await fingerprint(documentIds)}`,
          );
        }
        if (Date.now() - lastChange > stallMs) {
          throw new Error(
            `settle stalled for ${stallMs} ms: ${await fingerprint(documentIds)}`,
          );
        }
        for (const peer of onlinePeers()) {
          for (const remote of peer.syncManager.list()) {
            peer.syncManager.triggerPull(remote.meta.name);
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
        const current = await fingerprint(documentIds);
        const busy =
          mailboxesBusy([
            ...onlinePeers().flatMap((peer) => peer.syncManager.list()),
            ...serverRemotesForOnlinePeers(),
          ]) ||
          documentIds.some((id) =>
            // While a peer is offline the Switchboard holds operations for
            // it and reports OUTGOING; only online peers' statuses count then.
            [
              ...(peers.every((peer) => peer.link.online) ? [serverSync] : []),
              ...onlinePeers().map((peer) => peer.syncManager),
            ].some((sync) => BUSY.includes(sync.getSyncStatus(id))),
          );
        if (current !== last) lastChange = Date.now();
        stableRounds = current === last && !busy ? stableRounds + 1 : 0;
        last = current;
      }
    },
    async observe(documentId) {
      const result: Record<string, PeerObservation> = {
        switchboard: await observe(switchboard.client, serverSync, documentId),
      };
      for (const peer of peers) {
        result[peer.name] = await observe(
          peer.client,
          peer.syncManager,
          documentId,
        );
      }
      return result;
    },
    async stop() {
      for (const peer of peers) await peer.stop();
      await switchboard.stop();
    },
  };
}
