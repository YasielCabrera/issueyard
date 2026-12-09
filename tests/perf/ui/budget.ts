// 06 "Performance budgets": a budget fails on three consecutive runs over
// it, so one noisy run doesn't block (16 "Reference machine"). A scenario
// runs until one run is within its budget, at most three times, and fails
// only when all three were over. Every run's number is printed and written
// to .ph/perf-ui/results.jsonl. TICKET_LANDIA_PERF_ALL_RUNS=1 takes all
// three runs even after a pass, for a report of the spread.
import { appendFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { expect } from "@playwright/test";
import { projectRoot } from "../../desktop/stack.js";

const RUNS = 3;
const results = path.join(projectRoot, ".ph", "perf-ui", "results.jsonl");

export type Run = {
  /** The number compared with the budget. */
  value: number;
  /** Anything else the run measured, for the report. */
  detail?: Record<string, unknown>;
};

export async function withinBudget(
  scenario: string,
  budget: { max: number; unit: string },
  run: (attempt: number) => Promise<Run>,
): Promise<void> {
  const runs: Run[] = [];
  for (let attempt = 1; attempt <= RUNS; attempt++) {
    const result = await run(attempt);
    runs.push(result);
    console.log(
      `${scenario}, run ${attempt}: ${result.value} ${budget.unit} (budget ${budget.max})${result.detail ? ` ${JSON.stringify(result.detail)}` : ""}`,
    );
    if (result.value <= budget.max && !process.env.TICKET_LANDIA_PERF_ALL_RUNS)
      break;
  }
  mkdirSync(path.dirname(results), { recursive: true });
  appendFileSync(
    results,
    `${JSON.stringify({ at: new Date().toISOString(), scenario, budget, runs })}\n`,
  );
  const within = runs.some((r) => r.value <= budget.max);
  const summary = `${scenario}: ${runs.map((r) => r.value).join(", ")} ${budget.unit}, budget ${budget.max}`;
  // Until the budgets are tuned for the reference runner, an overrun warns
  // instead of failing (the product owner, 2026-12-08);
  // TICKET_LANDIA_ENFORCE_BUDGETS=1 makes it fail.
  if (process.env.TICKET_LANDIA_ENFORCE_BUDGETS === "1")
    expect(within, summary).toBe(true);
  else if (!within) console.log(`::warning::${summary}`);
}
