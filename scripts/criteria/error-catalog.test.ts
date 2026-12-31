// The error catalog check against the repository's own specs and
// errors.json, rather than a synthetic fixture: the real catalog passes, and
// the criteria job fails as soon as one error is removed from either side.
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkErrorCatalog,
  ERRORS_JSON,
  screamingCase,
  specErrors,
} from "./error-catalog.ts";
import { CI_CONFIG, makeRepo } from "./fixture.ts";
import { runCriteriaJob } from "./main.ts";

const ROOT = join(import.meta.dirname, "../..");

/** A copy of the real specs and errors.json, with the job's CI file at M2. */
function copy(): string {
  const root = makeRepo({ ".github/workflows/ci.yml": CI_CONFIG(2) });
  cpSync(join(ROOT, "docs/specs"), join(root, "docs/specs"), {
    recursive: true,
  });
  cpSync(join(ROOT, ERRORS_JSON), join(root, ERRORS_JSON));
  return root;
}

type Catalog = { errors: { code: string }[] };
const readCatalog = (root: string) =>
  JSON.parse(readFileSync(join(root, ERRORS_JSON), "utf8")) as Catalog;

/** Runs the job, which must fail with one catalog failure, `message`. */
function expectCatalogFailure(root: string, message: string): void {
  const result = runCriteriaJob(root);
  expect(result.failed).toBe(true);
  expect(
    result.output.some((line) =>
      line.startsWith("Error catalog: 1 failure(s)"),
    ),
  ).toBe(true);
  expect(
    result.checks.find((check) => check.name === "Error catalog")!.failures,
  ).toEqual([expect.stringContaining(message)]);
}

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
    for (const code of [
      "STALE_REVISION",
      "REASSIGN_CATEGORY_MISMATCH",
      "NOT_FOUND",
      "LIMIT_EXCEEDED",
      "RATE_LIMITED",
    ])
      expect(specs.codes.has(code), code).toBe(true);
    expect(checkErrorCatalog(ROOT).failures).toEqual([]);
  });

  // AC 17-5
  it("fails the criteria job when an error is removed from errors.json", () => {
    const root = copy();
    expect(checkErrorCatalog(root).failures).toEqual([]);
    const catalog = readCatalog(root);
    catalog.errors = catalog.errors.filter(
      (entry) => entry.code !== "REASSIGN_CATEGORY_MISMATCH",
    );
    writeFileSync(join(root, ERRORS_JSON), JSON.stringify(catalog));
    expectCatalogFailure(
      root,
      "REASSIGN_CATEGORY_MISMATCH is in a spec table and not in",
    );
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
    expectCatalogFailure(
      root,
      "REASSIGN_CATEGORY_MISMATCH is in the catalog and no spec table names it",
    );
  });
});
