// The steps of moving a workspace to a cloud home, in the order of 02 "Moving a workspace to a cloud home", as the owner's Connect runs them. The Switchboards do the phases, the desktop's `FREEZE` starts carrying the drives to the cloud, and Connect signs `SET_SWITCHBOARD`.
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
  local: IndexApi;
  localUrl: string;
  cloud: IndexApi;
  cloudUrl: string;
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
 * Steps 1 to 5: reserve on the cloud, freeze this desktop, which starts
 * carrying the drives, then ask the cloud again until it holds the workspace,
 * which makes it reserve the slug and protect the drives. Returns what
 * `SET_SWITCHBOARD` names.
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

/**
 * Undoes steps 1 to 5 on both Switchboards; `MOVE_FINAL` once the cloud owns
 * the workspace. The desktop goes first: its `CANCEL` removes the remotes
 * that carry the drives, so the cloud's deletion of its copy can't reach them.
 * The order holds after the handover too: `SET_SWITCHBOARD` lands on the
 * desktop before a carrier takes it to the cloud, so the desktop answers
 * `MOVE_FINAL` before the cloud is asked to delete anything.
 */
export async function cancelMove(deps: MoveDeps): Promise<void> {
  await call(deps.local, deps, "CANCEL", deps.cloudUrl);
  await call(deps.cloud, deps, "CANCEL", deps.localUrl);
}
