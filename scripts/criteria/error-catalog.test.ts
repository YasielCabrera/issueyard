// The error catalog check against the repository's own specs and
// errors.json, rather than a synthetic fixture: the real catalog passes, and
// the criteria job fails as soon as one error is removed from either side.
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkErrorCatalog,
  ERRORS_JSON,
  screamingCase,
  specErrors,
} from "./error-catalog.ts";
import { CI_CONFIG, makeRepo } from "./fixture.ts";
import { runCriteriaJob } from "./main.ts";

const ROOT = join(import.meta.dirname, "../..");

let cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups) cleanup();
  cleanups = [];
});

/** A copy of the real specs and errors.json, with the job's CI file at M2. */
function copy(): string {
  const made = makeRepo({ ".github/workflows/ci.yml": CI_CONFIG(2) });
  cleanups.push(made.cleanup);
  cpSync(join(ROOT, "docs/specs"), join(made.root, "docs/specs"), {
    recursive: true,
  });
  cpSync(join(ROOT, ERRORS_JSON), join(made.root, ERRORS_JSON));
  return made.root;
}

type Catalog = { errors: { code: string }[] };
const readCatalog = (root: string) =>
  JSON.parse(readFileSync(join(root, ERRORS_JSON), "utf8")) as Catalog;

const catalogFailures = (root: string) =>
  runCriteriaJob(root, { checklist: join(root, "checklist.md") }).checks.find(
    (check) => check.name === "Error catalog",
  )!.failures;

describe("errors.json against the specs", () => {
  // AC 17-5
  it("holds every error of the operation tables of 03, 05, 07 and 09 and every code of 18", () => {
    const specs = specErrors(ROOT);
    const files = new Set(
      [...specs.codes.values()].map((where) => where.slice(0, 2)),
    );
    // Each source contributes: a parser that silently read nothing would
    // pass the comparison with an empty side.
    for (const spec of ["03", "05", "07", "09", "18"])
      expect(files, `spec ${spec} names errors`).toContain(spec);
    const codes = new Set(readCatalog(ROOT).errors.map((e) => e.code));
    for (const code of specs.codes.keys()) expect(codes).toContain(code);
    for (const code of [
      "STALE_REVISION",
      "REASSIGN_CATEGORY_MISMATCH",
      "NOT_FOUND",
      "LIMIT_EXCEEDED",
      "RATE_LIMITED",
    ])
      expect(specs.codes.has(code), code).toBe(true);
    expect(checkErrorCatalog(ROOT, 2).failures).toEqual([]);
  });

  // AC 17-5
  it("fails the criteria job when an error is removed from errors.json", () => {
    const root = copy();
    expect(catalogFailures(root)).toEqual([]);
    const catalog = readCatalog(root);
    catalog.errors = catalog.errors.filter(
      (entry) => entry.code !== "REASSIGN_CATEGORY_MISMATCH",
    );
    writeFileSync(join(root, ERRORS_JSON), JSON.stringify(catalog));
    const result = runCriteriaJob(root, {
      checklist: join(root, "checklist.md"),
    });
    expect(result.failed).toBe(true);
    expect(
      result.output.some((line) =>
        line.startsWith("Error catalog: 1 failure(s)"),
      ),
    ).toBe(true);
    expect(catalogFailures(root)).toEqual([
      expect.stringContaining(
        "REASSIGN_CATEGORY_MISMATCH is in a spec table and not in",
      ),
    ]);
  });

  // AC 17-5
  it("fails the criteria job when an error is removed from the spec tables", () => {
    const root = copy();
    const file = join(root, "docs/specs/03-domain-model.md");
    const pascal = "ReassignCategoryMismatch";
    expect(screamingCase(pascal)).toBe("REASSIGN_CATEGORY_MISMATCH");
    const text = readFileSync(file, "utf8");
    expect(text).toContain(`\`${pascal}\``);
    writeFileSync(file, text.replace(`, \`${pascal}\``, ""));
    const result = runCriteriaJob(root, {
      checklist: join(root, "checklist.md"),
    });
    expect(result.failed).toBe(true);
    expect(
      result.output.some((line) =>
        line.startsWith("Error catalog: 1 failure(s)"),
      ),
    ).toBe(true);
    expect(catalogFailures(root)).toEqual([
      expect.stringContaining(
        "REASSIGN_CATEGORY_MISMATCH is in the catalog and no spec table names it",
      ),
    ]);
  });
});
