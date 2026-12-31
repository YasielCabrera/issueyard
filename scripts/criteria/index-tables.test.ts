import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, describe, expect, it } from "vitest";
import { codeSpans, proseLines, tables } from "./markdown.ts";
import { TABLES } from "../../processors/issue-index/migrations.ts";
import { IssueIndex } from "../../processors/issue-index/processor.ts";
import type { DB } from "../../processors/issue-index/schema.ts";
import { columnsByTable } from "../../tests/harness/columns.ts";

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

describe("IssueIndex tables", () => {
  it("creates the M1, M2, M4 and M5 tables of 03 with their columns and drive_id", async () => {
    db = createTestRelationalDb();
    const namespace = IssueIndex.getNamespace("any-drive");
    const store = await db.createNamespace<DB>(namespace);
    const processor = new IssueIndex(namespace, {}, store, "any-drive");
    await processor.initAndUpgrade();
    await processor.initAndUpgrade();

    const created = await columnsByTable(store);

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
    expect(IssueIndex.getNamespace("a")).toBe(IssueIndex.getNamespace("b"));
  });
});
