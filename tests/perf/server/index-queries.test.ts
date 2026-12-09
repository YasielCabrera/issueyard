// AC 06-26
// 06 "Performance budgets": `listIssues` and `issueGroups` p95 ≤ 100 ms on
// 10,000 issues, for the requests the views send (06 "What each layout
// requests") in workspace and project scope.
import { afterAll, beforeAll, describe, it } from "vitest";
import { openDataset, type Dataset } from "./dataset.js";
import {
  resolver,
  sample,
  issueQuery,
  withinBudget,
  expectWithinBudget,
} from "./measure.js";

const BUDGET_MS = 100;
const ROW = "listIssues and issueGroups, 10,000 issues";

let dataset: Dataset;
let api: ReturnType<typeof resolver>;

beforeAll(async () => {
  dataset = await openDataset("large");
  api = resolver(dataset);
}, 600_000);

afterAll(() => dataset.destroy());

const me = (field: string) => [
  {
    version: 1,
    match: "all",
    conditions: [{ id: "c", field, op: "is", values: ["me"] }],
  },
];

describe("listIssues on 10,000 issues", () => {
  const scenarios: [string, () => Promise<unknown>][] = [
    [
      "All issues, first page of 50 by update",
      () =>
        api.listIssues(
          issueQuery(dataset, {
            ordering: { field: "UPDATED", direction: "DESC" },
          }),
          { first: 50 },
        ),
    ],
    [
      "My issues (assignee is me), first page of 50",
      () =>
        api.listIssues(
          issueQuery(dataset, {
            filters: me("assignee"),
            ordering: { field: "UPDATED", direction: "DESC" },
          }),
          { first: 50 },
        ),
    ],
    [
      "Project of 1,250, first page of 50",
      () =>
        api.listIssues(issueQuery(dataset, { projectId: "p1" }), {
          first: 50,
        }),
    ],
    [
      "Workspace Done column, second page of 50",
      async () => {
        const query = issueQuery(dataset, { group: "STATUS" });
        const groupKey = "status:COMPLETED:done";
        const first = await api.listIssues(query, { groupKey, first: 50 });
        return api.listIssues(query, {
          groupKey,
          first: 50,
          after: first.endCursor,
        });
      },
    ],
  ];

  it.each(scenarios)("%s: p95 within 100 ms", async (scenario, call) => {
    const verdict = await withinBudget(
      ROW,
      `listIssues: ${scenario}`,
      BUDGET_MS,
      "p95",
      () => sample(call),
    );
    expectWithinBudget(verdict);
  });
});

describe("issueGroups on 10,000 issues", () => {
  const scenarios: [string, () => Promise<unknown>][] = [
    [
      "workspace board by status, 50 per column",
      () => api.issueGroups(issueQuery(dataset, { group: "STATUS" }), 50),
    ],
    [
      "project board by status, 50 per column",
      () =>
        api.issueGroups(
          issueQuery(dataset, { projectId: "p1", group: "STATUS" }),
          50,
        ),
    ],
    [
      "workspace by assignee, 50 per column",
      () => api.issueGroups(issueQuery(dataset, { group: "ASSIGNEE" }), 50),
    ],
    [
      "workspace table sections by status, counts only",
      () => api.issueGroups(issueQuery(dataset, { group: "STATUS" }), 0),
    ],
    [
      "workspace swimlanes priority × status, 20 per cell",
      () =>
        api.issueGroups(
          issueQuery(dataset, { group: "PRIORITY", subGroup: "STATUS" }),
          20,
        ),
    ],
  ];

  it.each(scenarios)("%s: p95 within 100 ms", async (scenario, call) => {
    const verdict = await withinBudget(
      ROW,
      `issueGroups: ${scenario}`,
      BUDGET_MS,
      "p95",
      () => sample(call),
    );
    expectWithinBudget(verdict);
  });
});
