// Owner: lane L2. The `invites` table (03 "Switchboard-private tables").
import { sql, type Kysely, type Selectable } from "kysely";
import type { DB, InvitesTable } from "./schema.js";

export type InviteRecord = {
  id: string;
  workspaceId: string;
  tokenHash: string;
  role: "OWNER" | "ADMIN" | "MEMBER" | "GUEST";
  projectIds: string[];
  expiresAt: Date;
  maxUses: number;
  uses: number;
  createdBy: string;
  createdAt: Date;
  revokedAt: Date | null;
};

export type InvitesDb = Kysely<DB>;
export type InviteRow = Selectable<InvitesTable>;

const COLUMNS = [
  "id",
  "workspace_id",
  "token_hash",
  "role",
  "project_ids",
  "expires_at",
  "max_uses",
  "uses",
  "created_by",
  "created_at",
  "revoked_at",
] as const;

function record(row: InviteRow): InviteRecord {
  const projectIds =
    typeof row.project_ids === "string"
      ? (JSON.parse(row.project_ids) as string[])
      : (row.project_ids as string[]);
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    tokenHash: row.token_hash,
    role: row.role as InviteRecord["role"],
    projectIds,
    expiresAt: new Date(row.expires_at),
    maxUses: row.max_uses,
    uses: row.uses,
    createdBy: row.created_by,
    createdAt: new Date(row.created_at),
    revokedAt: row.revoked_at ? new Date(row.revoked_at) : null,
  };
}

/** Stores a new invite; only the token's hash is kept. */
export async function insertInvite(
  db: InvitesDb,
  invite: InviteRecord,
): Promise<void> {
  await db
    .insertInto("invites")
    .values({
      id: invite.id,
      workspace_id: invite.workspaceId,
      token_hash: invite.tokenHash,
      role: invite.role,
      project_ids: JSON.stringify(invite.projectIds),
      expires_at: invite.expiresAt,
      max_uses: invite.maxUses,
      uses: invite.uses,
      created_by: invite.createdBy,
      created_at: invite.createdAt,
      revoked_at: invite.revokedAt,
    })
    .execute();
}

/** The invite whose token hashes to `tokenHash`, whatever its state. */
export async function inviteByHash(
  db: InvitesDb,
  tokenHash: string,
): Promise<InviteRecord | undefined> {
  const row = await db
    .selectFrom("invites")
    .select(COLUMNS)
    .where("token_hash", "=", tokenHash)
    .executeTakeFirst();
  return row ? record(row) : undefined;
}

/** Every invite of a workspace, newest first. */
export async function invitesOf(
  db: InvitesDb,
  workspaceId: string,
): Promise<InviteRecord[]> {
  const rows = await db
    .selectFrom("invites")
    .select(COLUMNS)
    .where("workspace_id", "=", workspaceId)
    .orderBy("created_at", "desc")
    .orderBy("id", "desc")
    .execute();
  return rows.map((row) => record(row));
}

/**
 * Marks an invite revoked and keeps the first revocation time; false when
 * the workspace has no such invite.
 */
export async function revokeInviteRow(
  db: InvitesDb,
  workspaceId: string,
  id: string,
  at: Date,
): Promise<boolean> {
  const result = await db
    .updateTable("invites")
    .set({ revoked_at: sql`coalesce(revoked_at, ${at})` })
    .where("workspace_id", "=", workspaceId)
    .where("id", "=", id)
    .returning("id")
    .executeTakeFirst();
  return result !== undefined;
}

/** Revokes every live invite of a workspace, keeping earlier revocation times. */
export async function revokeInvitesOf(
  db: InvitesDb,
  workspaceId: string,
  at: Date,
): Promise<void> {
  await db
    .updateTable("invites")
    .set({ revoked_at: at })
    .where("workspace_id", "=", workspaceId)
    .where("revoked_at", "is", null)
    .execute();
}

/**
 * Revokes the live invites `createdBy` made, except those of a role in
 * `keepRoles`: what a creator who left, was removed or was demoted can no
 * longer vouch for.
 */
export async function revokeInvitesBy(
  db: InvitesDb,
  workspaceId: string,
  createdBy: string,
  at: Date,
  keepRoles: readonly InviteRecord["role"][] = [],
): Promise<void> {
  let update = db
    .updateTable("invites")
    .set({ revoked_at: at })
    .where("workspace_id", "=", workspaceId)
    .where("created_by", "=", createdBy.toLowerCase())
    .where("revoked_at", "is", null);
  if (keepRoles.length) update = update.where("role", "not in", [...keepRoles]);
  await update.execute();
}

/**
 * Counts one use against the invite's maximum; false when none is left or
 * the invite was revoked in the meantime.
 */
export async function spendInviteUse(
  db: InvitesDb,
  id: string,
): Promise<boolean> {
  const result = await db
    .updateTable("invites")
    .set({ uses: sql`uses + 1` })
    .where("id", "=", id)
    .where("revoked_at", "is", null)
    .where(sql<boolean>`uses < max_uses`)
    .returning("id")
    .executeTakeFirst();
  return result !== undefined;
}

/** Gives back a use that `spendInviteUse` counted for an accept that then failed. */
export async function refundInviteUse(
  db: InvitesDb,
  id: string,
): Promise<void> {
  await db
    .updateTable("invites")
    .set({ uses: sql`greatest(uses - 1, 0)` })
    .where("id", "=", id)
    .execute();
}
