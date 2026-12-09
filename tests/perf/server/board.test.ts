// AC 06-26
// 06 "Performance budgets", board of 2,000 issues: `issueGroups` with first
// pages ≤ 150 ms server time. The board asks for every column with its count
// and first 50 cards in one request (06 "What each layout requests").
import { afterAll, beforeAll, expect, it } from "vitest";
import { openDataset, type Dataset } from "./dataset.js";
import {
  resolver,
  sample,
  issueQuery,
  withinBudget,
  expectWithinBudget,
} from "./measure.js";

const BUDGET_MS = 150;

let dataset: Dataset;
let api: ReturnType<typeof resolver>;

beforeAll(async () => {
  dataset = await openDataset("board");
  api = resolver(dataset);
}, 600_000);

afterAll(() => dataset.destroy());

it("the 2,000-issue board's issueGroups with first pages: p95 within 150 ms", async () => {
  const query = issueQuery(dataset, { projectId: "p1", group: "STATUS" });
  const groups = await api.issueGroups(query, 50);
  expect(groups.map((g) => g.count)).toEqual([150, 120, 100, 80, 1500, 50]);
  const verdict = await withinBudget(
    "Board of 2,000 issues",
    "issueGroups(firstPerGroup: 50), project board by status",
    BUDGET_MS,
    "p95",
    () => sample(() => api.issueGroups(query, 50)),
  );
  expectWithinBudget(verdict);
});
