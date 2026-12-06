/**
 * Owner: lane L7b. Moving a workspace to a cloud home (02 "Moving a workspace
 * to a cloud home"; 18 `moveWorkspace`). One phase per call; the owner's
 * Connect makes the calls and carries the drives in between.
 *
 * - `PREPARE`, on the cloud: checks the account, returns the identity that
 *   `SET_SWITCHBOARD` names and, once the replicated workspace has arrived,
 *   reserves its slug and protects its drives. Calling it again is how the
 *   arrival is noticed.
 * - `FREEZE`, on the desktop: sets the `moving` flag.
 * - `FINALIZE`, on the cloud once `SET_SWITCHBOARD` has replicated: rebuilds
 *   the private tables and takes ownership. On the desktop, after the same
 *   operation: adds the cloud to the bots roster and becomes its replica.
 * - `CANCEL`, before `SET_SWITCHBOARD`: undoes `PREPARE` or `FREEZE`.
 */
import { setGrant, type Action } from "document-model";
import { Account } from "../../document-models/account/index.js";
import {
  dropSlug,
  numberWaitingTickets,
  reserveSlug,
  undispatchedAllocations,
} from "../../processors/allocator/index.js";
import {
  rosterPolicy,
  setWorkspaceMoving,
  type Policy,
} from "../../processors/shared/index.js";
import {
  clearMove,
  moveOf,
  saveMove,
  sharing,
} from "../../processors/sharing/index.js";
import {
  accountInfo,
  requireBot,
  rosterActions,
  rosterAddresses,
  run,
  workspaceOf,
  type AdminContext,
  type WorkspaceState,
} from "./admin.js";
import { fail, forbidden, invalid, notFound } from "./errors.js";
import { forgetWorkspace } from "./move-forget.js";
import { attachReplica } from "./replicas.js";
import { syncOwnedNow } from "./roster-sync.js";
import { requireOwnedWorkspace } from "./owner-guard.js";
import type {
  MovePhase,
  MoveStatusRow,
  SubgraphHost,
} from "./sharing-types.js";

type Args = { workspaceId: string; phase: MovePhase; peerUrl: string };

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * The origin of the other Switchboard. The desktop's own calls need `https` or
 * loopback; the cloud only records where the desktop is, and a desktop that is
 * reachable by name (the topology's) is no reason to refuse the move.
 */
function peerOrigin(
  context: AdminContext,
  peerUrl: string,
  strict: boolean,
): string {
  let url: URL;
  try {
    url = new URL(peerUrl);
  } catch {
    return invalid("peerUrl", "The other Switchboard's URL isn't a URL.");
  }
  const local = url.protocol === "http:" && LOOPBACK.has(url.hostname);
  if (
    url.protocol !== "https:" &&
    !(local || (!strict && url.protocol === "http:"))
  )
    invalid(
      "peerUrl",
      "A move runs over https, or between this computer's own Switchboards.",
    );
  if (context.url && new URL(context.url).origin === url.origin)
    invalid(
      "peerUrl",
      "A workspace can't move to the Switchboard that owns it.",
    );
  return url.origin;
}

function requireAllowed(context: AdminContext) {
  if (
    context.allowedAccounts.length &&
    !context.allowedAccounts.includes(context.caller)
  )
    fail("ACCOUNT_NOT_ALLOWED", "This Switchboard doesn't admit this account.");
}

const identityOf = (context: AdminContext) => ({
  address: context.host.address,
  appKey: context.host.key,
  url: context.url,
});

const status = (
  phase: MovePhase,
  switchboard: MoveStatusRow["switchboard"] = null,
  pendingOperations = 0,
): MoveStatusRow => ({ phase, switchboard, pendingOperations });

/** An owner passes; another member is FORBIDDEN; anyone else can't tell the workspace exists. */
async function requireOwner(
  context: AdminContext,
  state: WorkspaceState,
): Promise<void> {
  const owners = await rosterAddresses(context, state.rosters.owners);
  if (owners.includes(context.caller)) return;
  for (const roster of ["admins", "members", "guests"] as const)
    if (
      (await rosterAddresses(context, state.rosters[roster])).includes(
        context.caller,
      )
    )
      forbidden("OWNER");
  notFound("workspace");
}

/** The workspace document this Switchboard holds, read as the bot; undefined before it arrives. */
async function heldWorkspace(context: AdminContext, workspaceId: string) {
  const document = await context.botRead
    .get(workspaceId)
    .catch(() => undefined);
  if (document?.header.documentType !== "ticket-landia/workspace")
    return undefined;
  return (document.state as unknown as { global: WorkspaceState }).global;
}

/** The drives of a workspace: its own and each restricted project's. */
async function drivesOf(
  context: AdminContext,
  workspaceId: string,
  state: WorkspaceState,
) {
  const row = await context.index
    .selectFrom("workspaces")
    .select("drive_id")
    .where("id", "=", workspaceId)
    .executeTakeFirst();
  const own = row?.drive_id ?? (await driveFromEdges(context, workspaceId));
  if (!own) return notFound("workspace");
  return {
    workspace: own,
    all: [...new Set([own, ...state.projects.map((p) => p.driveId)])],
  };
}

async function driveFromEdges(context: AdminContext, workspaceId: string) {
  const edges = (await context.botRead
    .getIncomingRelationshipEdges(workspaceId)
    .catch(() => undefined)) as
    | { results?: { sourceId: string; relationshipType: string }[] }
    | undefined;
  return edges?.results?.find(
    (edge) =>
      edge.relationshipType === "child" ||
      edge.relationshipType === "drive/child",
  )?.sourceId;
}

/** Protects the arrived drives and admits the owner, as `createWorkspace` does for a drive it creates (14, AC 14-25). */
async function admitOwner(
  context: AdminContext,
  workspaceId: string,
  state: WorkspaceState,
) {
  const drives = await drivesOf(context, workspaceId, state);
  const bot = requireBot(context);
  for (const driveId of drives.all) {
    await context.permissions?.setDocumentProtection(driveId, true);
    await context.permissions?.grantPermission(
      driveId,
      context.caller,
      "WRITE",
      bot,
    );
  }
  return drives;
}

async function reserveArrivedSlug(
  context: AdminContext,
  workspaceId: string,
  slug: string,
) {
  void context;
  try {
    await reserveSlug(slug, workspaceId);
  } catch (error) {
    if ((error as { code?: string }).code === "SLUG_TAKEN")
      fail(
        "SLUG_TAKEN",
        "Another workspace on this Switchboard has this slug.",
      );
    throw error;
  }
}

/**
 * `pendingOperations` is 1 until the replicated workspace has arrived on this
 * Switchboard, and 0 once it holds it and has reserved the slug.
 */
async function prepare(
  context: AdminContext,
  args: Args,
): Promise<MoveStatusRow> {
  requireAllowed(context);
  requireBot(context);
  if (!(await accountInfo(context)))
    fail("NOT_HOME", "This Switchboard isn't this account's home.");
  const origin = peerOrigin(context, args.peerUrl, false);
  const state = await heldWorkspace(context, args.workspaceId);
  if (state) {
    await requireOwner(context, state);
    if (state.switchboard.appKey === context.host.key)
      return status("PREPARE", identityOf(context));
    await reserveArrivedSlug(context, args.workspaceId, state.slug);
    await admitOwner(context, args.workspaceId, state);
  }
  const db = await sharing();
  const known = await moveOf(db, args.workspaceId);
  if (known?.state === "finalized")
    return status("PREPARE", identityOf(context));
  await saveMove(db, {
    workspaceId: args.workspaceId,
    targetUrl: origin,
    state: "preparing",
    startedAt: known?.startedAt ?? context.now(),
  });
  return status("PREPARE", identityOf(context), state ? 0 : 1);
}

type Inspector = {
  inspectRemotes?(): Promise<
    {
      remoteName: string;
      mailboxDepths: { outbox: number; deadLetter: number };
    }[]
  >;
};

/** Operations the remotes of the workspace's drives haven't sent, and the ones they gave up on. */
export async function unsynced(host: SubgraphHost, driveIds: string[]) {
  const inspector = host.syncManager as unknown as Inspector | undefined;
  const remotes = (await inspector?.inspectRemotes?.()) ?? [];
  return remotes
    .filter((remote) => driveIds.some((id) => remote.remoteName.includes(id)))
    .reduce(
      (sum, { mailboxDepths }) =>
        sum + mailboxDepths.outbox + mailboxDepths.deadLetter,
      0,
    );
}

/** The move starts from a settled workspace: nothing waits to sync and every number the allocator took is in its document (02 "Moving a workspace", preconditions). */
async function requireSettled(
  host: SubgraphHost,
  state: WorkspaceState,
  driveIds: string[],
): Promise<void> {
  const waiting = await undispatchedAllocations(
    state.projects.map((project) => project.projectId),
  );
  if (waiting > 0)
    fail(
      "MOVE_NOT_READY",
      "Some ticket numbers haven't reached their tickets yet. Try again in a moment.",
    );
  if ((await unsynced(host, driveIds)) > 0)
    fail(
      "MOVE_NOT_READY",
      "Some operations haven't finished syncing. Try again in a moment.",
    );
}

async function freeze(
  context: AdminContext,
  host: SubgraphHost,
  args: Args,
): Promise<MoveStatusRow> {
  await requireOwnedWorkspace(context, args.workspaceId);
  const { state } = await workspaceOf(context, args.workspaceId);
  await requireOwner(context, state);
  const origin = peerOrigin(context, args.peerUrl, true);
  const db = await sharing();
  const known = await moveOf(db, args.workspaceId);
  if (known?.state !== "moving")
    await requireSettled(
      host,
      state,
      (await drivesOf(context, args.workspaceId, state)).all,
    );
  await saveMove(db, {
    workspaceId: args.workspaceId,
    targetUrl: origin,
    state: "moving",
    startedAt: known?.startedAt ?? context.now(),
  });
  setWorkspaceMoving(args.workspaceId, true);
  return status("FREEZE");
}

const handedOver = (state: WorkspaceState, hostKey: string) =>
  (state.formerSwitchboards ?? []).some((former) => former.appKey === hostKey);

async function cancel(
  context: AdminContext,
  args: Args,
): Promise<MoveStatusRow> {
  const db = await sharing();
  const row = await moveOf(db, args.workspaceId);
  const state = await heldWorkspace(context, args.workspaceId);
  if (state) await requireOwner(context, state);
  if (
    row?.state === "finalized" ||
    (state && handedOver(state, context.host.key)) ||
    (row?.state === "preparing" &&
      state?.switchboard.appKey === context.host.key)
  )
    moveFinal();
  if (!row) return status("CANCEL");
  if (row.state === "moving") {
    await clearMove(db, args.workspaceId);
    setWorkspaceMoving(args.workspaceId, false);
    await numberWaitingTickets();
    return status("CANCEL");
  }
  if (state) {
    const drives = await drivesOf(context, args.workspaceId, state);
    for (const driveId of drives.all) await deleteCopy(context, driveId);
    await dropSlug(state.slug, args.workspaceId);
  }
  await clearMove(db, args.workspaceId);
  return status("CANCEL");
}

const moveFinal = (): never =>
  fail(
    "MOVE_FINAL",
    "The new Switchboard owns this workspace now; a move can't be cancelled.",
  );

async function deleteCopy(context: AdminContext, driveId: string) {
  try {
    const deleted = await context.clients.write.deleteDocument(
      driveId,
      "cascade" as never,
    );
    await deleted.readable;
  } catch (error) {
    if (!/not found|deleted/i.test(String(error))) throw error;
  }
}

async function finalize(
  context: AdminContext,
  host: SubgraphHost,
  args: Args,
): Promise<MoveStatusRow> {
  const state = await heldWorkspace(context, args.workspaceId);
  if (!state)
    fail("MOVE_NOT_READY", "The workspace hasn't arrived on this Switchboard.");
  await requireOwner(context, state);
  if (state.switchboard.appKey !== context.host.key)
    return demote(context, host, args, state);
  const row = await moveOf(await sharing(), args.workspaceId);
  if (row?.state !== "preparing" && row?.state !== "finalized")
    fail(
      "MOVE_NOT_READY",
      "SET_SWITCHBOARD hasn't named the new Switchboard yet.",
    );
  return takeOver(context, args, state);
}

/** Steps 7 to 8 on the cloud: the private tables, the drives' protection, the number of every ticket that waited, the registry. */
async function takeOver(
  context: AdminContext,
  args: Args,
  state: WorkspaceState,
): Promise<MoveStatusRow> {
  const bots = await rosterAddresses(context, state.rosters.bots);
  if (
    !context.host.address ||
    !bots.includes(context.host.address.toLowerCase())
  )
    fail(
      "MOVE_NOT_READY",
      "The change of bot hasn't reached this Switchboard yet.",
    );
  const drives = await admitOwner(context, args.workspaceId, state);
  await reserveArrivedSlug(context, args.workspaceId, state.slug);
  await syncOwnedNow(context, args.workspaceId, drives.workspace);
  await numberWaitingTickets({ rebuild: true });
  const home = await accountInfo(context);
  const membership = home?.memberships.find(
    (m) =>
      (m as { workspaceId: string; leftAt?: string | null }).workspaceId ===
        args.workspaceId && !(m as { leftAt?: string | null }).leftAt,
  );
  if (home && membership)
    await run(context, home.documentId, [
      Account.actions.updateMembership({
        workspaceId: args.workspaceId,
        ownerUrl: context.url,
        at: context.now().toISOString(),
      }),
    ]);
  const db = await sharing();
  await saveMove(db, {
    workspaceId: args.workspaceId,
    targetUrl: context.url,
    state: "finalized",
    startedAt: (await moveOf(db, args.workspaceId))?.startedAt ?? context.now(),
  });
  return status("FINALIZE", identityOf(context));
}

/**
 * Step 6's bot change and step 8 on the desktop: the cloud's address joins the
 * bots roster and each roster's own policy, and the drives are kept as
 * replicas of the cloud.
 */
async function demote(
  context: AdminContext,
  host: SubgraphHost,
  args: Args,
  state: WorkspaceState,
): Promise<MoveStatusRow> {
  if (!handedOver(state, context.host.key))
    fail(
      "MOVE_NOT_READY",
      "SET_SWITCHBOARD hasn't named the new Switchboard yet.",
    );
  const cloud = state.switchboard.address;
  const ownerUrl = state.switchboard.url ?? args.peerUrl;
  if (!cloud)
    fail("MOVE_NOT_READY", "The new Switchboard has no address to admit.");
  const rosters = Object.values(state.rosters);
  const { add } = await rosterActions(context);
  const bots = await rosterAddresses(context, state.rosters.bots);
  if (!bots.includes(cloud.toLowerCase()))
    await run(context, state.rosters.bots, [add(cloud)]);
  const grant = (policy: Policy) => policy.grants.at(-1)!;
  const botGrant = grant(rosterPolicy([requireBot(context), cloud]));
  for (const rosterId of rosters) {
    const roster = await context.botRead.get(rosterId);
    const held = (
      roster.state as unknown as { auth?: { grants?: { id: string }[] } }
    ).auth?.grants;
    if (held?.some((entry) => entry.id === botGrant.id)) continue;
    await run(context, rosterId, [
      setGrant({ grant: botGrant } as never) as Action,
    ]);
  }
  const drives = await drivesOf(context, args.workspaceId, state);
  for (const driveId of drives.all)
    await attachReplica(context, host, { ownerUrl, driveId });
  await forgetWorkspace({
    workspaceId: args.workspaceId,
    slug: state.slug,
    projectIds: state.projects.map((project) => project.projectId),
  });
  const db = await sharing();
  await clearMove(db, args.workspaceId);
  setWorkspaceMoving(args.workspaceId, false);
  return status("FINALIZE", state.switchboard);
}

export function moveWorkspace(
  context: AdminContext,
  host: SubgraphHost,
  args: Args,
): Promise<MoveStatusRow> {
  switch (args.phase) {
    case "PREPARE":
      return prepare(context, args);
    case "FREEZE":
      return freeze(context, host, args);
    case "FINALIZE":
      return finalize(context, host, args);
    case "CANCEL":
      return cancel(context, args);
  }
}
