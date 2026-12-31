// The `invites` table (03 "Switchboard-private tables").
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

export type InviteRow = Selectable<InvitesTable>;

function record(row: InviteRow): InviteRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    tokenHash: row.token_hash,
    role: row.role as InviteRecord["role"],
    projectIds: row.project_ids as string[],
    expiresAt: row.expires_at,
    maxUses: row.max_uses,
    uses: row.uses,
    createdBy: row.created_by,
    createdAt: row.created_at,
    revokedAt: row.revoked_at,
  };
}

/** Stores a new invite; only the token's hash is kept. */
export async function insertInvite(
  db: Kysely<DB>,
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
  db: Kysely<DB>,
  tokenHash: string,
): Promise<InviteRecord | undefined> {
  const row = await db
    .selectFrom("invites")
    .selectAll()
    .where("token_hash", "=", tokenHash)
    .executeTakeFirst();
  return row ? record(row) : undefined;
}

/** Every invite of a workspace, newest first. */
export async function invitesOf(
  db: Kysely<DB>,
  workspaceId: string,
): Promise<InviteRecord[]> {
  const rows = await db
    .selectFrom("invites")
    .selectAll()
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
  db: Kysely<DB>,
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
  db: Kysely<DB>,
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
  db: Kysely<DB>,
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
  db: Kysely<DB>,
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
  db: Kysely<DB>,
  id: string,
): Promise<void> {
  await db
    .updateTable("invites")
    .set({ uses: sql`greatest(uses - 1, 0)` })
    .where("id", "=", id)
    .execute();
}
