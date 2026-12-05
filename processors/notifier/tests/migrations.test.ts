import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { sql } from "kysely";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { TABLES, up } from "../migrations.js";
import type { DB } from "../schema.js";

vi.setConfig({ testTimeout: 30_000 });

/** The `notifications` row of 03 "Index tables": column names before the first period. */
function specColumns(): string[] {
  const spec = readFileSync(
    join(import.meta.dirname, "../../../docs/specs/03-domain-model.md"),
    "utf8",
  );
  const row = spec
    .split("\n")
    .find((line) => line.startsWith("| `notifications` |"));
  const cell = row!
    .split("|")[2]
    .split(". ")[0]
    .replace(/\([^()]*\)/g, "");
  return cell.split(",").map((column) => column.trim().split(" ")[0]);
}

it("creates the notifier's tables, and `notifications` with the columns of 03 plus drive_id", async () => {
  const db = createTestRelationalDb();
  try {
    const store = await db.createNamespace<DB>("Notifier");
    await up(store);
    await up(store);
    const { rows } = await sql<{ table_name: string; column_name: string }>`
      select table_name, column_name from information_schema.columns
      where table_schema not in ('pg_catalog', 'information_schema')`.execute(
      store,
    );
    const byTable = new Map<string, string[]>();
    for (const row of rows)
      byTable.set(row.table_name, [
        ...(byTable.get(row.table_name) ?? []),
        row.column_name,
      ]);
    for (const table of TABLES) expect(byTable.has(table), table).toBe(true);
    expect([...byTable.get("notifications")!].sort()).toEqual(
      [...specColumns(), "drive_id"].sort(),
    );
  } finally {
    await db.destroy();
  }
});
