/**
 * Owner: lane L7b. Step 5 of the move (02 "Moving a workspace to a cloud
 * home"): the tables that can't be rebuilt from the documents, exported on
 * the desktop and imported on the cloud in chunks of at most 1 MiB. Tokens
 * are not in these tables. Rows are written once: an import that arrives
 * twice changes nothing.
 */
import type { Expression, ExpressionBuilder, Kysely, SqlBool } from "kysely";
import {
  gateway,
  movesWithWorkspace,
} from "../../processors/agent-gateway/index.js";
import { githubSync } from "../../processors/github-sync/index.js";
import { notifierDb } from "../../processors/notifier/index.js";
import { sharing } from "../../processors/sharing/index.js";
import { fail, invalid } from "./errors.js";

export const TRANSFER_TABLES = [
  "agent_calls",
  "invites",
  "notifications",
  "attachment_links",
  "agent_external_refs",
] as const;
export type TransferTable = (typeof TRANSFER_TABLES)[number];

export const CHUNK_BYTES = 1024 * 1024;

type Row = Record<string, unknown>;
type Loose = Kysely<Record<string, Row>>;

type Shape = {
  /** Unique within a workspace: the export's cursor and order. */
  key: string;
  json: readonly string[];
  /** For a table with a `state`: the rows that move, which arrive `final`. */
  final?: (
    eb: ExpressionBuilder<Record<string, Row>, string>,
  ) => Expression<SqlBool>;
};

const SHAPES: Record<TransferTable, Shape> = {
  agent_calls: { key: "id", json: ["operation_ids"] },
  invites: { key: "id", json: ["project_ids"] },
  notifications: { key: "id", json: ["payload"] },
  attachment_links: { key: "id", json: [] },
  agent_external_refs: {
    key: "external_ref",
    json: ["origin_json"],
    final: movesWithWorkspace,
  },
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
    case "agent_external_refs":
      return (await gateway()).db as unknown as Loose;
  }
}

const sizeOf = (row: Row) => Buffer.byteLength(JSON.stringify(row));

export type Chunk = { rows: Row[]; next: string | null };

/**
 * The rows of `table` for the workspace after `cursor` (the last key sent), at
 * most `maxBytes` of them as JSON. One row larger than the limit goes alone.
 */
export async function exportChunk(
  table: TransferTable,
  workspaceId: string,
  cursor: string | null,
  maxBytes = CHUNK_BYTES,
): Promise<Chunk> {
  const db = await dbOf(table);
  const { key, final } = SHAPES[table];
  const rowsOf = () => {
    const query = db
      .selectFrom(table)
      .where("workspace_id", "=", workspaceId)
      .orderBy(key);
    return final ? query.where(final) : query;
  };
  const page = cursor ? rowsOf().where(key, ">", cursor) : rowsOf();
  const rows: Row[] = [];
  let bytes = 2;
  let more = false;
  for (const row of (await page.selectAll().limit(500).execute()) as Row[]) {
    const size = sizeOf(row) + 1;
    if (rows.length > 0 && bytes + size > maxBytes) {
      more = true;
      break;
    }
    rows.push(final ? { ...row, state: "final" } : row);
    bytes += size;
  }
  const last = rows.at(-1);
  if (!last) return { rows, next: null };
  if (!more) {
    const rest = await rowsOf()
      .select(key)
      .where(key, ">", String(last[key]))
      .limit(1)
      .executeTakeFirst();
    more = rest !== undefined;
  }
  return { rows, next: more ? String(last[key]) : null };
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
  const { key, json, final } = SHAPES[table];
  let added = 0;
  for (const row of rows) {
    if (row.workspace_id !== workspaceId || typeof row[key] !== "string")
      invalid("rows", "A row doesn't belong to this workspace.");
    if (final && row.state !== "final")
      invalid("rows", `A row of ${table} that doesn't move.`);
    const values = { ...row };
    for (const column of json)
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
