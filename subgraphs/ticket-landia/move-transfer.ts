/**
 * Owner: lane L7b. Step 5 of the move (02 "Moving a workspace to a cloud
 * home"): the tables that can't be rebuilt from the documents, exported on
 * the desktop and imported on the cloud in chunks of at most 1 MiB. Tokens
 * are not in these tables. Rows are written once: an import that arrives
 * twice changes nothing.
 */
import type { Kysely } from "kysely";
import { gateway } from "../../processors/agent-gateway/index.js";
import { githubSync } from "../../processors/github-sync/index.js";
import { notifierDb } from "../../processors/notifier/index.js";
import { sharing } from "../../processors/sharing/index.js";
import { fail, invalid } from "./errors.js";

export const TRANSFER_TABLES = [
  "agent_calls",
  "invites",
  "notifications",
  "attachment_links",
] as const;
export type TransferTable = (typeof TRANSFER_TABLES)[number];

export const CHUNK_BYTES = 1024 * 1024;

type Row = Record<string, unknown>;
type Loose = Kysely<Record<string, Row>>;

const JSON_COLUMNS: Record<TransferTable, readonly string[]> = {
  agent_calls: ["operation_ids"],
  invites: ["project_ids"],
  notifications: ["payload"],
  attachment_links: [],
};

async function dbOf(table: TransferTable): Promise<Loose> {
  switch (table) {
    case "agent_calls":
      return (await gateway()).db as unknown as Loose;
    case "invites":
      return (await sharing()) as unknown as Loose;
    case "notifications": {
      const db = notifierDb();
      if (!db) return fail("MOVE_NOT_READY", "The notifier hasn't started.");
      return db as unknown as Loose;
    }
    case "attachment_links":
      return (await githubSync()).tables.db as unknown as Loose;
  }
}

const sizeOf = (row: Row) => Buffer.byteLength(JSON.stringify(row));

export type Chunk = { rows: Row[]; next: string | null };

/**
 * The rows of `table` for the workspace after `cursor` (the last id sent), at
 * most `maxBytes` of them as JSON. One row larger than the limit goes alone.
 */
export async function exportChunk(
  table: TransferTable,
  workspaceId: string,
  cursor: string | null,
  maxBytes = CHUNK_BYTES,
): Promise<Chunk> {
  const db = await dbOf(table);
  let query = db
    .selectFrom(table)
    .selectAll()
    .where("workspace_id", "=", workspaceId)
    .orderBy("id")
    .limit(500);
  if (cursor) query = query.where("id", ">", cursor);
  const rows: Row[] = [];
  let bytes = 2;
  let more = false;
  for (const row of (await query.execute()) as Row[]) {
    const size = sizeOf(row) + 1;
    if (rows.length > 0 && bytes + size > maxBytes) {
      more = true;
      break;
    }
    rows.push(row);
    bytes += size;
  }
  const last = rows.at(-1);
  if (!last) return { rows, next: null };
  if (!more) {
    const rest = await db
      .selectFrom(table)
      .select("id")
      .where("workspace_id", "=", workspaceId)
      .where("id", ">", String(last.id))
      .limit(1)
      .executeTakeFirst();
    more = rest !== undefined;
  }
  return { rows, next: more ? String(last.id) : null };
}

/** Writes the rows of one chunk; a row already there stays as it is. Returns how many were new. */
export async function importChunk(
  table: TransferTable,
  workspaceId: string,
  rows: Row[],
): Promise<number> {
  if (JSON.stringify(rows).length > CHUNK_BYTES * 2)
    invalid("rows", "A chunk is at most 1 MiB.");
  const db = await dbOf(table);
  let added = 0;
  for (const row of rows) {
    if (row.workspace_id !== workspaceId || typeof row.id !== "string")
      invalid("rows", "A row doesn't belong to this workspace.");
    const values = { ...row };
    for (const column of JSON_COLUMNS[table])
      if (values[column] !== undefined && values[column] !== null)
        values[column] = JSON.stringify(values[column]);
    const result = await db
      .insertInto(table)
      .values(values)
      .onConflict((conflict) => conflict.doNothing())
      .executeTakeFirst();
    added += Number(result.numInsertedOrUpdatedRows ?? 0);
  }
  return added;
}

/** Every chunk of every table for the workspace, in order: what the move job sends. */
export async function* exportAll(
  workspaceId: string,
  maxBytes = CHUNK_BYTES,
): AsyncGenerator<{ table: TransferTable } & Chunk> {
  for (const table of TRANSFER_TABLES) {
    let cursor: string | null = null;
    do {
      const chunk = await exportChunk(table, workspaceId, cursor, maxBytes);
      if (chunk.rows.length > 0) yield { table, ...chunk };
      cursor = chunk.next;
    } while (cursor);
  }
}
