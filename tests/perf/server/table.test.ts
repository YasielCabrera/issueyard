// AC 06-26
// 06 "Performance budgets", table of 10,000 rows: each 200-row page ≤ 100 ms
// server time. The table pages `listTickets(first: 200)` across its groups
// (06 "What each layout requests"); every page of the whole table counts.
import { afterAll, beforeAll, expect, it } from "vitest";
import type { TicketQueryInput } from "../../../subgraphs/ticket-landia/reads.js";
import { openDataset, type Dataset } from "./dataset.js";
import { resolver, ticketQuery, withinBudget } from "./measure.js";

const BUDGET_MS = 100;
const PAGE = 200;

let dataset: Dataset;
let api: ReturnType<typeof resolver>;

beforeAll(async () => {
  dataset = await openDataset("large");
  api = resolver(dataset);
}, 600_000);

afterAll(() => dataset.destroy());

/** Milliseconds of each page of the whole table, first to last. */
async function walk(query: TicketQueryInput): Promise<number[]> {
  const ms: number[] = [];
  let after: string | null = null;
  let rows = 0;
  for (;;) {
    const started = performance.now();
    const page = await api.listTickets(query, { first: PAGE, after });
    ms.push(performance.now() - started);
    rows += page.rows.length;
    if (!page.hasMore) break;
    after = page.endCursor;
  }
  expect(rows).toBe(dataset.tickets);
  return ms;
}

it.each([
  [
    "grouped by status, manual order (the table's default)",
    { group: "STATUS" },
  ],
  [
    "ungrouped, by update",
    { ordering: { field: "UPDATED", direction: "DESC" } },
  ],
] as const)(
  "every 200-row page of the 10,000-row table, %s, within 100 ms",
  async (scenario, extra) => {
    const query = ticketQuery(dataset, extra);
    await api.listTickets(query, { first: PAGE });
    const verdict = await withinBudget(
      "Table of 10,000 rows",
      `listTickets(first: 200), all 50 pages, ${scenario}`,
      BUDGET_MS,
      "max",
      () => walk(query),
    );
    expect(verdict.runs.at(-1)!.max).toBeLessThanOrEqual(BUDGET_MS);
  },
);
