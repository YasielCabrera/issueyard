import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { codeSpans, sections, tables } from "./markdown.ts";
import {
  FIELDS,
  OPERATORS,
  type FilterSet,
} from "../../packages/filters/src/index.ts";

const spec = readFileSync(
  join(import.meta.dirname, "../../docs/specs/06-views-and-navigation.md"),
  "utf8",
);
const section = sections(spec).find((s) => s.title === "Filter schema")!;
const [fieldTable, operatorTable] = tables(section.body);

describe("the filter schema matches 06", () => {
  it("has every field of 06 with its kind", () => {
    const fields = fieldTable.rows.flatMap((row) =>
      codeSpans(row.cells[0]).map((name) => [name, row.cells[1].trim()]),
    );
    expect(
      Object.entries(FIELDS).map(([name, field]) => [name, field.kind]),
    ).toEqual(fields);
  });

  it("has the operators of 06 for each kind", () => {
    const operators = Object.fromEntries(
      operatorTable.rows.map((row) => [
        row.cells[0].trim(),
        codeSpans(row.cells[1]),
      ]),
    );
    expect(operators).toEqual(OPERATORS);
  });

  it("types the example set of 06", () => {
    const block = /```json\n([\s\S]*?)```/.exec(
      spec.slice(spec.indexOf("## Filter schema")),
    )![1];
    const example: FilterSet = {
      version: 1,
      match: "all",
      conditions: [
        {
          id: "c1",
          field: "statusCategory",
          op: "is_not",
          values: ["COMPLETED", "CANCELED"],
        },
        { id: "c2", field: "assignee", op: "is", values: ["me", null] },
        { id: "c3", field: "dueDate", op: "before", values: ["today+7"] },
      ],
    };
    expect(JSON.parse(block)).toEqual(example);
  });
});
