/** Owner: lane L2. Invitations (04 "Invitations"; 18 `createInvite` to `acceptInvite`). */
import { memberLabel } from "../../document-models/shared/handles.js";
import { createHash, randomBytes } from "node:crypto";
import type { PHDocument } from "document-model";
import { Workspace } from "../../document-models/workspace/index.js";
import {
  inviteByHash,
  insertInvite,
  invitesOf,
  refundInviteUse,
  revokeInviteRow,
  sharing,
  spendInviteUse,
  type InviteRecord,
} from "../../processors/sharing/index.js";
import {
  driveOf,
  newMemberProfile,
  RANK,
  requireAssignableRole,
  requireRole,
  validDisplayName,
  rosterActions,
  roleOf,
  run,
  workspaceOf,
  type AdminContext,
  type Role,
  type WorkspaceState,
} from "./admin.js";
import { fail, forbidden, invalid, limit } from "./errors.js";
import { membershipRow } from "./members.js";
import { serialized } from "./serialized.js";
import type {
  CreateInviteArgs,
  InvitePreviewRow,
  InviteRow,
  InviteState,
  OwnerMembershipRow,
  PublicContext,
} from "./sharing-types.js";

const DAY_MS = 86_400_000;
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

/**
 * Stores the token's hash and returns the invite with its `url`, once.
 * An owner invite needs an owner.
 */
export async function createInvite(
  ctx: AdminContext,
  input: CreateInviteArgs,
): Promise<InviteRow> {
  // Under the workspace's queue, so a removal that revokes this admin's
  // invites can't interleave with one being made.
  return serialized(input.workspaceId, () => issueInvite(ctx, input));
}

async function issueInvite(
  ctx: AdminContext,
  input: CreateInviteArgs,
): Promise<InviteRow> {
  const { state, role: held } = await requireRole(
    ctx,
    input.workspaceId,
    "ADMIN",
  );
  if (input.role === "OWNER" && RANK[held] < RANK.OWNER) forbidden("OWNER");
  await requireAssignableRole(ctx, input.role);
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
  const origin = (process.env.ISSUEYARD_CONNECT_URL ?? ctx.url).replace(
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
  if (document?.header.documentType !== "issueyard/workspace")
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
    inviterName: inviter ? memberLabel(inviter) : null,
  };
}

async function membership(
  ctx: AdminContext,
  workspace: { workspaceId: string; state: WorkspaceView },
  role: Role,
): Promise<OwnerMembershipRow> {
  return membershipRow(
    ctx,
    workspace.workspaceId,
    await driveOf(ctx, workspace.workspaceId),
    workspace.state as unknown as WorkspaceState,
    role,
    ctx.now().toISOString(),
  );
}

/**
 * Adds the caller to the role's roster and the listed project rosters,
 * writes the profile, and spends one use (04 "Invitations" step 3). The
 * profile takes `displayName`, the account's name, which this owner can't
 * read itself. A caller who already holds a role gets that membership and
 * spends nothing. No allowlist applies: an invite admits an account the home
 * refused.
 */
export async function acceptInvite(
  ctx: AdminContext,
  args: { token: string; displayName?: string | null },
): Promise<OwnerMembershipRow> {
  const displayName =
    args.displayName == null ? null : validDisplayName(args.displayName);
  const tokenHash = hashOf(args.token);
  const first = await inviteByHash(await sharing(), tokenHash);
  if (!first || first.revokedAt)
    fail("INVITE_INVALID", "This invitation link isn't valid.");
  return serialized(first.workspaceId, async () => {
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
    const held = await roleOf(bot, state);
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
      await admit(ctx, workspace.document, state, invite, displayName);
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
  displayName: string | null,
): Promise<void> {
  const roster = await rosterActions(asBot(ctx));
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
    await run(ctx, rosterId, [roster.add(ctx.caller)]);

  if (
    state.members.some((member) => member.address.toLowerCase() === ctx.caller)
  )
    return;
  await run(ctx, workspace.header.id, [
    Workspace.actions.upsertMemberProfile({
      profile: await newMemberProfile(
        ctx,
        state.members,
        ctx.caller,
        displayName,
      ),
      at: ctx.now().toISOString(),
    }),
  ]);
}
