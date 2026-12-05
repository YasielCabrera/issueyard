// Owner: lane L2. The `invites` table (03 "Switchboard-private tables").
import type { Kysely } from "kysely";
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
export type InviteRow = InvitesTable;

/** Stores a new invite; only the token's hash is kept. */
export function insertInvite(
  _db: InvitesDb,
  _invite: InviteRecord,
): Promise<void> {
  throw new Error("not built: insertInvite");
}

/** The invite whose token hashes to `tokenHash`, whatever its state. */
export function inviteByHash(
  _db: InvitesDb,
  _tokenHash: string,
): Promise<InviteRecord | undefined> {
  throw new Error("not built: inviteByHash");
}

/** Every invite of a workspace, newest first. */
export function invitesOf(
  _db: InvitesDb,
  _workspaceId: string,
): Promise<InviteRecord[]> {
  throw new Error("not built: invitesOf");
}

/** Marks an invite revoked; false when the workspace has no such invite. */
export function revokeInviteRow(
  _db: InvitesDb,
  _workspaceId: string,
  _id: string,
  _at: Date,
): Promise<boolean> {
  throw new Error("not built: revokeInviteRow");
}

/** Counts one use against the invite's maximum; false when none is left. */
export function spendInviteUse(_db: InvitesDb, _id: string): Promise<boolean> {
  throw new Error("not built: spendInviteUse");
}
