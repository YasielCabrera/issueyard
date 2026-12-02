import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CI_CONFIG, CONVENTIONS_SPEC, makeRepo, testId } from "./fixture.ts";
import { DEFAULT_CHECKLIST, runCriteriaJob } from "./main.ts";
import { readMilestone } from "./milestone.ts";
import { parseSpec } from "./specs.ts";
import { testReferencesIn } from "./test-ids.ts";

const TICKETS_SPEC = `# Tickets

## 2. Creating a ticket

1. [M1] A numbered step outside the criteria section, which is not a criterion.

## Acceptance criteria

The tag example below is in a code block and is not a criterion:

\`\`\`text
1. [M1] …
\`\`\`

1. [M0] A ticket is created
   with a title that wraps.
2. [M1] A ticket is edited.
3. [M0][manual] A person reads the ticket.
4. [M0][staging] The ticket reaches GitHub.
5. [M2][manual] A person prints the ticket.

## Later

1. [M9] Not a criterion either.
`;

let cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups) cleanup();
  cleanups = [];
});

function repo(files: Record<string, string>): string {
  const made = makeRepo({
    ".github/workflows/ci.yml": CI_CONFIG(0),
    "docs/specs/05-tickets.md": TICKETS_SPEC,
    "docs/specs/17-conventions.md": CONVENTIONS_SPEC,
    ...files,
  });
  cleanups.push(made.cleanup);
  return made.root;
}

const testOf = (...ids: string[]) =>
  `${ids.map((id) => `${testId(id)}\nit("works", () => {});`).join("\n")}\n`;

const failures = (root: string, milestone?: string) =>
  runCriteriaJob(root, { milestone }).checks.find(
    (c) => c.name === "Criteria and test ids",
  )?.failures ?? [];

describe("parseSpec", () => {
  it("reads only the numbered items under the Acceptance criteria heading", () => {
    const { criteria, problems } = parseSpec("05-tickets.md", TICKETS_SPEC);
    expect(problems).toEqual([]);
    expect(criteria.map((c) => [c.id, c.milestone, c.class])).toEqual([
      ["AC 05-1", 0, "automated"],
      ["AC 05-2", 1, "automated"],
      ["AC 05-3", 0, "manual"],
      ["AC 05-4", 0, "staging"],
      ["AC 05-5", 2, "manual"],
    ]);
    expect(criteria[0].text).toBe(
      "A ticket is created with a title that wraps.",
    );
  });

  it("reads a numbered Acceptance criteria heading", () => {
    const { criteria } = parseSpec(
      "12-design.md",
      "## 8. Acceptance criteria\n\n1. [M2] Parity.\n",
    );
    expect(criteria.map((c) => c.id)).toEqual(["AC 12-1"]);
  });

  it("refuses a number used twice", () => {
    const { problems } = parseSpec(
      "05-t.md",
      "## Acceptance criteria\n\n1. [M1] A.\n1. [M1] B.\n",
    );
    expect(problems).toEqual([
      expect.stringContaining("AC 05-1 is numbered twice"),
    ]);
  });
});

describe("the criteria job", () => {
  // AC 16-2
  it("lists every criterion with its tags and test ids, and passes when every enforced one has a test", () => {
    const root = repo({ "tests/sync/ticket.test.ts": testOf("05-1") });
    const result = runCriteriaJob(root);
    expect(result.failed).toBe(false);
    const listing = result.output.filter((line) => line.startsWith("AC "));
    expect(listing).toHaveLength(5);
    expect(listing[0]).toMatch(
      /^AC 05-1 +\[M0\] +tested +tests\/sync\/ticket\.test\.ts:1$/,
    );
    expect(listing[1]).toMatch(/^AC 05-2 +\[M1\] +pending +-$/);
    expect(listing[2]).toMatch(/^AC 05-3 +\[M0\]\[manual\] +checklist/);
    expect(listing[3]).toMatch(/^AC 05-4 +\[M0\]\[staging\] +nightly/);
  });

  // AC 16-2
  it("fails on an automated criterion at or below MILESTONE that no test names", () => {
    const root = repo({ "tests/other.test.ts": testOf() });
    expect(failures(root)).toEqual([
      expect.stringContaining(
        "AC 05-1 [M0] is at or below M0 and no test names it",
      ),
    ]);
  });

  // AC 16-2
  it("doesn't fail on a criterion above MILESTONE, and enforces it once MILESTONE reaches it", () => {
    const root = repo({ "ui/ticket.test.tsx": testOf("05-1") });
    expect(failures(root, "0")).toEqual([]);
    expect(failures(root, "1")).toEqual([
      expect.stringContaining(
        "AC 05-2 [M1] is at or below M1 and no test names it",
      ),
    ]);
  });

  // AC 17-8
  it("fails on a numbered acceptance criterion without a milestone tag", () => {
    const spec = `${TICKETS_SPEC.replace("## Later", "6. A criterion with no tag.\n7. [manual] A class without a milestone.\n\n## Later")}`;
    const root = repo({
      "docs/specs/05-tickets.md": spec,
      "tests/ticket.test.ts": testOf("05-1"),
    });
    const found = failures(root);
    expect(found).toHaveLength(2);
    expect(found[0]).toContain("AC 05-6 doesn't start with a milestone tag");
    expect(found[1]).toContain("AC 05-7 doesn't start with a milestone tag");
  });

  it("fails on a test id that names no criterion", () => {
    const root = repo({
      "tests/ticket.test.ts": testOf("05-1", "05-99", "42-1"),
    });
    expect(failures(root)).toEqual([
      "tests/ticket.test.ts:3: AC 05-99 names no acceptance criterion",
      "tests/ticket.test.ts:5: AC 42-1 names no acceptance criterion",
    ]);
  });

  it("looks for test ids in test files outside node_modules, dist and .ph", () => {
    const root = repo({
      "processors/allocator/tests/allocator.spec.ts": testOf("05-1"),
      "node_modules/pkg/a.test.ts": testOf("99-1"),
      "dist/a.test.ts": testOf("99-1"),
      ".ph/a.test.ts": testOf("99-1"),
      "processors/allocator/notes.ts": testOf("99-1"),
    });
    expect(failures(root)).toEqual([]);
  });

  // AC 16-3
  it("writes a release checklist with every [manual] criterion and no other", () => {
    const root = repo({ "tests/ticket.test.ts": testOf("05-1") });
    runCriteriaJob(root);
    expect(readFileSync(join(root, DEFAULT_CHECKLIST), "utf8"))
      .toBe(`# Release checklist

Written by \`pnpm criteria\` from the \`[manual]\` acceptance criteria in \`docs/specs/\`. Tick each item when a person has checked it.

- [ ] AC 05-3 (M0, 05-tickets.md, criterion 3): A person reads the ticket.
- [ ] AC 05-5 (M2, 05-tickets.md, criterion 5): A person prints the ticket.
`);
  });
});

describe("test ids", () => {
  it("reads ids from line comments only", () => {
    const source = [
      testId("05-1"),
      `const text = "${["AC", "05-2"].join(" ")}";`,
      `/* ${["AC", "05-3"].join(" ")} */`,
      `${testId("05-4")}, AC 05-5`,
    ].join("\n");
    expect(
      testReferencesIn("a.test.ts", source).references.map((r) => [
        r.id,
        r.line,
      ]),
    ).toEqual([
      ["AC 05-1", 1],
      ["AC 05-4", 4],
      ["AC 05-5", 4],
    ]);
  });

  it("refuses an id that isn't written as AC <two-digit spec>-<number>", () => {
    const { problems } = testReferencesIn(
      "a.test.ts",
      `${["//", "AC", "5-12"].join(" ")}\n`,
    );
    expect(problems).toEqual([expect.stringContaining("is not a test id")]);
  });
});

describe("readMilestone", () => {
  it("reads MILESTONE from the CI configuration, and the environment overrides it", () => {
    const root = repo({ ".github/workflows/ci.yml": CI_CONFIG(3) });
    expect(readMilestone(root, undefined)).toBe(3);
    expect(readMilestone(root, "5")).toBe(5);
  });

  it("accepts 10, the tuning pass, and refuses a value outside 0 to 10", () => {
    expect(
      readMilestone(
        repo({ ".github/workflows/ci.yml": CI_CONFIG(10) }),
        undefined,
      ),
    ).toBe(10);
    const root = repo({
      ".github/workflows/ci.yml": "env:\n  MILESTONE: 11\n",
    });
    expect(() => readMilestone(root, undefined)).toThrow("from 0 to 10");
    expect(() => readMilestone(root, "x")).toThrow("from 0 to 10");
  });
});

describe("the tuning pass", () => {
  it("parses [M10] and keeps a budget criterion pending until MILESTONE is 10", () => {
    const spec = `# Budgets\n\n## Acceptance criteria\n\n1. [M10] The list opens in 300 ms.\n2. [M1] The list opens.\n`;
    const { criteria, problems } = parseSpec("06-views.md", spec);
    expect(problems).toEqual([]);
    expect(criteria.map((c) => [c.id, c.milestone])).toEqual([
      ["AC 06-1", 10],
      ["AC 06-2", 1],
    ]);
    const root = repo({ "docs/specs/06-views.md": spec });
    const at = (m: string) =>
      failures(root, m).filter((f) => f.includes("AC 06-"));
    expect(at("9")).toEqual([expect.stringContaining("AC 06-2 [M1]")]);
    expect(at("10")).toEqual([
      expect.stringContaining("AC 06-1 [M10]"),
      expect.stringContaining("AC 06-2 [M1]"),
    ]);
  });
});
