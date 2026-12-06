// The steps of moving a workspace to a cloud home, in the order of 02 "Moving a workspace to a cloud home", as the owner's Connect runs them. The Switchboards do the phases; Connect carries the drives between them and signs `SET_SWITCHBOARD`.
import { DriveCollectionId, getPHStore } from "@powerhousedao/reactor-browser";
import { errorCodeOf } from "../../lib/errors.js";
import type { IndexApi } from "../../lib/index-api.js";
import { sameHome } from "../../lib/home-store.js";
import type { Role, WorkspaceDocument } from "../../lib/workspace.js";
import { atLeast } from "../../lib/workspace.js";

export type MoveIdentity = {
  address?: string | null;
  appKey: string;
  url?: string | null;
};

/** What decides whether Settings offers the move (04 "Moving a workspace to a cloud home"). */
export type MoveFacts = {
  role: Role | null;
  /** The key of the Switchboard that owns the workspace, from the workspace document. */
  ownerKey: string | undefined;
  /** This desktop's Switchboard key; undefined on a browser-only Connect, which has none. */
  localKey: string | undefined;
  /** The home the account document names. */
  homeUrl: string | null;
  /** The origin of this desktop's Switchboard. */
  localOrigin: string | undefined;
};

/** An owner, on the desktop that owns the workspace, when the account's home is a hosted Switchboard. */
export function moveOffered(facts: MoveFacts): boolean {
  return (
    atLeast(facts.role, "owner") &&
    facts.localKey !== undefined &&
    facts.ownerKey === facts.localKey &&
    facts.homeUrl !== null &&
    facts.localOrigin !== undefined &&
    !sameHome(facts.homeUrl, facts.localOrigin)
  );
}

export const ownerKeyOf = (workspace: WorkspaceDocument): string | undefined =>
  workspace.state.global.switchboard?.appKey;

export type MoveDeps = {
  workspaceId: string;
  /** The drives to carry: the workspace's own and each restricted project's. */
  driveIds: readonly string[];
  local: IndexApi;
  localUrl: string;
  cloud: IndexApi;
  cloudUrl: string;
  /** Adds the cloud as a second remote of each drive, beside the desktop's. */
  carry(cloudUrl: string, driveIds: readonly string[]): Promise<void>;
  /** Removes the remotes `carry` added. */
  uncarry(driveIds: readonly string[]): Promise<void>;
  /** The owner's own `SET_SWITCHBOARD` on the workspace document. */
  sign(identity: MoveIdentity): Promise<void>;
  pause?: (ms: number) => Promise<void>;
};

export type MoveStep = "prepare" | "freeze" | "copy" | "handover" | "finalize";

const RETRIES = 30;
const ARRIVAL_RETRIES = 150;
const PAUSE_MS = 2000;
const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

const call = (api: IndexApi, deps: MoveDeps, phase: string, peerUrl: string) =>
  api.moveWorkspace({
    workspaceId: deps.workspaceId,
    phase: phase as never,
    peerUrl,
  });

/**
 * Steps 1 to 5: reserve on the cloud, freeze this desktop, carry the drives,
 * then ask the cloud again until it holds the workspace, which makes it
 * reserve the slug and protect the drives. Returns what `SET_SWITCHBOARD` names.
 */
export async function startMove(
  deps: MoveDeps,
  onStep: (step: MoveStep) => void = () => undefined,
): Promise<MoveIdentity> {
  onStep("prepare");
  const first = await call(deps.cloud, deps, "PREPARE", deps.localUrl);
  onStep("freeze");
  await call(deps.local, deps, "FREEZE", deps.cloudUrl);
  onStep("copy");
  await deps.carry(deps.cloudUrl, deps.driveIds);
  const pause = deps.pause ?? sleep;
  let arrived = await call(deps.cloud, deps, "PREPARE", deps.localUrl);
  for (let attempt = 1; arrived.pendingOperations > 0; attempt += 1) {
    if (attempt >= ARRIVAL_RETRIES)
      throw new Error("The workspace didn't reach the cloud home in time.");
    await pause(PAUSE_MS);
    arrived = await call(deps.cloud, deps, "PREPARE", deps.localUrl);
  }
  const identity = arrived.switchboard ?? first.switchboard;
  if (!identity) throw new Error("The cloud home named no identity.");
  return identity;
}

/**
 * Step 6 to 8: the owner signs `SET_SWITCHBOARD`, the desktop admits the
 * cloud's bot and becomes its replica, and the cloud takes over. The cloud's
 * `FINALIZE` is tried again while the change has not reached it.
 */
export async function handOver(
  deps: MoveDeps,
  identity: MoveIdentity,
  onStep: (step: MoveStep) => void = () => undefined,
): Promise<void> {
  const pause = deps.pause ?? sleep;
  onStep("handover");
  await deps.sign(identity);
  await call(deps.local, deps, "FINALIZE", deps.cloudUrl);
  onStep("finalize");
  for (let attempt = 1; ; attempt += 1) {
    try {
      await call(deps.cloud, deps, "FINALIZE", deps.localUrl);
      return;
    } catch (error) {
      const retry =
        errorCodeOf(error as Error) === "MOVE_NOT_READY" && attempt < RETRIES;
      if (!retry) throw error;
      await pause(PAUSE_MS);
    }
  }
}

/** Undoes steps 1 to 5 on both Switchboards; `MOVE_FINAL` once the cloud owns the workspace. */
export async function cancelMove(deps: MoveDeps): Promise<void> {
  await deps.uncarry(deps.driveIds);
  await call(deps.cloud, deps, "CANCEL", deps.localUrl);
  await call(deps.local, deps, "CANCEL", deps.cloudUrl);
}

type Remote = {
  meta: {
    name: string;
    collectionId: { equals(other: unknown): boolean };
    peer?: { manifest?: unknown };
  };
};
type SyncManager = {
  list(): Remote[];
  add(
    name: string,
    collection: unknown,
    channel: { type: "gql"; parameters: { url: string } },
    filter?: unknown,
    options?: unknown,
    id?: string,
    peer?: unknown,
  ): Promise<unknown>;
  remove(name: string): Promise<unknown>;
};

const carrierName = (driveId: string) => `move:${driveId}`;

function syncManager(): SyncManager {
  const sync = (
    getPHStore() as
      | {
          reactorClientModule?: {
            reactorModule?: { syncModule?: { syncManager?: SyncManager } };
          };
        }
      | undefined
  )?.reactorClientModule?.reactorModule?.syncModule?.syncManager;
  if (!sync) throw new Error("Sync isn't started in this Connect.");
  return sync;
}

/**
 * The real carrier: a second remote of each drive on the cloud, beside the
 * desktop's. `addRemoteDrive` would add none, because it skips a drive that
 * already has a remote. The cloud holds none of the drive yet, so no exchange
 * has told the new remote what the cloud supports, and a remote with an
 * unknown peer holds every document back. The desktop's manifest is passed
 * instead: the move needs both Switchboards on the same release (15 "Move a
 * workspace to a cloud home", step 1).
 */
export const carryDrives: MoveDeps["carry"] = async (cloudUrl, driveIds) => {
  const sync = syncManager();
  const url = `${new URL(cloudUrl).origin}/graphql`;
  for (const driveId of driveIds) {
    const name = carrierName(driveId);
    if (sync.list().some((remote) => remote.meta.name === name)) continue;
    const collection = DriveCollectionId.forDrive(driveId);
    const manifest = sync
      .list()
      .find((remote) => remote.meta.collectionId.equals(collection))?.meta
      .peer?.manifest;
    await sync.add(
      name,
      collection,
      { type: "gql", parameters: { url } },
      undefined,
      undefined,
      undefined,
      manifest,
    );
  }
};

export const uncarryDrives: MoveDeps["uncarry"] = async (driveIds) => {
  const sync = syncManager();
  for (const driveId of driveIds) {
    const name = carrierName(driveId);
    if (sync.list().some((remote) => remote.meta.name === name))
      await sync.remove(name);
  }
};
