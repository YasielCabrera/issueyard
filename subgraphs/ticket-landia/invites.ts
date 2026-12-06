/** Owner: lane L2. Invitations (04 "Invitations"; 18 `createInvite` to `acceptInvite`). */
import { createHash, randomBytes } from "node:crypto";
import type { Action, PHDocument } from "document-model";
import { Workspace } from "../../document-models/workspace/index.js";
import {
  inviteByHash,
  insertInvite,
  invitesOf,
  refundInviteUse,
  revokeInviteRow,
  spendInviteUse,
  type InviteRecord,
} from "../../processors/sharing/invites.js";
import { sharing } from "../../processors/sharing/index.js";
import {
  driveOf,
  RANK,
  requireRole,
  roleOf,
  run,
  workspaceOf,
  type AdminContext,
  type Role,
} from "./admin.js";
import { fail, forbidden, invalid, limit } from "./errors.js";
import { lookupRenownProfile } from "./renown-read-model.js";
import type {
  CreateInviteArgs,
  InvitePreviewRow,
  InviteRow,
  InviteState,
  OwnerMembershipRow,
  PublicContext,
} from "./sharing-types.js";

const DAY_MS = 86_400_000;
const HANDLE = /^[a-z0-9][a-z0-9-]{0,38}$/;
const ROSTER_OF = {
  OWNER: "owners",
  ADMIN: "admins",
  MEMBER: "members",
  GUEST: "guests",
} as const;

type ProfileState = {
  id: string;
  address: string;
  handle: string;
  displayName?: string | null;
  joinedAt: string;
};
type ProjectState = {
  projectId: string;
  driveId: string;
  restricted: boolean;
  rosterId?: string | null;
};
type WorkspaceView = Omit<
  Awaited<ReturnType<typeof workspaceOf>>["state"],
  "members" | "projects"
> & {
  icon?: string | null;
  color?: string | null;
  members: ProfileState[];
  projects: ProjectState[];
};

const hashOf = (token: string) =>
  createHash("sha256").update(token).digest("hex");

/** The state a link is in at `now`; a revoked link outranks the rest. */
export function inviteState(
  invite: Pick<InviteRecord, "revokedAt" | "expiresAt" | "uses" | "maxUses">,
  now: Date,
): InviteState {
  if (invite.revokedAt) return "REVOKED";
  if (now >= invite.expiresAt) return "EXPIRED";
  if (invite.uses >= invite.maxUses) return "SPENT";
  return "VALID";
}

function row(invite: InviteRecord, now: Date): InviteRow {
  return {
    id: invite.id,
    role: invite.role,
    projectIds: invite.projectIds,
    expiresAt: invite.expiresAt.toISOString(),
    maxUses: invite.maxUses,
    uses: invite.uses,
    createdBy: invite.createdBy,
    createdAt: invite.createdAt.toISOString(),
    revokedAt: invite.revokedAt?.toISOString() ?? null,
    state: inviteState(invite, now),
  };
}

/** A read as the Switchboard's bot: an invitee isn't admitted to the drive yet. */
const asBot = (ctx: AdminContext): AdminContext => ({
  ...ctx,
  clients: { ...ctx.clients, read: ctx.botRead },
});

async function rosterMembers(ctx: AdminContext, rosterId: string) {
  const roster = await ctx.botRead.get(rosterId).catch(() => undefined);
  return (
    (roster?.state as { global?: { members?: string[] } } | undefined)?.global
      ?.members ?? []
  ).map((address) => address.toLowerCase());
}

/**
 * Stores the token's hash and returns the invite with its `url`, once.
 * An owner invite needs an owner.
 */
export async function createInvite(
  ctx: AdminContext,
  input: CreateInviteArgs,
): Promise<InviteRow> {
  const { state, role: held } = await requireRole(
    ctx,
    input.workspaceId,
    "ADMIN",
  );
  if (input.role === "OWNER" && RANK[held] < RANK.OWNER) forbidden("OWNER");
  if (input.expiresInDays < 1)
    invalid("expiresInDays", "An invite lasts at least 1 day.");
  if (input.maxUses < 1)
    invalid("maxUses", "An invite admits at least 1 account.");
  limit("expiresInDays", input.expiresInDays, 30);
  limit("maxUses", input.maxUses, 100);

  const projectIds = [...new Set(input.projectIds ?? [])];
  const restricted = new Set(
    (state as unknown as WorkspaceView).projects
      .filter((project) => project.restricted && project.rosterId)
      .map((project) => project.projectId),
  );
  if (projectIds.some((id) => !restricted.has(id)))
    fail(
      "PROJECT_NOT_FOUND",
      "This project doesn't exist or you can't see it.",
    );

  const token = randomBytes(16).toString("base64url");
  const now = ctx.now();
  const invite: InviteRecord = {
    id: ctx.ids.id(),
    workspaceId: input.workspaceId,
    tokenHash: hashOf(token),
    role: input.role,
    projectIds,
    expiresAt: new Date(now.getTime() + input.expiresInDays * DAY_MS),
    maxUses: input.maxUses,
    uses: 0,
    createdBy: ctx.caller,
    createdAt: now,
    revokedAt: null,
  };
  await insertInvite(await sharing(), invite);
  const origin = (process.env.TICKET_LANDIA_CONNECT_URL ?? ctx.url).replace(
    /\/+$/,
    "",
  );
  return { ...row(invite, now), url: `${origin}/invite/${token}` };
}

export async function revokeInvite(
  ctx: AdminContext,
  args: { workspaceId: string; id: string },
): Promise<boolean> {
  await requireRole(ctx, args.workspaceId, "ADMIN");
  const revoked = await revokeInviteRow(
    await sharing(),
    args.workspaceId,
    args.id,
    ctx.now(),
  );
  if (!revoked) fail("INVITE_NOT_FOUND", "This invitation doesn't exist.");
  return true;
}

export async function invites(
  ctx: AdminContext,
  args: { workspaceId: string },
): Promise<InviteRow[]> {
  await requireRole(ctx, args.workspaceId, "ADMIN");
  const now = ctx.now();
  return (await invitesOf(await sharing(), args.workspaceId)).map((invite) =>
    row(invite, now),
  );
}

/** `invite` and `publicInvite`: no sign-in; an unknown token is `REVOKED`. */
export async function invitePreview(
  ctx: PublicContext,
  args: { token: string },
): Promise<InvitePreviewRow> {
  const invite = await inviteByHash(await sharing(), hashOf(args.token));
  if (!invite || invite.revokedAt) return { state: "REVOKED" };
  const state = inviteState(invite, ctx.now());
  const document = await ctx.botRead
    .get(invite.workspaceId)
    .catch(() => undefined);
  if (document?.header.documentType !== "ticket-landia/workspace")
    return { state: "REVOKED" };
  const workspace = (
    document.state as unknown as { global: WorkspaceView & { name: string } }
  ).global;
  const inviter = workspace.members.find(
    (member) => member.address.toLowerCase() === invite.createdBy.toLowerCase(),
  );
  return {
    state,
    workspaceName: workspace.name,
    workspaceIcon: workspace.icon ?? null,
    workspaceColor: workspace.color ?? null,
    role: invite.role,
    inviterName: inviter ? (inviter.displayName ?? inviter.handle) : null,
  };
}

const accepting = new Map<string, Promise<unknown>>();

/** One accept of a token at a time, so a repeated call finds the first one's roster entry. */
function serialized<T>(key: string, task: () => Promise<T>): Promise<T> {
  const result = (accepting.get(key) ?? Promise.resolve()).then(task, task);
  const tail = result.catch(() => undefined);
  accepting.set(key, tail);
  void tail.then(() => {
    if (accepting.get(key) === tail) accepting.delete(key);
  });
  return result;
}

/** The first free handle: the Renown username, else the address stand-in, then `-2`, `-3`, … */
function freeHandle(
  username: string | null,
  address: string,
  taken: Set<string>,
) {
  const fromName = username?.toLowerCase() ?? "";
  const base = HANDLE.test(fromName)
    ? fromName
    : address.slice(2, 8).toLowerCase();
  let handle = base;
  for (let n = 2; taken.has(handle); n += 1) {
    const suffix = `-${n}`;
    handle = `${base.slice(0, 39 - suffix.length)}${suffix}`;
  }
  return handle;
}

async function membership(
  ctx: AdminContext,
  workspace: { workspaceId: string; state: WorkspaceView },
  role: Role,
): Promise<OwnerMembershipRow> {
  const { state } = workspace;
  const restrictedDriveIds: string[] = [];
  for (const project of state.projects) {
    if (!project.restricted || !project.rosterId) continue;
    const everyone = role === "OWNER" || role === "ADMIN";
    if (
      everyone ||
      (await rosterMembers(ctx, project.rosterId)).includes(ctx.caller)
    )
      restrictedDriveIds.push(project.driveId);
  }
  const profile = state.members.find(
    (member) => member.address.toLowerCase() === ctx.caller,
  );
  return {
    workspaceId: workspace.workspaceId,
    driveId: await driveOf(ctx, workspace.workspaceId),
    slug: state.slug,
    name: state.name,
    role,
    joinedAt: profile?.joinedAt ?? ctx.now().toISOString(),
    restrictedDriveIds,
  };
}

/**
 * Adds the caller to the role's roster and the listed project rosters,
 * writes the profile, and spends one use (04 "Invitations" step 3). A
 * caller who already holds a role gets that membership and spends nothing.
 * No allowlist applies: an invite admits an account the home refused.
 */
export function acceptInvite(
  ctx: AdminContext,
  args: { token: string },
): Promise<OwnerMembershipRow> {
  const tokenHash = hashOf(args.token);
  return serialized(tokenHash, async () => {
    const db = await sharing();
    const invite = await inviteByHash(db, tokenHash);
    if (!invite || invite.revokedAt)
      fail("INVITE_INVALID", "This invitation link isn't valid.");
    const bot = asBot(ctx);
    const workspace = await workspaceOf(bot, invite.workspaceId).catch(() =>
      fail("INVITE_INVALID", "This invitation link isn't valid."),
    );
    const state = workspace.state as unknown as WorkspaceView;
    const target = { workspaceId: invite.workspaceId, state };
    const held = await roleOf(bot, state.rosters);
    if (held) return membership(ctx, target, held);

    const status = inviteState(invite, ctx.now());
    if (status === "EXPIRED")
      fail("INVITE_EXPIRED", "This invitation has expired. Ask for a new one.");
    if (status === "SPENT" || !(await spendInviteUse(db, invite.id)))
      fail(
        "INVITE_SPENT",
        "This invitation was already used. Ask for a new one.",
      );
    try {
      await admit(ctx, workspace.document, state, invite);
    } catch (error) {
      await refundInviteUse(db, invite.id);
      throw error;
    }
    const fresh = await workspaceOf(bot, invite.workspaceId);
    return membership(
      ctx,
      {
        workspaceId: invite.workspaceId,
        state: fresh.state as unknown as WorkspaceView,
      },
      invite.role,
    );
  });
}

async function admit(
  ctx: AdminContext,
  workspace: PHDocument,
  state: WorkspaceView,
  invite: InviteRecord,
): Promise<void> {
  const group = await ctx.botRead.getDocumentModelModule(
    "powerhouse/reactor-group",
  );
  const addMember = (group.actions as Record<string, (input: object) => Action>)
    .addMember;
  const everyProject = invite.role === "OWNER" || invite.role === "ADMIN";
  const rosters = new Set<string>([state.rosters[ROSTER_OF[invite.role]]]);
  for (const project of state.projects)
    if (
      project.rosterId &&
      project.restricted &&
      (everyProject || invite.projectIds.includes(project.projectId))
    )
      rosters.add(project.rosterId);
  for (const rosterId of rosters)
    await run(ctx, rosterId, [addMember({ address: ctx.caller })]);

  if (
    state.members.some((member) => member.address.toLowerCase() === ctx.caller)
  )
    return;
  const renown = await lookupRenownProfile(ctx.caller);
  const handle = freeHandle(
    renown?.username ?? null,
    ctx.caller,
    new Set(state.members.map((member) => member.handle)),
  );
  const at = ctx.now().toISOString();
  await run(ctx, workspace.header.id, [
    Workspace.actions.upsertMemberProfile({
      profile: {
        id: ctx.ids.id(),
        address: ctx.caller,
        handle,
        displayName: renown?.username ?? null,
        avatarUrl: renown?.userImage ?? null,
        githubLogin: null,
        githubUserId: null,
        autoWatch: null,
        joinedAt: at,
      },
      at,
    }),
  ]);
}
