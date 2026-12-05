import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";
import { codeSpans, proseLines, tables } from "./markdown.ts";
import { TABLES } from "../../processors/ticket-index/migrations.ts";
import { TicketIndex } from "../../processors/ticket-index/processor.ts";
import type { DB } from "../../processors/ticket-index/schema.ts";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

/** Table name to column names, from the table under 03 "Index tables". */
function specColumns(): Map<string, string[]> {
  const spec = readFileSync(
    join(import.meta.dirname, "../../docs/specs/03-domain-model.md"),
    "utf8",
  );
  const result = new Map<string, string[]>();
  for (const table of tables(proseLines(spec))) {
    if (table.header[0] !== "Table" || table.header[1] !== "Columns") continue;
    for (const row of table.rows) {
      const name = codeSpans(row.cells[0])[0];
      const cell = row.cells[1].split(". ")[0].replace(/\([^()]*\)/g, "");
      result.set(
        name,
        cell.split(",").map((column) => column.trim().split(" ")[0]),
      );
    }
  }
  return result;
}

describe("TicketIndex tables", () => {
  it("creates the M1, M2, M4 and M5 tables of 03 with their columns and drive_id", async () => {
    db = createTestRelationalDb();
    const namespace = TicketIndex.getNamespace("any-drive");
    const store = await db.createNamespace<DB>(namespace);
    const processor = new TicketIndex(namespace, {}, store, "any-drive");
    await processor.initAndUpgrade();
    await processor.initAndUpgrade();

    const { rows } = await sql<{ table_name: string; column_name: string }>`
      select table_name, column_name from information_schema.columns
      where table_schema not in ('pg_catalog', 'information_schema')`.execute(
      store,
    );
    const created = new Map<string, string[]>();
    for (const row of rows)
      created.set(row.table_name, [
        ...(created.get(row.table_name) ?? []),
        row.column_name,
      ]);

    const spec = specColumns();
    expect([...created.keys()].sort()).toEqual([...TABLES].sort());
    for (const table of TABLES) {
      expect(spec.get(table), table).toBeDefined();
      expect([...created.get(table)!].sort(), table).toEqual(
        [...spec.get(table)!, "drive_id"].sort(),
      );
    }
  });

  it("keeps one namespace for every drive", () => {
    expect(TicketIndex.getNamespace("a")).toBe(TicketIndex.getNamespace("b"));
  });
});
