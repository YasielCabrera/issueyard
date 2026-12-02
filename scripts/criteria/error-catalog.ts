import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { CheckResult } from "./check.ts";
import {
  codeSpans,
  type Line,
  proseLines,
  sections,
  tables,
} from "./markdown.ts";
import { readSpec } from "./specs.ts";

export const ERRORS_JSON = "packages/agent-client/src/errors.json";

/** errors.json arrives with the M1 contracts (17 criterion 5 is tagged M1). */
export const ERRORS_JSON_FROM = 1;

const REDUCER_SPECS = ["03", "05", "07", "09"];
const PASCAL = /^[A-Z][a-z0-9]+(?:[A-Z][a-z0-9]*)*$/;
const SCREAMING = /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$|^[A-Z]{3,}$/;
const SNAKE = /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/;

export type SpecErrors = {
  /** Reducer errors and GraphQL codes, as the `code` of an entry. */
  codes: Map<string, string>;
  /** The MCP codes of 10, with where each is named. */
  mcp: Map<string, string>;
};

export function screamingCase(pascal: string): string {
  return pascal.replaceAll(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase();
}

function columnSpans(
  lines: Line[],
  column: (header: string) => boolean,
): { line: number; span: string }[] {
  const found: { line: number; span: string }[] = [];
  for (const table of tables(lines)) {
    const index = table.header.findIndex(column);
    if (index === -1) {
      continue;
    }
    for (const row of table.rows) {
      for (const span of codeSpans(row.cells[index] ?? "")) {
        found.push({ line: row.line, span });
      }
    }
  }
  return found;
}

/**
 * The errors the specs name: the Errors column of the operation tables of 03,
 * 05, 07 and 09 and of the mutation table of 18, the code table under 18
 * "Errors", and the code table under 10 "Errors".
 */
export function specErrors(root: string): SpecErrors {
  const result: SpecErrors = { codes: new Map(), mcp: new Map() };
  const isErrorsColumn = (header: string) =>
    header === "Errors" || header === "Error";

  for (const number of [...REDUCER_SPECS, "18"]) {
    const spec = readSpec(root, number);
    if (!spec) {
      continue;
    }
    for (const { line, span } of columnSpans(
      proseLines(spec.text),
      isErrorsColumn,
    )) {
      const where = `${spec.file}:${line}`;
      if (PASCAL.test(span)) {
        result.codes.set(screamingCase(span), where);
      } else if (number === "18" && SCREAMING.test(span)) {
        result.codes.set(span, where);
      }
    }
  }

  const graphql = readSpec(root, "18");
  const graphqlErrors =
    graphql && sections(graphql.text).find((s) => s.title === "Errors");
  if (graphql && graphqlErrors) {
    for (const { line, span } of columnSpans(
      graphqlErrors.body,
      (h) => h === "Code",
    )) {
      if (SCREAMING.test(span)) {
        result.codes.set(span, `${graphql.file}:${line}`);
      }
    }
  }

  const agents = readSpec(root, "10");
  const mcpErrors =
    agents && sections(agents.text).find((s) => s.title === "Errors");
  if (agents && mcpErrors) {
    for (const { line, span } of columnSpans(
      mcpErrors.body,
      (h) => h === "Code",
    )) {
      if (SNAKE.test(span)) {
        result.mcp.set(span, `${agents.file}:${line}`);
      }
    }
  }
  return result;
}

export type CatalogEntry = { code: string; mcp?: string };

/** Entries are an array, or `{ "errors": [...] }`; each has a `code` and may name an `mcp` code. */
export function parseCatalog(json: unknown): CatalogEntry[] | string {
  const list: unknown = Array.isArray(json)
    ? json
    : (json as { errors?: unknown } | null)?.errors;
  if (!Array.isArray(list)) {
    return "expected an array of entries, or an object with an errors array";
  }
  const entries: CatalogEntry[] = [];
  for (const [index, item] of list.entries()) {
    const entry = item as { code?: unknown; mcp?: unknown } | null;
    if (typeof entry?.code !== "string") {
      return `entry ${index} has no string code`;
    }
    const mcp =
      typeof entry.mcp === "string"
        ? entry.mcp
        : typeof (entry.mcp as { code?: unknown } | undefined)?.code ===
            "string"
          ? (entry.mcp as { code: string }).code
          : undefined;
    entries.push({ code: entry.code, mcp });
  }
  return entries;
}

export function compareCatalog(
  specs: SpecErrors,
  entries: CatalogEntry[],
): string[] {
  const failures: string[] = [];
  const codes = new Set(entries.map((e) => e.code));
  const mapped = new Set(entries.flatMap((e) => (e.mcp ? [e.mcp] : [])));
  for (const [code, where] of specs.codes) {
    if (!codes.has(code)) {
      failures.push(
        `${where}: ${code} is in a spec table and not in ${ERRORS_JSON}`,
      );
    }
  }
  for (const [code, where] of specs.mcp) {
    if (!codes.has(code) && !mapped.has(code)) {
      failures.push(
        `${where}: the MCP code ${code} is in a spec table and not in ${ERRORS_JSON}`,
      );
    }
  }
  for (const entry of entries) {
    if (!specs.codes.has(entry.code) && !specs.mcp.has(entry.code)) {
      failures.push(
        `${ERRORS_JSON}: ${entry.code} is in the catalog and no spec table names it`,
      );
    }
    if (entry.mcp && !specs.mcp.has(entry.mcp)) {
      failures.push(
        `${ERRORS_JSON}: ${entry.code} maps to the MCP code ${entry.mcp}, which 10 "Errors" doesn't list`,
      );
    }
  }
  return failures;
}

export function checkErrorCatalog(
  root: string,
  milestone: number,
): CheckResult {
  const result: CheckResult = {
    name: "Error catalog",
    failures: [],
    notes: [],
  };
  const path = join(root, ERRORS_JSON);
  if (!existsSync(path)) {
    if (milestone < ERRORS_JSON_FROM) {
      result.notes.push(
        `${ERRORS_JSON} doesn't exist yet; it is required from M${ERRORS_JSON_FROM}`,
      );
    } else {
      result.failures.push(
        `${ERRORS_JSON} doesn't exist; it is required from M${ERRORS_JSON_FROM}`,
      );
    }
    return result;
  }
  let entries: CatalogEntry[] | string;
  try {
    entries = parseCatalog(JSON.parse(readFileSync(path, "utf8")));
  } catch (error) {
    entries = `not valid JSON: ${(error as Error).message}`;
  }
  if (typeof entries === "string") {
    result.failures.push(`${ERRORS_JSON}: ${entries}`);
    return result;
  }
  const specs = specErrors(root);
  result.failures.push(...compareCatalog(specs, entries));
  result.notes.push(
    `${entries.length} entries against ${specs.codes.size} spec codes and ${specs.mcp.size} MCP codes`,
  );
  return result;
}
