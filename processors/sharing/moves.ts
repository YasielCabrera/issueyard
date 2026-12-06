// Owner: lane L7b. The `workspace_moves` table (02 "Moving a workspace to a cloud home"): a row in state `moving` is the flag that freezes a workspace's authoritative jobs.
import type { Kysely } from "kysely";
import { resetWorkspaceMoving } from "../shared/moving.js";
import type { DB } from "./schema.js";

export type MovesDb = Kysely<DB>;

export type MoveState = "preparing" | "moving" | "finalized";

export type MoveRecord = {
  workspaceId: string;
  targetUrl: string;
  state: MoveState;
  startedAt: Date;
};

const toRecord = (row: {
  workspace_id: string;
  target_url: string;
  state: string;
  started_at: Date | string;
}): MoveRecord => ({
  workspaceId: row.workspace_id,
  targetUrl: row.target_url,
  state: row.state as MoveState,
  startedAt: new Date(row.started_at),
});

/** Writes or replaces the move of a workspace. */
export async function saveMove(db: MovesDb, move: MoveRecord): Promise<void> {
  await db
    .insertInto("workspace_moves")
    .values({
      workspace_id: move.workspaceId,
      target_url: move.targetUrl,
      state: move.state,
      started_at: move.startedAt,
    })
    .onConflict((conflict) =>
      conflict.column("workspace_id").doUpdateSet({
        target_url: move.targetUrl,
        state: move.state,
        started_at: move.startedAt,
      }),
    )
    .execute();
}

/** The move of a workspace, if one is recorded. */
export async function moveOf(
  db: MovesDb,
  workspaceId: string,
): Promise<MoveRecord | undefined> {
  const row = await db
    .selectFrom("workspace_moves")
    .selectAll()
    .where("workspace_id", "=", workspaceId)
    .executeTakeFirst();
  return row ? toRecord(row) : undefined;
}

/** Deletes the move of a workspace; false when it held none. */
export async function clearMove(
  db: MovesDb,
  workspaceId: string,
): Promise<boolean> {
  const result = await db
    .deleteFrom("workspace_moves")
    .where("workspace_id", "=", workspaceId)
    .executeTakeFirst();
  return Number(result.numDeletedRows) > 0;
}

/** Freezes the workspaces whose move is in state `moving`, as before a restart. */
export async function loadMoves(db: MovesDb): Promise<void> {
  const rows = await db
    .selectFrom("workspace_moves")
    .select("workspace_id")
    .where("state", "=", "moving")
    .execute();
  resetWorkspaceMoving(rows.map((row) => row.workspace_id));
}
