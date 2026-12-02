import type { Criterion } from "./specs.ts";
import type { TestReference } from "./test-ids.ts";

export type Evaluation = {
  testsById: Map<string, TestReference[]>;
  missing: Criterion[];
  pending: Criterion[];
  unknownReferences: TestReference[];
};

export function evaluate(
  criteria: Criterion[],
  references: TestReference[],
  milestone: number,
): Evaluation {
  const testsById = new Map<string, TestReference[]>(
    criteria.map((c) => [c.id, []]),
  );
  const unknownReferences: TestReference[] = [];
  for (const reference of references) {
    const tests = testsById.get(reference.id);
    if (tests) {
      tests.push(reference);
    } else {
      unknownReferences.push(reference);
    }
  }
  return {
    testsById,
    missing: criteria.filter(
      (c) =>
        c.class === "automated" &&
        c.milestone <= milestone &&
        testsById.get(c.id)?.length === 0,
    ),
    pending: criteria.filter((c) => c.milestone > milestone),
    unknownReferences,
  };
}

export function tags(criterion: Criterion): string {
  return criterion.class === "automated"
    ? `[M${criterion.milestone}]`
    : `[M${criterion.milestone}][${criterion.class}]`;
}

/** One line per criterion: id, tags, state and the tests that name it. */
export function listing(
  criteria: Criterion[],
  evaluation: Evaluation,
  milestone: number,
): string[] {
  return criteria.map((criterion) => {
    const tests = evaluation.testsById.get(criterion.id) ?? [];
    const state =
      criterion.milestone > milestone
        ? "pending"
        : criterion.class === "manual"
          ? "checklist"
          : criterion.class === "staging"
            ? "nightly"
            : tests.length > 0
              ? "tested"
              : "MISSING";
    const where = tests.map((t) => `${t.file}:${t.line}`).join(", ");
    return `${criterion.id.padEnd(9)} ${tags(criterion).padEnd(15)} ${state.padEnd(9)} ${where || "-"}`;
  });
}

/**
 * The release checklist: every `[manual]` criterion and no other, ordered by
 * milestone, spec and number.
 */
export function renderChecklist(criteria: Criterion[]): string {
  const manual = criteria
    .filter((c) => c.class === "manual")
    .sort(
      (a, b) =>
        a.milestone - b.milestone ||
        a.spec.localeCompare(b.spec) ||
        a.number - b.number,
    );
  const lines = [
    "# Release checklist",
    "",
    "Written by `pnpm criteria` from the `[manual]` acceptance criteria in `docs/specs/`. Tick each item when a person has checked it.",
    "",
  ];
  for (const criterion of manual) {
    lines.push(
      `- [ ] ${criterion.id} (M${criterion.milestone}, ${criterion.file}, criterion ${criterion.number}): ${criterion.text}`,
    );
  }
  if (manual.length === 0) {
    lines.push("No `[manual]` criteria.");
  }
  return `${lines.join("\n")}\n`;
}
