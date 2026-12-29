import { waitForIndex } from "../../processors/issue-index/index.js";
/**
 * Owner: lane L1a. Roles and the membership lifecycle (04 "Role rules",
 * "Leaving", "Removing a member", "Deleting a workspace"; 18 "Members
 * (owner)"). `myMemberships` and `setWorkspaceSlug` have no lane in the
 * plan; they sit here with the rosters they read and write.
 *
 * Every write is the bot's: a roster `ADD_MEMBER` or `REMOVE_MEMBER`, then a
 * roster sync of the workspace before the mutation returns, so the permission
 * tables already match when the caller reads them.
 */
import { registeredProjectDrive } from "./drive-graph.js";
import { Account } from "../../document-models/account/index.js";
import { Workspace } from "../../document-models/workspace/index.js";
import type { RosterIds } from "../../document-models/shared/policy.js";
import { agentRevokedIn } from "../../processors/agent-gateway/index.js";
import {
  releaseKey,
  releaseSlug,
  reserveSlug,
  slugHeld,
} from "../../processors/allocator/index.js";
import { deleteNotificationsOf } from "../../processors/notifier/index.js";
import { removeGitHubConnection } from "../../processors/github-sync/index.js";
import {
  revokeInvitesBy,
  revokeInvitesOf,
  sharing,
} from "../../processors/sharing/index.js";
import {
  accountInfo,
  driveOf,
  newMemberProfile,
  RESERVED_SLUGS,
  rosterActions,
  rosterAddresses,
  removeDocument,
  requireAssignableRole,
  requireBot,
  RANK,
  requireRole,
  run,
  type AdminContext,
  type Role,
  type WorkspaceState,
} from "./admin.js";
import { fail, forbidden, notFound } from "./errors.js";
import { syncOwnedNow } from "./roster-sync.js";
import { serialized } from "./serialized.js";
import type {
  MembershipStatusRow,
  OwnerMembershipRow,
  SetRoleArgs,
} from "./sharing-types.js";

const SLUG = /^[a-z][a-z0-9-]{1,39}$/;

const ROLE_ROSTER = {
  OWNER: "owners",
  ADMIN: "admins",
  MEMBER: "members",
  GUEST: "guests",
} as const satisfies Record<Role, keyof RosterIds>;
const ROLES = Object.keys(ROLE_ROSTER) as Role[];

const at = (context: AdminContext) => context.now().toISOString();

/** Who each role roster holds, lowercase. */
async function rolesOf(context: AdminContext, state: WorkspaceState) {
  const held = new Map<Role, Set<string>>();
  for (const role of ROLES)
    held.set(
      role,
      new Set(
        await rosterAddresses(context, state.rosters[ROLE_ROSTER[role]], state),
      ),
    );
  return {
    held,
    /** The highest role a roster gives the address, or null. */
    of: (address: string) =>
      ROLES.find((role) => held.get(role)!.has(address)) ?? null,
  };
}

/**
 * Whether the index holds the workspace. A deleted document stays readable
 * through the reactor, and the index drops its rows when it sees the deletion.
 */
async function indexed(context: AdminContext, workspaceId: string) {
  return !!(await context.index
    .selectFrom("workspaces")
    .select("id")
    .where("id", "=", workspaceId)
    .executeTakeFirst());
}

/** `requireRole`, and NOT_FOUND for a workspace that was deleted. */
async function requireLive(
  context: AdminContext,
  workspaceId: string,
  role: Role,
) {
  const found = await requireRole(context, workspaceId, role);
  if (!(await indexed(context, workspaceId))) return notFound("workspace");
  return found;
}

const restrictedProjects = (state: WorkspaceState) =>
  state.projects.filter((entry) => entry.restricted && entry.rosterId);

const isStaff = (role: Role | null) => role === "OWNER" || role === "ADMIN";

/** The caller's row for a workspace they hold `role` in, with the restricted drives they read. */
export async function membershipRow(
  context: AdminContext,
  workspaceId: string,
  driveId: string,
  state: WorkspaceState,
  role: Role,
  fallbackJoinedAt: string,
): Promise<OwnerMembershipRow> {
  const restrictedDriveIds: string[] = [];
  for (const entry of restrictedProjects(state)) {
    if (
      !isStaff(role) &&
      !(await rosterAddresses(context, entry.rosterId!, state)).includes(
        context.caller,
      )
    )
      continue;
    if (
      state.projects.some(
        (other) =>
          other !== entry &&
          (other.projectId === entry.projectId ||
            other.driveId === entry.driveId),
      )
    )
      continue;
    if (
      await registeredProjectDrive(context.botRead, workspaceId, driveId, entry)
    )
      restrictedDriveIds.push(entry.driveId);
  }
  return {
    workspaceId,
    driveId,
    slug: state.slug,
    name: state.name,
    role,
    joinedAt:
      state.members.find(
        (member) => member.address.toLowerCase() === context.caller,
      )?.joinedAt ?? fallbackJoinedAt,
    restrictedDriveIds,
  };
}

/** The roles of the caller's own workspaces on this Switchboard, with the restricted drives they read. */
export async function myMemberships(
  context: AdminContext,
): Promise<OwnerMembershipRow[]> {
  await waitForIndex();
  const rows = await context.index
    .selectFrom("members")
    .select(["workspace_id", "drive_id"])
    .where("address", "=", context.caller)
    .execute();
  const memberships: OwnerMembershipRow[] = [];
  for (const row of rows) {
    try {
      const document = await context.botRead.get(row.workspace_id);
      if (document.header.documentType !== "issueyard/workspace") continue;
      const state = (document.state as unknown as { global: WorkspaceState })
        .global;
      if (state.switchboard.appKey !== context.host.key) continue;
      if ((await driveOf(context, row.workspace_id)) !== row.drive_id) continue;
      const role = (await rolesOf(context, state)).of(context.caller);
      if (!role) continue;
      memberships.push(
        await membershipRow(
          context,
          row.workspace_id,
          row.drive_id,
          state,
          role,
          document.header.createdAtUtcIso,
        ),
      );
    } catch {
      // Keep listing other drives while this one's documents, edges or
      // rosters are incomplete. Only membershipStatus can confirm removal.
      continue;
    }
  }
  return memberships;
}

/** `MEMBER`, `REMOVED`, `DELETED` (within 30 days) or `UNKNOWN`; answers a non-member too. */
export async function membershipStatus(
  context: AdminContext,
  args: { workspaceId: string; driveId?: string | null },
): Promise<MembershipStatusRow> {
  try {
    const document = await context.botRead.get(args.workspaceId);
    if (document.header.documentType !== "issueyard/workspace")
      return { state: "UNKNOWN" };
    const state = (document.state as unknown as { global: WorkspaceState })
      .global;
    if (state.switchboard.appKey !== context.host.key)
      return { state: "UNKNOWN" };
    if (await indexed(context, args.workspaceId)) {
      if (
        args.driveId &&
        (await driveOf(context, args.workspaceId)) !== args.driveId
      )
        return { state: "UNKNOWN" };
      const role = (await rolesOf(context, state)).of(context.caller);
      if (role) return { state: "MEMBER", slug: state.slug, name: state.name };
      if (state.members.some((m) => m.address.toLowerCase() === context.caller))
        return { state: "UNKNOWN" };
      return { state: "REMOVED" };
    }
  } catch {
    // An incomplete roster is never authoritative evidence of removal.
    return { state: "UNKNOWN" };
  }
  return (await slugHeld(args.workspaceId, context.now()))
    ? { state: "DELETED" }
    : { state: "UNKNOWN" };
}

/**
 * Moves an address between the role rosters and the restricted project
 * rosters. Only an owner makes or unmakes an owner, and the last owner stays.
 * An address in no roster joins with a profile and a unique handle.
 */
export function setRole(
  context: AdminContext,
  input: SetRoleArgs,
): Promise<Role> {
  return serialized(input.workspaceId, () => changeRole(context, input));
}

async function changeRole(
  context: AdminContext,
  input: SetRoleArgs,
): Promise<Role> {
  const { state, role: caller } = await requireLive(
    context,
    input.workspaceId,
    "ADMIN",
  );
  requireBot(context);
  await requireAssignableRole(context, input.role);
  const address = input.address.toLowerCase();
  const roles = await rolesOf(context, state);
  const current = roles.of(address);
  if ((input.role === "OWNER" || current === "OWNER") && caller !== "OWNER")
    forbidden("OWNER");
  if (
    current === "OWNER" &&
    input.role !== "OWNER" &&
    roles.held.get("OWNER")!.size <= 1
  )
    fail("LAST_OWNER", "Make someone else an owner first.");
  const restricted = restrictedProjects(state);
  for (const projectId of input.projectIds ?? [])
    if (!restricted.some((entry) => entry.projectId === projectId))
      fail(
        "PROJECT_NOT_FOUND",
        "This workspace has no such restricted project.",
        {
          projectId,
        },
      );

  const roster = await rosterActions(context);
  if (current !== input.role) {
    await run(context, state.rosters[ROLE_ROSTER[input.role]], [
      roster.add(address),
    ]);
    if (current)
      await run(context, state.rosters[ROLE_ROSTER[current]], [
        roster.remove(address),
      ]);
  }
  if (!state.members.some((member) => member.address.toLowerCase() === address))
    await run(context, input.workspaceId, [
      Workspace.actions.upsertMemberProfile({
        profile: await newMemberProfile(context, state.members, address),
        at: at(context),
      }),
    ]);

  for (const entry of restricted) {
    const holds = (
      await rosterAddresses(context, entry.rosterId!, state)
    ).includes(address);
    const wanted = isStaff(input.role)
      ? true
      : input.projectIds
        ? input.projectIds.includes(entry.projectId)
        : current === null || isStaff(current)
          ? false
          : holds;
    if (wanted && !holds)
      await run(context, entry.rosterId!, [roster.add(address)]);
    else if (!wanted && holds)
      await run(context, entry.rosterId!, [roster.remove(address)]);
  }
  if (current && RANK[input.role] < RANK[current])
    await revokeInvitesBy(
      await sharing(),
      input.workspaceId,
      address,
      context.now(),
      invitableRoles(input.role),
    );
  await syncOwnedNow(
    context,
    input.workspaceId,
    await driveOf(context, input.workspaceId),
  );
  return input.role;
}

/** The roles an address holding `role` may still invite: none below ADMIN. */
const invitableRoles = (role: Role) =>
  RANK[role] < RANK.ADMIN ? [] : ROLES.filter((r) => RANK[r] <= RANK[role]);

/**
 * What leaving and removal share: the invitations the address made go, it
 * leaves every roster, its agents, GitHub connections, private views and
 * notifications go, then its profile, and roster sync drops its table rows
 * and its devices' keys. The profile goes last: it marks removal unfinished,
 * so a repeated `removeMember` finishes what a failure left.
 */
async function removeAccess(
  context: AdminContext,
  workspaceId: string,
  state: WorkspaceState,
  address: string,
) {
  await revokeInvitesBy(await sharing(), workspaceId, address, context.now());
  const roster = await rosterActions(context);
  const rosters = [
    ...ROLES.map((role) => state.rosters[ROLE_ROSTER[role]]),
    ...restrictedProjects(state).map((entry) => entry.rosterId!),
  ];
  for (const rosterId of rosters)
    if ((await rosterAddresses(context, rosterId, state)).includes(address))
      await run(context, rosterId, [roster.remove(address)]);

  const drive = await driveOf(context, workspaceId);
  await revokeAgents(
    context,
    workspaceId,
    state.agents.filter((agent) => agent.onBehalfOf.toLowerCase() === address),
  );
  for (const connection of state.githubConnections)
    if (connection.ownerAddress.toLowerCase() === address)
      await removeGitHubConnection(
        (documentId, actions) => run(context, documentId, actions),
        {
          workspaceId,
          id: connection.id,
          caller: context.caller,
          role: "ADMIN",
        },
      );
  await removePrivateViews(context, drive, address);
  await deleteNotificationsOf(workspaceId, address);
  if (state.members.some((member) => member.address.toLowerCase() === address))
    await run(context, workspaceId, [
      Workspace.actions.removeMemberProfile({ address, at: at(context) }),
    ]);
  await syncOwnedNow(context, workspaceId, drive);
}

async function revokeAgents(
  context: AdminContext,
  workspaceId: string,
  agents: WorkspaceState["agents"],
) {
  if (agents.length === 0) return;
  const live = agents.filter((agent) => !agent.revokedAt);
  if (live.length)
    await run(
      context,
      workspaceId,
      live.map((agent) =>
        Workspace.actions.revokeAgent({ id: agent.id, at: at(context) }),
      ),
    );
  for (const agent of agents) await agentRevokedIn(agent.appKey, workspaceId);
}

const VIEW = "issueyard/view";

type Child = { targetId: string; metadata?: { documentType?: string } };

/** The documents a drive holds, by its `drive/child` edges, a page at a time. */
async function driveChildren(
  context: AdminContext,
  driveId: string,
): Promise<Child[]> {
  const all: Child[] = [];
  let cursor = "";
  for (;;) {
    const page = (await context.botRead.getOutgoingRelationshipEdges(
      driveId,
      undefined,
      undefined,
      { cursor, limit: 500 },
    )) as unknown as { results: Child[]; nextCursor?: string | null };
    all.push(...page.results);
    if (!page.nextCursor || page.results.length === 0) return all;
    cursor = page.nextCursor;
  }
}

async function removePrivateViews(
  context: AdminContext,
  driveId: string,
  address: string,
) {
  for (const child of await driveChildren(context, driveId)) {
    if (child.metadata?.documentType !== VIEW) continue;
    const view = (
      await context.botRead.get(child.targetId).catch(() => undefined)
    )?.state as
      | { global?: { private?: boolean; ownerAddress?: string | null } }
      | undefined;
    if (
      view?.global?.private &&
      view.global.ownerAddress?.toLowerCase() === address
    )
      await removeDocument(context, driveId, child.targetId);
  }
}

/**
 * Deletes a drive and the documents it holds. A cascading delete follows no
 * `drive/child` edge, so each document goes first.
 */
async function deleteDrive(context: AdminContext, driveId: string) {
  const children = await driveChildren(context, driveId);
  const drop = (id: string) =>
    context.clients.write
      .deleteDocument(id)
      .then((deleted) => deleted.readable)
      .catch((error: unknown) => {
        if (!/was deleted/.test(String(error))) throw error;
      });
  for (let from = 0; from < children.length; from += 25)
    await Promise.all(
      children.slice(from, from + 25).map((child) => drop(child.targetId)),
    );
  await drop(driveId);
}

/** Refuses a change that would leave the workspace without an owner. */
function requireAnotherOwner(
  owners: ReadonlySet<string>,
  address: string,
  message: string,
) {
  if (owners.has(address) && owners.size <= 1) fail("LAST_OWNER", message);
}

/** An admin removes a member; only an owner removes an owner (04 "Removing a member"). */
export function removeMember(
  context: AdminContext,
  args: { workspaceId: string; address: string },
): Promise<boolean> {
  return serialized(args.workspaceId, () => removeOne(context, args));
}

async function removeOne(
  context: AdminContext,
  args: { workspaceId: string; address: string },
): Promise<boolean> {
  const { state, role: caller } = await requireLive(
    context,
    args.workspaceId,
    "ADMIN",
  );
  requireBot(context);
  const address = args.address.toLowerCase();
  const roles = await rolesOf(context, state);
  const target = roles.of(address);
  const unfinished = state.members.some(
    (member) => member.address.toLowerCase() === address,
  );
  if (!target && !unfinished)
    fail("MEMBER_NOT_FOUND", "This address isn't a member of the workspace.");
  if (target === "OWNER" && caller !== "OWNER") forbidden("OWNER");
  requireAnotherOwner(
    roles.held.get("OWNER")!,
    address,
    "Make someone else an owner first.",
  );
  await removeAccess(context, args.workspaceId, state, address);
  return true;
}

/**
 * The caller leaves. A Switchboard that is also the caller's home records
 * `REMOVE_MEMBERSHIP` itself; otherwise Connect calls `removeMembership` on
 * the home.
 */
export function leaveWorkspace(
  context: AdminContext,
  args: { workspaceId: string },
): Promise<boolean> {
  return serialized(args.workspaceId, () => leave(context, args));
}

async function leave(
  context: AdminContext,
  args: { workspaceId: string },
): Promise<boolean> {
  const { state } = await requireLive(context, args.workspaceId, "GUEST");
  requireBot(context);
  const roles = await rolesOf(context, state);
  requireAnotherOwner(
    roles.held.get("OWNER")!,
    context.caller,
    "Make someone else an owner first.",
  );
  await removeAccess(context, args.workspaceId, state, context.caller);
  await leaveHome(context, args.workspaceId);
  return true;
}

/** Sets `leftAt` on the caller's membership when this Switchboard holds their account. */
async function leaveHome(context: AdminContext, workspaceId: string) {
  const home = await accountInfo(context);
  const registry = (home?.memberships ?? []) as {
    workspaceId: string;
    leftAt?: string | null;
  }[];
  if (
    home &&
    registry.some((entry) => entry.workspaceId === workspaceId && !entry.leftAt)
  )
    await run(context, home.documentId, [
      Account.actions.removeMembership({ workspaceId, at: at(context) }),
    ]);
}

/**
 * An owner deletes the workspace after typing its slug: agents, invitations and GitHub
 * connections go, then every restricted drive and the workspace drive, and
 * the slug stays reserved for 30 days with the workspace id (04 "Deleting a
 * workspace").
 */
export async function deleteWorkspace(
  context: AdminContext,
  args: { workspaceId: string; confirmSlug: string },
): Promise<boolean> {
  const { state } = await requireLive(context, args.workspaceId, "OWNER");
  requireBot(context);
  if (args.confirmSlug !== state.slug)
    fail("CONFIRMATION_MISMATCH", "Type the workspace's slug to delete it.");
  const drive = await driveOf(context, args.workspaceId);
  await revokeAgents(context, args.workspaceId, state.agents);
  await revokeInvitesOf(await sharing(), args.workspaceId, context.now());
  for (const connection of state.githubConnections)
    await removeGitHubConnection(
      (documentId, actions) => run(context, documentId, actions),
      {
        workspaceId: args.workspaceId,
        id: connection.id,
        caller: context.caller,
        role: "OWNER",
      },
    );
  const drives = [
    ...new Set(restrictedProjects(state).map((entry) => entry.driveId)),
    drive,
  ];
  for (const driveId of drives) {
    await deleteDrive(context, driveId);
    for (const row of (await context.permissions?.getDocumentPermissions(
      driveId,
    )) ?? [])
      await context.permissions?.revokePermission(driveId, row.userAddress);
  }
  for (const entry of state.projects)
    await releaseKey(args.workspaceId, entry.projectId);
  await releaseSlug(state.slug, args.workspaceId, context.now());
  const deadline = Date.now() + 2000;
  while ((await indexed(context, args.workspaceId)) && Date.now() < deadline)
    await new Promise((resolve) => setTimeout(resolve, 50));
  await leaveHome(context, args.workspaceId);
  return true;
}

/** Reserves the slug, dispatches `SET_WORKSPACE_SLUG`, releases the old one after 30 days. */
export async function setWorkspaceSlug(
  context: AdminContext,
  args: { workspaceId: string; slug: string },
): Promise<string> {
  const { state } = await requireLive(context, args.workspaceId, "ADMIN");
  requireBot(context);
  if (!SLUG.test(args.slug) || RESERVED_SLUGS.has(args.slug))
    fail(
      "SLUG_INVALID",
      "A slug starts with a letter and has 2 to 40 lowercase letters, digits and dashes.",
    );
  if (args.slug === state.slug) return state.slug;
  try {
    await reserveSlug(args.slug, args.workspaceId);
  } catch (error) {
    if ((error as { code?: string }).code === "SLUG_TAKEN")
      fail("SLUG_TAKEN", "Another workspace has this slug.");
    throw error;
  }
  await run(context, args.workspaceId, [
    Workspace.actions.setWorkspaceSlug({ slug: args.slug, at: at(context) }),
  ]);
  await releaseSlug(state.slug, args.workspaceId, context.now());
  return args.slug;
}
