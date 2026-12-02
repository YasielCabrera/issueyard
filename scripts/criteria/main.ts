import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import type { CheckResult } from "./check.ts";
import { checkConfigKeys } from "./config-keys.ts";
import { evaluate, listing, renderChecklist, tags } from "./criteria.ts";
import { checkErrorCatalog } from "./error-catalog.ts";
import { checkImportBoundaries } from "./import-boundaries.ts";
import { checkJsxLiterals } from "./jsx-literals.ts";
import { readMilestone } from "./milestone.ts";
import { readSpecs } from "./specs.ts";
import { findTestReferences } from "./test-ids.ts";

export const DEFAULT_CHECKLIST = "dist/criteria/release-checklist.md";

export type JobOptions = {
  /** `MILESTONE` from the environment; it overrides the CI configuration. */
  milestone?: string;
  checklist?: string;
};

export type JobResult = {
  output: string[];
  failed: boolean;
  checks: CheckResult[];
};

/** The `criteria` job of 16 "CI jobs". */
export function runCriteriaJob(
  root: string,
  options: JobOptions = {},
): JobResult {
  const output: string[] = [];
  const milestone = readMilestone(root, options.milestone);
  const specs = readSpecs(root);
  const tests = findTestReferences(root);
  const evaluation = evaluate(specs.criteria, tests.references, milestone);

  const checklistPath = resolve(root, options.checklist ?? DEFAULT_CHECKLIST);
  mkdirSync(dirname(checklistPath), { recursive: true });
  writeFileSync(checklistPath, renderChecklist(specs.criteria));

  const criteria: CheckResult = {
    name: "Criteria and test ids",
    failures: [
      ...specs.problems,
      ...tests.problems,
      ...evaluation.missing.map(
        (c) =>
          `${c.file}:${c.line}: ${c.id} ${tags(c)} is at or below M${milestone} and no test names it`,
      ),
      ...evaluation.unknownReferences.map(
        (r) => `${r.file}:${r.line}: ${r.id} names no acceptance criterion`,
      ),
    ],
    notes: [],
  };
  const checks = [
    criteria,
    checkJsxLiterals(root),
    checkConfigKeys(root),
    checkImportBoundaries(root),
    checkErrorCatalog(root, milestone),
  ];

  output.push(`Acceptance criteria at MILESTONE ${milestone}:`, "");
  output.push(...listing(specs.criteria, evaluation, milestone), "");

  const perMilestone = new Map<number, number>();
  for (const c of specs.criteria) {
    perMilestone.set(c.milestone, (perMilestone.get(c.milestone) ?? 0) + 1);
  }
  const count = (cls: string) =>
    specs.criteria.filter((c) => c.class === cls).length;
  output.push(
    `Criteria: ${specs.criteria.length} (${[...perMilestone]
      .sort(([a], [b]) => a - b)
      .map(([m, n]) => `M${m} ${n}`)
      .join(", ")})`,
    `Classes: ${count("automated")} automated, ${count("manual")} manual, ${count("staging")} staging`,
    `Enforced at M${milestone}: ${specs.criteria.filter((c) => c.milestone <= milestone).length}; missing a test: ${evaluation.missing.length}; pending: ${evaluation.pending.length}`,
    `Release checklist: ${relative(root, checklistPath)} (${count("manual")} items)`,
    "",
  );

  for (const check of checks) {
    const status =
      check.failures.length === 0
        ? "ok"
        : `${check.failures.length} failure(s)`;
    output.push(
      `${check.name}: ${status}${check.notes.length > 0 ? ` (${check.notes.join("; ")})` : ""}`,
    );
    output.push(...check.failures.map((failure) => `  ${failure}`));
  }
  return {
    output,
    failed: checks.some((check) => check.failures.length > 0),
    checks,
  };
}

function checklistArgument(args: string[]): string | undefined {
  const index = args.indexOf("--checklist");
  return index === -1 ? undefined : args[index + 1];
}

if (import.meta.main) {
  try {
    const result = runCriteriaJob(process.cwd(), {
      milestone: process.env.MILESTONE,
      checklist: checklistArgument(process.argv.slice(2)),
    });
    console.log(result.output.join("\n"));
    process.exitCode = result.failed ? 1 : 0;
  } catch (error) {
    console.error(`criteria: ${(error as Error).message}`);
    process.exitCode = 1;
  }
}
