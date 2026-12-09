import { expect } from "vitest";
/**
 * Timing for the server rows of 06 "Performance budgets". A budget fails on
 * three consecutive runs over it (16 "Reference machine"): a run over budget
 * is measured again, at most twice, and never against a looser budget.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { cpus, loadavg } from "node:os";
import { dirname, join } from "node:path";
import { resetRates } from "../../../processors/agent-gateway/rate.js";
import * as reads from "../../../subgraphs/ticket-landia/reads.js";
import { SNAPSHOT_DIR, type Dataset } from "./dataset.js";

export const RUNS = 3;

export type Stats = { samples: number; p50: number; p95: number; max: number };

/** The nearest-rank percentile of sorted `ms`. */
export function percentile(sorted: number[], p: number): number {
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)];
}

export function stats(ms: number[]): Stats {
  const sorted = [...ms].sort((a, b) => a - b);
  return {
    samples: sorted.length,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    max: sorted.at(-1)!,
  };
}

/** Milliseconds of `fn`, after `warmup` untimed calls. */
export async function sample(
  fn: () => Promise<unknown>,
  options: { warmup?: number; samples?: number } = {},
): Promise<number[]> {
  for (let i = 0; i < (options.warmup ?? 3); i += 1) await fn();
  const ms: number[] = [];
  for (let i = 0; i < (options.samples ?? 20); i += 1) {
    resetRates();
    const started = performance.now();
    await fn();
    ms.push(performance.now() - started);
  }
  return ms;
}

export type Verdict = {
  row: string;
  scenario: string;
  budgetMs: number;
  stat: "p95" | "max";
  runs: Stats[];
  pass: boolean;
};

/**
 * Measures `run` until one run is within `budgetMs` on `stat`, at most
 * three times, and records every run. Passes unless all three are over.
 */
export async function withinBudget(
  row: string,
  scenario: string,
  budgetMs: number,
  stat: Verdict["stat"],
  run: () => Promise<number[]>,
): Promise<Verdict> {
  const runs: Stats[] = [];
  for (let attempt = 0; attempt < RUNS; attempt += 1) {
    const measured = stats(await run());
    runs.push(measured);
    if (measured[stat] <= budgetMs) break;
  }
  const verdict = {
    row,
    scenario,
    budgetMs,
    stat,
    runs,
    pass: runs.at(-1)![stat] <= budgetMs,
  };
  report(verdict);
  return verdict;
}

/**
 * Holds a verdict to its budget. Until the budgets are tuned for the
 * reference runner, an overrun warns instead of failing (the product owner,
 * 2026-12-08); TICKET_LANDIA_ENFORCE_BUDGETS=1 makes it fail.
 */
export function expectWithinBudget(verdict: Verdict) {
  const value = verdict.runs.at(-1)![verdict.stat];
  if (process.env.TICKET_LANDIA_ENFORCE_BUDGETS === "1")
    expect(value).toBeLessThanOrEqual(verdict.budgetMs);
  else if (value > verdict.budgetMs)
    console.log(
      `::warning::${verdict.scenario}: ${verdict.stat} ${value.toFixed(1)} ms, over its ${verdict.budgetMs} ms budget`,
    );
}

/** Every verdict of every run, one JSON object a line; the `perf` job uploads it. */
export const RESULTS = join(SNAPSHOT_DIR, "../perf-results.jsonl");

function report(verdict: Verdict) {
  const last = verdict.runs.at(-1)!;
  const line = `${verdict.pass ? "PASS" : "FAIL"} ${verdict.row} | ${verdict.scenario}: p50 ${last.p50.toFixed(1)} ms, p95 ${last.p95.toFixed(1)} ms, max ${last.max.toFixed(1)} ms (${verdict.stat} budget ${verdict.budgetMs} ms, ${verdict.runs.length} run${verdict.runs.length > 1 ? "s" : ""}, load ${loadavg()[0].toFixed(1)}/${cpus().length})`;
  console.log(line);
  mkdirSync(dirname(RESULTS), { recursive: true });
  appendFileSync(
    RESULTS,
    `${JSON.stringify({ at: new Date().toISOString(), load: loadavg()[0], cpus: cpus().length, ...verdict })}\n`,
  );
}

const ALL = () => Promise.resolve({ kind: "all" as const });

/** A `TicketQuery` in the dataset's workspace, with the view defaults of 06. */
export function ticketQuery(
  dataset: Dataset,
  extra: Partial<reads.TicketQueryInput> = {},
): reads.TicketQueryInput {
  return {
    workspaceId: dataset.workspaceId,
    ordering: { field: "MANUAL", direction: "ASC" },
    group: "NONE",
    subGroup: "NONE",
    today: "2026-12-08",
    timeZone: "UTC",
    ...extra,
  };
}

/**
 * What a resolver of the index subgraph does for one request: resolve the
 * caller's scope (`subgraph.scope`), then the read. The viewer reads every
 * drive, as the local user does on a desktop.
 */
export function resolver(dataset: Dataset) {
  const scope = () =>
    reads.scopeOf(dataset.store, dataset.workspaceId, dataset.viewer, ALL);
  return {
    listTickets: async (
      query: reads.TicketQueryInput,
      args: Parameters<typeof reads.listTickets>[3],
    ) => reads.listTickets(dataset.store, await scope(), query, args),
    ticketGroups: async (
      query: reads.TicketQueryInput,
      firstPerGroup: number,
    ) => reads.ticketGroups(dataset.store, await scope(), query, firstPerGroup),
    searchTickets: async (
      text: string,
      mode: "full-text" | "degraded",
      projectId?: string,
    ) =>
      reads.searchTickets(
        dataset.store,
        await scope(),
        { text, projectId, includeArchived: false, first: 20 },
        mode,
      ),
  };
}
