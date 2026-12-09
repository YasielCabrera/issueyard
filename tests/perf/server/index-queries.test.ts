// AC 06-26
// 06 "Performance budgets": `listTickets` and `ticketGroups` p95 ≤ 100 ms on
// 10,000 tickets, for the requests the views send (06 "What each layout
// requests") in workspace and project scope.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openDataset, type Dataset } from "./dataset.js";
import { resolver, sample, ticketQuery, withinBudget } from "./measure.js";

const BUDGET_MS = 100;
const ROW = "listTickets and ticketGroups, 10,000 tickets";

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

describe("listTickets on 10,000 tickets", () => {
  const scenarios: [string, () => Promise<unknown>][] = [
    [
      "All tickets, first page of 50 by update",
      () =>
        api.listTickets(
          ticketQuery(dataset, {
            ordering: { field: "UPDATED", direction: "DESC" },
          }),
          { first: 50 },
        ),
    ],
    [
      "My tickets (assignee is me), first page of 50",
      () =>
        api.listTickets(
          ticketQuery(dataset, {
            filters: me("assignee"),
            ordering: { field: "UPDATED", direction: "DESC" },
          }),
          { first: 50 },
        ),
    ],
    [
      "Project of 1,250, first page of 50",
      () =>
        api.listTickets(ticketQuery(dataset, { projectId: "p1" }), {
          first: 50,
        }),
    ],
    [
      "Workspace Done column, second page of 50",
      async () => {
        const query = ticketQuery(dataset, { group: "STATUS" });
        const groupKey = "status:COMPLETED:done";
        const first = await api.listTickets(query, { groupKey, first: 50 });
        return api.listTickets(query, {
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
      `listTickets: ${scenario}`,
      BUDGET_MS,
      "p95",
      () => sample(call),
    );
    expect(verdict.runs.at(-1)!.p95).toBeLessThanOrEqual(BUDGET_MS);
  });
});

describe("ticketGroups on 10,000 tickets", () => {
  const scenarios: [string, () => Promise<unknown>][] = [
    [
      "workspace board by status, 50 per column",
      () => api.ticketGroups(ticketQuery(dataset, { group: "STATUS" }), 50),
    ],
    [
      "project board by status, 50 per column",
      () =>
        api.ticketGroups(
          ticketQuery(dataset, { projectId: "p1", group: "STATUS" }),
          50,
        ),
    ],
    [
      "workspace by assignee, 50 per column",
      () => api.ticketGroups(ticketQuery(dataset, { group: "ASSIGNEE" }), 50),
    ],
    [
      "workspace table sections by status, counts only",
      () => api.ticketGroups(ticketQuery(dataset, { group: "STATUS" }), 0),
    ],
    [
      "workspace swimlanes priority × status, 20 per cell",
      () =>
        api.ticketGroups(
          ticketQuery(dataset, { group: "PRIORITY", subGroup: "STATUS" }),
          20,
        ),
    ],
  ];

  it.each(scenarios)("%s: p95 within 100 ms", async (scenario, call) => {
    const verdict = await withinBudget(
      ROW,
      `ticketGroups: ${scenario}`,
      BUDGET_MS,
      "p95",
      () => sample(call),
    );
    expect(verdict.runs.at(-1)!.p95).toBeLessThanOrEqual(BUDGET_MS);
  });
});
