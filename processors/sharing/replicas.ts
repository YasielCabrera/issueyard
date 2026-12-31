// The `replicas` table: the drives this Switchboard replicates, so a detach knows which drive is a copy and never deletes one it owns (Q26).
import type { Kysely } from "kysely";
import type { DB } from "./schema.js";

export type ReplicaRecord = {
  driveId: string;
  ownerUrl: string;
  membershipId: string | null;
  createdAt: Date;
};

/** Records a replica; a known drive keeps its row except for the owner URL, which a move changes. */
export async function saveReplica(
  db: Kysely<DB>,
  replica: ReplicaRecord,
): Promise<void> {
  await db
    .insertInto("replicas")
    .values({
      drive_id: replica.driveId,
      owner_url: replica.ownerUrl,
      membership_id: replica.membershipId,
      created_at: replica.createdAt,
    })
    .onConflict((conflict) =>
      conflict.column("drive_id").doUpdateSet({ owner_url: replica.ownerUrl }),
    )
    .execute();
}

/** Every recorded replica. */
export async function listReplicas(db: Kysely<DB>): Promise<ReplicaRecord[]> {
  const rows = await db.selectFrom("replicas").selectAll().execute();
  return rows.map((row) => ({
    driveId: row.drive_id,
    ownerUrl: row.owner_url,
    membershipId: row.membership_id,
    createdAt: row.created_at,
  }));
}

/** Deletes the record of a drive; false when it held none. */
export async function deleteReplica(
  db: Kysely<DB>,
  driveId: string,
): Promise<boolean> {
  const result = await db
    .deleteFrom("replicas")
    .where("drive_id", "=", driveId)
    .executeTakeFirst();
  return Number(result.numDeletedRows) > 0;
}
