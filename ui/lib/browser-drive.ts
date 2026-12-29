import { driveText } from "../strings/drive.js";
import {
  ambientRenownTokenProvider,
  DriveCollectionId,
  getPHStore,
} from "@powerhousedao/reactor-browser";
import type {
  ISyncAdmin,
  ISyncInspector,
  ISyncManager,
} from "@powerhousedao/reactor";
import { getFullReactorClient } from "./reactor.js";
import { sessionAddress } from "./browser-profile.js";
import { WORKSPACE_TYPE } from "./workspace.js";
import { originOf, publicOwner, type Owner } from "./organization-owner.js";

/** Resolve exactly once, without permitting a drive response to change hosts. */
export async function resolveDriveEndpoint(
  owner: string,
  driveId: string,
  token = ambientRenownTokenProvider,
  fetchFn = fetch,
) {
  const origin = originOf(owner);
  if (!driveId || /[./?#:\\]/.test(driveId))
    throw new Error(driveText("drive.attach.invalid"));
  const credential = await token();
  if (!credential) throw new Error(driveText("drive.attach.signIn"));
  const response = await fetchFn(`${origin}/d/${encodeURIComponent(driveId)}`, {
    redirect: "error",
    cache: "no-store",
    credentials: "omit",
    signal: AbortSignal.timeout(15000),
    headers: { authorization: "Bearer " + credential },
  });
  if (!response.ok) throw new Error(driveText("drive.attach.unavailable"));
  const info = (await response.json()) as {
    id?: string;
    graphqlEndpoint?: string;
  };
  if (info.id !== driveId || info.graphqlEndpoint !== origin + "/graphql/r")
    throw new Error(driveText("drive.attach.endpoint"));
  return info.graphqlEndpoint;
}

type SyncManager = ISyncManager & ISyncInspector & ISyncAdmin;

const syncManager = () =>
  getPHStore()?.reactorClientModule?.reactorModule?.syncModule?.syncManager as
    | SyncManager
    | undefined;

const remotesOf = (driveId: string) => {
  const { key } = DriveCollectionId.forDrive(driveId);
  return (syncManager()?.list() ?? []).filter(
    (r) => r.meta.collectionId.key === key,
  );
};
const urlOf = (remote: ReturnType<typeof remotesOf>[number]) =>
  (remote.meta.channelConfig.parameters as { url?: string }).url;

export type DriveSource =
  | { kind: "server"; origin: string }
  | { kind: "local" }
  | { kind: "detached" };

const NAMES = "issueyard:connections:v1";

function savedNames(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(NAMES) ?? "{}") as Record<
      string,
      string
    >;
  } catch {
    return {};
  }
}

/** Keeps a drive syncing, and says whether it has a connection.
 *
 * Reactor stops retrying for up to five minutes. It also forgets a connection
 * that fails on its first request, but keeps the record, so the connection can
 * be rebuilt from the position it reached. `list()` doesn't show a rebuilt
 * connection until the page loads again, so ask the worker by name. */
export async function pullDrive(driveId: string) {
  const sync = syncManager();
  if (!sync) return false;
  const names = savedNames();
  const listed = remotesOf(driveId)[0]?.meta.name;
  if (listed && names[driveId] !== listed)
    localStorage.setItem(
      NAMES,
      JSON.stringify({ ...names, [driveId]: listed }),
    );
  const name = listed ?? names[driveId];
  if (!name) return false;
  const remote = await sync.inspectRemote(name).catch(() => undefined);
  try {
    if (!remote) await sync.resetChannel(name);
    else if (remote.connection.snapshot.state === "error")
      sync.triggerPull(name);
    return true;
  } catch {
    return false;
  }
}

/** After a restart, Reactor sends the edits made offline only if the server
 * acknowledged an earlier one. Rebuilding the connection sends them all. */
export async function sendFirstEdits(driveId: string) {
  const sync = syncManager();
  const [remote] = remotesOf(driveId);
  // A connection made on this page still has its whole queue.
  if (!sync || !remote || savedNames()[driveId] !== remote.meta.name) return;
  const { outboxCursor, mailboxDepths } = await sync.inspectRemote(
    remote.meta.name,
  );
  if (!outboxCursor.cursorOrdinal && !mailboxDepths.outbox)
    await sync.resetChannel(remote.meta.name);
}

let reconnecting = false;
export const isReconnecting = () => reconnecting;

/** Starts Reactor again. Synced changes are stored in this browser, so the
 * reload doesn't ask about the ones that still wait for the server. */
export function reconnectDrive() {
  reconnecting = true;
  location.reload();
}

/** Where a drive that this account has not approved comes from. */
export async function driveSource(driveId: string): Promise<DriveSource> {
  const url = remotesOf(driveId).map(urlOf).find(Boolean);
  if (url) return { kind: "server", origin: new URL(url).origin };
  // Reactor drops a connection that the server refused, or that it could not
  // reach, until Connect reloads. An organization is made on a server, so a
  // drive that holds one is never local.
  const root = await getFullReactorClient()?.read.get(driveId);
  const { nodes = [] } =
    (root?.state as { global?: { nodes?: { documentType?: string }[] } })
      ?.global ?? {};
  return {
    kind: nodes.some((node) => node.documentType === WORKSPACE_TYPE)
      ? "detached"
      : "local",
  };
}

const pending = new Map<string, { key: string; promise: Promise<void> }>();

/** Same Reactor registration as addRemoteDrive, with ID, endpoint and existing-remote checks before add. */
export function attachBrowserDrive(
  owner: Owner,
  driveId: string,
  current: () => boolean = () => true,
) {
  const origin = originOf(owner.origin);
  const address = sessionAddress();
  const key = JSON.stringify([origin, owner.appKey, address]);
  const held = pending.get(driveId);
  if (held) {
    if (held.key !== key)
      return Promise.reject(new Error(driveText("drive.attach.conflict")));
    return held.promise;
  }
  const promise = attach(
    owner,
    driveId,
    () => !!address && address === sessionAddress() && current(),
  ).finally(() => pending.delete(driveId));
  pending.set(driveId, { key, promise });
  return promise;
}

async function attach(owner: Owner, driveId: string, current: () => boolean) {
  const origin = originOf(owner.origin);
  if (!current() || !owner.appKey)
    throw new Error(driveText("drive.attach.identity"));
  const identity = await publicOwner(origin);
  if (
    !current() ||
    identity.appKey !== owner.appKey ||
    identity.trustedTeamMode !== false
  )
    throw new Error(driveText("drive.attach.identity"));
  const client = getFullReactorClient();
  const sync = syncManager();
  if (!client || !sync) throw new Error(driveText("drive.attach.worker"));
  const collection = DriveCollectionId.forDrive(driveId);
  const check = () => {
    if (!current()) throw new Error(driveText("drive.attach.account"));
    const remotes = remotesOf(driveId);
    if (remotes.some((r) => urlOf(r) !== origin + "/graphql/r"))
      throw new Error(driveText("drive.attach.otherOwner"));
    return remotes;
  };
  const added = check();
  if (
    !added.length &&
    (await client.read.find({ ids: [driveId] })).results.length
  )
    throw new Error(driveText("drive.attach.local"));
  if (added.length) {
    // Connect's Add drive already made the connection. A second one would
    // send the drive's whole history back.
    for (const remote of added) sync.triggerPull(remote.meta.name);
  } else {
    const url = await resolveDriveEndpoint(origin, driveId);
    if (!check().length)
      await sync.add("issueyard:" + crypto.randomUUID(), collection, {
        type: "gql",
        parameters: { url, retryMaxDelayMs: 15000 },
      });
  }
  // A member can receive CREATE before the role roster that authorizes
  // reads. The original Created event is then invisible to that member and
  // will never repeat. Wait for an actual readable root, including on retry.
  const deadline = Date.now() + 60000;
  for (;;) {
    check();
    const root = await client.read.get(driveId).catch(() => undefined);
    if (root) {
      if (
        root.header.id !== driveId ||
        !["powerhouse/reactor-drive", "powerhouse/document-drive"].includes(
          root.header.documentType,
        )
      )
        throw new Error(driveText("drive.attach.unexpected"));
      break;
    }
    if (Date.now() >= deadline)
      throw new Error(driveText("drive.attach.retry"));
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  if (!check().length) throw new Error(driveText("drive.attach.missing"));
}
