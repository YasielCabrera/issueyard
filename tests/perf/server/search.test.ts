// AC 06-26
// 06 "Performance budgets", search: `searchTickets` p95 ≤ 50 ms for full-text
// search, and p95 ≤ 300 ms in the degraded mode of 06 "Degraded search",
// both on 10,000 tickets.
import { afterAll, beforeAll, expect, it } from "vitest";
import { fullTextAvailable } from "../../../processors/ticket-index/full-text.js";
import { openDataset, type Dataset } from "./dataset.js";
import { resolver, sample, withinBudget } from "./measure.js";

let dataset: Dataset;
let api: ReturnType<typeof resolver>;

beforeAll(async () => {
  dataset = await openDataset("large");
  api = resolver(dataset);
}, 600_000);

afterAll(() => dataset.destroy());

/**
 * What people type: a common word, a rare one, a prefix, two words, a
 * phrase, an exclusion and a ticket key, in workspace and project scope.
 */
const QUERIES: [string, string | undefined][] = [
  ["deploy", undefined],
  ["palette", undefined],
  ["bil", undefined],
  ["login cache", undefined],
  ['"server timeout"', undefined],
  ["sync -board", undefined],
  ["SC-120", undefined],
  ["webhook", "p2"],
];

async function everyQuery(mode: "full-text" | "degraded") {
  const ms: number[] = [];
  for (const [text, projectId] of QUERIES)
    ms.push(
      ...(await sample(() => api.searchTickets(text, mode, projectId), {
        warmup: 1,
        samples: 5,
      })),
    );
  return ms;
}

it("the read model has full-text search (Q16: tsvector on PGlite)", async () => {
  expect(fullTextAvailable()).toBe(true);
  const hits = await api.searchTickets("deploy", "full-text");
  expect(hits.length).toBe(20);
  expect(hits[0].titleMarked).toContain("\uE000");
});

it("full-text searchTickets: p95 within 50 ms", async () => {
  const verdict = await withinBudget(
    "Search and palette",
    "searchTickets, full text, 8 queries × 5",
    50,
    "p95",
    () => everyQuery("full-text"),
  );
  expect(verdict.runs.at(-1)!.p95).toBeLessThanOrEqual(50);
});

it("degraded searchTickets: p95 within 300 ms", async () => {
  const verdict = await withinBudget(
    "Degraded search",
    "searchTickets, ILIKE, 8 queries × 5",
    300,
    "p95",
    () => everyQuery("degraded"),
  );
  expect(verdict.runs.at(-1)!.p95).toBeLessThanOrEqual(300);
});
