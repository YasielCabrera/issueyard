// Helpers shared by spikes Q2 and Q6: a Switchboard under the enforcement
// settings of 14 §3, client peers built as Connect builds its reactor, and an
// observer that keeps `deniedReason`, which the two-reactor harness omits.
import type { IReactorClient } from "@powerhousedao/reactor";
import type { DocumentModelModule, Operation } from "document-model";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type {
  RenownDouble,
  TestIdentity,
} from "../../tests/harness/renown/index.js";
import {
  REPO_ROOT,
  startTestSwitchboard,
  type FeatureFlags,
  type TestPackage,
  type TestSwitchboard,
} from "../../tests/harness/switchboard/index.js";
import {
  startClientPeer,
  switchboardSyncManager,
  type ClientPeer,
} from "../../tests/harness/two-reactors/index.js";
import { Spike } from "../q18/model/index.js";

export const SPIKE_MODEL = join(REPO_ROOT, "spikes/q18/model/index.ts");
export const GROUP_TYPE = "powerhouse/reactor-group";

export function powerhouseVersion(): string {
  return (
    JSON.parse(
      readFileSync(
        join(REPO_ROOT, "node_modules/@powerhousedao/reactor/package.json"),
        "utf8",
      ),
    ) as { version: string }
  ).version;
}

/** The Switchboard settings of 14 §3 that this harness can set, all on. */
export function enforcedAuth(operator: TestIdentity) {
  return {
    enabled: true,
    resolveIdentity: true,
    admins: [operator.address],
    documentPermissions: { enabled: true },
    defaultProtection: true,
    requireAuthenticatedCaller: true,
  };
}

export async function startEnforcedSwitchboard(options: {
  renown: RenownDouble;
  operator: TestIdentity;
  signInAs: string;
  package?: TestPackage;
}): Promise<TestSwitchboard> {
  return startTestSwitchboard({
    renown: options.renown,
    signInAs: options.signInAs,
    package: options.package ?? { documentModels: SPIKE_MODEL },
    auth: enforcedAuth(options.operator),
  });
}

/** A GraphQL call to the Switchboard as `who`, with the bearer token Connect sends. */
export async function gql(
  switchboard: TestSwitchboard,
  who: TestIdentity | null,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<{ status: number; body: unknown }> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (who) {
    headers.authorization = `Bearer ${await who.bearerToken()}`;
  }
  const response = await fetch(switchboard.graphqlUrl, {
    method: "POST",
    headers,
    body: JSON.stringify({ query, variables }),
  });
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // keep the text
  }
  return { status: response.status, body };
}

/** The drive gate: the operator (in ADMINS) grants WRITE in the permission tables. */
export async function grantWrite(
  switchboard: TestSwitchboard,
  operator: TestIdentity,
  documentId: string,
  address: string,
) {
  return gql(
    switchboard,
    operator,
    `mutation($d: String!, $a: String!) {
      grantDocumentPermission(documentIdOrSlug: $d, userAddress: $a, permission: WRITE) { permission }
    }`,
    { d: documentId, a: address },
  );
}

export async function groupModule(
  switchboard: TestSwitchboard,
): Promise<DocumentModelModule> {
  return switchboard.client.read.getDocumentModelModule(GROUP_TYPE);
}

/**
 * A peer built as Connect builds its reactor. Connect registers the
 * reactor-group model through `@powerhousedao/powerhouse-vetra-packages`, so
 * the peer registers it too.
 */
export async function startPeer(options: {
  name: string;
  identity: TestIdentity;
  renown: RenownDouble;
  switchboard: TestSwitchboard;
  group: DocumentModelModule;
  featureFlags?: Partial<FeatureFlags>;
}): Promise<ClientPeer> {
  return startClientPeer({
    name: options.name,
    identity: options.identity,
    renown: options.renown,
    switchboard: options.switchboard,
    documentModels: [Spike, options.group],
    featureFlags: options.featureFlags,
  });
}

export type SeenOperation = {
  scope: string;
  index: number;
  skip: number;
  type: string;
  input: unknown;
  error: string | null;
  deniedReason: string | null;
  signer: string | null;
};

export async function operationsOf(
  client: IReactorClient,
  documentId: string,
  scope: string,
): Promise<SeenOperation[]> {
  const page = await client.read
    .getOperations(documentId, { scopes: [scope] }, undefined, {
      cursor: "",
      limit: 500,
    })
    .catch(() => ({ results: [] as Operation[] }));
  return page.results.map((operation: Operation) => ({
    scope,
    index: operation.index,
    skip: operation.skip,
    type: operation.action.type,
    input: operation.action.input,
    error: operation.error ?? null,
    deniedReason:
      (operation as Operation & { deniedReason?: string }).deniedReason ?? null,
    signer:
      operation.action.context?.signer?.user?.address?.toLowerCase() ?? null,
  }));
}

export type Side = {
  present: boolean;
  state: unknown;
  auth: unknown;
  operations: SeenOperation[];
  syncStatus: string | null;
  deadLetters: {
    errorSource: string;
    errorType: string;
    errorMessage: string;
  }[];
};

type SyncManagerLike = ReturnType<typeof switchboardSyncManager>;

async function deadLetters(sync: SyncManagerLike, documentId: string) {
  const letters: Side["deadLetters"] = [];
  for (const remote of sync.list()) {
    const page = await sync.listDeadLetters(remote.meta.name, undefined, 100);
    for (const letter of page.results) {
      if (letter.documentId !== documentId) {
        continue;
      }
      letters.push({
        errorSource: String(letter.errorSource),
        errorType: String(letter.errorType),
        errorMessage: String(letter.errorMessage).slice(0, 600),
      });
    }
  }
  return letters;
}

export async function sideOf(
  client: IReactorClient,
  sync: SyncManagerLike,
  documentId: string,
  scopes = ["global", "auth"],
): Promise<Side> {
  const document = await client.read.get(documentId).catch(() => undefined);
  const operations: SeenOperation[] = [];
  for (const scope of scopes) {
    operations.push(...(await operationsOf(client, documentId, scope)));
  }
  const state = document?.state as
    | { global?: unknown; auth?: unknown }
    | undefined;
  return {
    present: Boolean(document),
    state: state?.global ?? null,
    auth: state?.auth ?? null,
    operations,
    syncStatus: sync.getSyncStatus(documentId) ?? null,
    deadLetters: await deadLetters(sync, documentId),
  };
}

/** The Switchboard and each peer, for one document. */
export async function observeAll(
  switchboard: TestSwitchboard,
  peers: ClientPeer[],
  documentId: string,
  scopes?: string[],
): Promise<Record<string, Side>> {
  const result: Record<string, Side> = {
    switchboard: await sideOf(
      switchboard.client,
      switchboardSyncManager(switchboard),
      documentId,
      scopes,
    ),
  };
  for (const peer of peers) {
    result[peer.name] = await sideOf(
      peer.client,
      peer.syncManager,
      documentId,
      scopes,
    );
  }
  return result;
}

/**
 * Pulls on online peers until, for every document, each side's operation
 * counts and every mailbox stop changing for three rounds. Returns false on
 * timeout instead of throwing, so a stuck sync is recorded, not fatal.
 */
export async function settle(
  switchboard: TestSwitchboard,
  peers: ClientPeer[],
  documentIds: string[],
  timeoutMs = 30_000,
): Promise<boolean> {
  const serverSync = switchboardSyncManager(switchboard);
  const deadline = Date.now() + timeoutMs;
  let last = "";
  let stable = 0;
  while (Date.now() < deadline) {
    const online = peers.filter((peer) => peer.link.online);
    for (const peer of online) {
      for (const remote of peer.syncManager.list()) {
        peer.syncManager.triggerPull(remote.meta.name);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
    const parts: string[] = [];
    for (const id of documentIds) {
      for (const client of [
        switchboard.client,
        ...online.map((peer) => peer.client),
      ]) {
        const document = await client.read.get(id).catch(() => undefined);
        parts.push(JSON.stringify(document?.header.revision ?? null));
      }
    }
    const remotes = [
      ...online.flatMap((peer) => peer.syncManager.list()),
      ...serverSync.list(),
    ];
    const busy = online
      .flatMap((peer) => peer.syncManager.list())
      .some(
        (remote) =>
          remote.channel.inbox.items.length > 0 ||
          remote.channel.outbox.items.length > 0,
      );
    for (const remote of remotes) {
      parts.push(
        `${remote.channel.inbox.items.length}:${remote.channel.outbox.items.length}:${remote.channel.deadLetter.items.length}`,
      );
    }
    const current = parts.join("|");
    stable = current === last && !busy ? stable + 1 : 0;
    last = current;
    if (stable >= 3) {
      return true;
    }
  }
  return false;
}

/** Shortens long signatures and keys so the report stays readable. */
export function shorten(value: unknown): string {
  return JSON.stringify(
    value,
    (_key, entry: unknown) =>
      typeof entry === "string" && entry.length > 120 && !/\s/.test(entry)
        ? `${entry.slice(0, 60)}…`
        : entry,
    2,
  );
}
