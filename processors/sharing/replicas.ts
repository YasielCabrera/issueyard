// Owner: lane L7a. The `replicas` table: remotes added again at start (Q26).
import type { Kysely } from "kysely";
import type { DB } from "./schema.js";

export type ReplicasDb = Kysely<DB>;

export type ReplicaRecord = {
  driveId: string;
  ownerUrl: string;
  membershipId: string | null;
  createdAt: Date;
};

/** Records a replica; a known drive is left as it is, so a retry is harmless. */
export function saveReplica(
  _db: ReplicasDb,
  _replica: ReplicaRecord,
): Promise<void> {
  throw new Error("not built: saveReplica");
}

/** Every replica to add again at start. */
export function listReplicas(_db: ReplicasDb): Promise<ReplicaRecord[]> {
  throw new Error("not built: listReplicas");
}

/** Deletes the record of a drive; false when it held none. */
export function deleteReplica(
  _db: ReplicasDb,
  _driveId: string,
): Promise<boolean> {
  throw new Error("not built: deleteReplica");
}
