// Owner: lane L7b. The `workspace_moves` table (02 "Moving a workspace to a cloud home").
import type { Kysely } from "kysely";
import type { DB } from "./schema.js";

export type MovesDb = Kysely<DB>;

export type MoveRecord = {
  workspaceId: string;
  targetUrl: string;
  state: "preparing" | "moving" | "finalized";
  startedAt: Date;
};

/** Writes or replaces the move of a workspace. */
export function saveMove(_db: MovesDb, _move: MoveRecord): Promise<void> {
  throw new Error("not built: saveMove");
}

/** The move of a workspace, if one is recorded. */
export function moveOf(
  _db: MovesDb,
  _workspaceId: string,
): Promise<MoveRecord | undefined> {
  throw new Error("not built: moveOf");
}

/** Deletes the move of a workspace; false when it held none. */
export function clearMove(
  _db: MovesDb,
  _workspaceId: string,
): Promise<boolean> {
  throw new Error("not built: clearMove");
}
