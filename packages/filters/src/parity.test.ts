// One table of cases through both evaluators of a filter set: the SQL the
// index runs (`compileFilterSet`) and the client matcher (`matchFilterSet`).
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { matchFilterSet, type MatchRow } from "./match.js";
import type { FilterCondition, FilterSet } from "./schema.js";
import { compileFilterSet, type FilterContext, type FilterDB } from "./sql.js";

const ALICE = "0x00000000000000000000000000000000000000a1";
const BOB = "0x00000000000000000000000000000000000000b0";

const WORKSPACE: FilterContext = {
  scope: "workspace",
  viewer: ALICE,
  viewerGithubLogins: ["alice-gh"],
  today: "2026-12-02",
  timeZone: "UTC",
  cycleToday: "2026-12-02",
  features: {
    cycles: true,
    initiatives: true,
    estimates: true,
    subTickets: true,
  },
};
const PROJECT: FilterContext = { ...WORKSPACE, scope: "project" };

const STATUSES = [
  { project_id: "p1", id: "s-todo", name: "Todo", category: "UNSTARTED" },
  { project_id: "p1", id: "s-review", name: "In Review", category: "STARTED" },
  { project_id: "p1", id: "s-done", name: "Done", category: "COMPLETED" },
  { project_id: "p2", id: "s2-review", name: "in review", category: "STARTED" },
  { project_id: "p2", id: "s2-cancel", name: "Canceled", category: "CANCELED" },
];
const LABELS = [
  { project_id: "p1", id: "l-bug", name: "Bug" },
  { project_id: "p2", id: "l2-bug", name: "BUG" },
  { project_id: "p2", id: "l2-ui", name: "UI" },
];

const base: Omit<
  MatchRow,
  "id" | "projectId" | "statusId" | "statusCategory" | "title"
> = {
  priority: "NONE",
  assignees: [],
  agentId: null,
  createdBy: ALICE,
  createdByKind: "USER",
  labels: [],
  cycleId: null,
  initiativeId: null,
  parentId: null,
  source: "NATIVE",
  githubRepo: null,
  githubState: null,
  hasConflict: false,
  links: [],
  planCount: 0,
  blocked: false,
  estimate: null,
  startDate: null,
  dueDate: null,
  createdAt: "2026-11-30T10:00:00.000Z",
  updatedAt: "2026-11-30T10:00:00.000Z",
  completedDay: null,
};

const label = (id: string) => {
  const found = LABELS.find((l) => l.id === id)!;
  return { id, name: found.name };
};

const ROWS: MatchRow[] = [
  {
    ...base,
    id: "t1",
    projectId: "p1",
    statusId: "s-todo",
    statusCategory: "UNSTARTED",
    priority: "HIGH",
    assignees: [{ address: ALICE, githubLogin: null }],
    cycleId: "c2",
    initiativeId: "i1",
    initiativeStatus: "ACTIVE",
    labels: [label("l-bug")],
    estimate: 3,
    dueDate: "2026-12-05",
    updatedAt: "2026-12-01T23:30:00.000Z",
    title: "Fix login crash",
  },
  {
    ...base,
    id: "t2",
    projectId: "p1",
    statusId: "s-review",
    statusCategory: "STARTED",
    priority: "URGENT",
    agentId: "agent-1",
    createdBy: BOB,
    cycleId: "c1",
    parentId: "t1",
    source: "GITHUB",
    githubRepo: "acme/web",
    githubState: "OPEN",
    hasConflict: true,
    links: [{ kind: "PULL_REQUEST", state: "open" }],
    blocked: true,
    dueDate: "2026-12-20",
    title: "Add dark mode",
  },
  {
    ...base,
    id: "t3",
    projectId: "p2",
    statusId: "s2-review",
    statusCategory: "STARTED",
    assignees: [{ address: null, githubLogin: "alice-gh" }],
    cycleId: "c1",
    createdBy: null,
    createdByKind: "GITHUB",
    labels: [label("l2-bug"), label("l2-ui")],
    links: [{ kind: "BRANCH", state: null }],
    estimate: 5,
    title: "Catalog search",
  },
  {
    ...base,
    id: "t4",
    projectId: "p1",
    statusId: "s-done",
    statusCategory: "COMPLETED",
    priority: "LOW",
    assignees: [{ address: BOB, githubLogin: null }],
    createdBy: "0x00000000000000000000000000000000000000ce",
    createdByKind: "AGENT",
    initiativeId: "i2",
    initiativeStatus: "PLANNED",
    dueDate: "2026-11-01",
    completedDay: "2026-12-01",
    planCount: 1,
    title: "Old LOGIN bug",
  },
  {
    ...base,
    id: "t5",
    projectId: "p2",
    statusId: "s2-cancel",
    statusCategory: "CANCELED",
    priority: "MEDIUM",
    estimate: 0,
    cycleId: "deleted",
    initiativeId: "deleted",
    title: "Won't do",
  },
];

const CYCLES = [
  {
    project: "p1",
    id: "c1",
    start: "2026-12-01",
    end: "2026-12-14",
    done: false,
  },
  {
    project: "p1",
    id: "c2",
    start: "2026-12-15",
    end: "2026-12-28",
    done: false,
  },
  {
    project: "p2",
    id: "c1",
    start: "2026-12-01",
    end: "2026-12-14",
    done: true,
  },
];

/** What Connect works out from the project document and its own UTC date. */
const cycleStateOf = (row: MatchRow, today: string) => {
  const cycle = CYCLES.find(
    (entry) => entry.project === row.projectId && entry.id === row.cycleId,
  );
  if (!cycle || cycle.done || today > cycle.end) return null;
  return today < cycle.start ? "UPCOMING" : "ACTIVE";
};

const statusName = (row: MatchRow) =>
  STATUSES.find((s) => s.project_id === row.projectId && s.id === row.statusId)!
    .name;

let id = 0;
const c = <F extends FilterCondition["field"]>(
  field: F,
  op: Extract<FilterCondition, { field: F }>["op"],
  values: Extract<FilterCondition, { field: F }>["values"],
) => ({ id: `c${(id += 1)}`, field, op, values }) as FilterCondition;
const all = (...conditions: FilterCondition[]): FilterSet => ({
  version: 1,
  match: "all",
  conditions,
});
const any = (...conditions: FilterCondition[]): FilterSet => ({
  ...all(...conditions),
  match: "any",
});

type Case = {
  name: string;
  set: FilterSet;
  context?: FilterContext;
  expected?: string[];
};

const CASES: Case[] = [
  {
    name: "the example set of 06 Filter schema",
    set: all(
      c("statusCategory", "is_not", ["COMPLETED", "CANCELED"]),
      c("assignee", "is", ["me", null]),
      c("dueDate", "before", ["today+7"]),
    ),
    expected: ["t1"],
  },
  {
    name: "is_not keeps a ticket with no value",
    set: all(c("agent", "is_not", ["agent-1"])),
    expected: ["t1", "t3", "t4", "t5"],
  },
  {
    name: "assignee is not Bob",
    set: all(c("assignee", "is_not", [BOB])),
    expected: ["t1", "t2", "t3", "t5"],
  },
  {
    name: "me matches the mapped GitHub login",
    set: all(c("assignee", "is", ["me"])),
    expected: ["t1", "t3"],
  },
  {
    name: "labels by name in workspace scope",
    set: all(c("labels", "is", ["name:bug"])),
    expected: ["t1", "t3"],
  },
  {
    name: "no labels",
    set: all(c("labels", "is", [null])),
    expected: ["t2", "t4", "t5"],
  },
  {
    name: "status by merge key",
    set: all(c("status", "is", ["STARTED:in review"])),
    expected: ["t2", "t3"],
  },
  {
    name: "status by id in project scope",
    set: all(c("status", "is", ["s-todo"])),
    context: PROJECT,
    expected: ["t1"],
  },
  {
    name: "creator me",
    set: all(c("creator", "is", ["me"])),
    expected: ["t1", "t5"],
  },
  {
    name: "creator is not github",
    set: all(c("creator", "is_not", ["github"])),
    expected: ["t1", "t2", "t4", "t5"],
  },
  {
    name: "creator agent",
    set: all(c("creator", "is", ["agent"])),
    expected: ["t4"],
  },
  {
    name: "estimate at least 3",
    set: all(c("estimate", "gte", [3])),
    expected: ["t1", "t3"],
  },
  {
    name: "estimate is not 3",
    set: all(c("estimate", "is_not", [3])),
    expected: ["t2", "t3", "t4", "t5"],
  },
  {
    name: "estimate set",
    set: all(c("estimate", "is_set", [])),
    expected: ["t1", "t3", "t5"],
  },
  {
    name: "estimate ignored with estimates off",
    set: all(c("estimate", "gte", [3])),
    context: {
      ...WORKSPACE,
      features: { ...WORKSPACE.features, estimates: false },
    },
  },
  {
    name: "no due date",
    set: all(c("dueDate", "is_not_set", [])),
    expected: ["t3", "t5"],
  },
  {
    name: "due on a day",
    set: all(c("dueDate", "on", ["2026-12-20"])),
    expected: ["t2"],
  },
  {
    name: "due after today",
    set: all(c("dueDate", "after", ["today"])),
    expected: ["t1", "t2"],
  },
  {
    name: "title contains, any case",
    set: all(c("title", "contains", ["login"])),
    expected: ["t1", "t4"],
  },
  {
    name: "title doesn't contain",
    set: all(c("title", "not_contains", ["login"])),
    expected: ["t2", "t3", "t5"],
  },
  {
    name: "any of two conditions",
    set: any(c("priority", "is", ["URGENT"]), c("link", "is", ["BRANCH"])),
    expected: ["t2", "t3"],
  },
  {
    name: "any with one effective condition acts as all",
    set: any(c("priority", "is", ["URGENT"]), c("labels", "is", [])),
    expected: ["t2"],
  },
  {
    name: "a half-built condition hides nothing",
    set: all(c("priority", "is", [])),
  },
  { name: "blocked", set: all(c("blocked", "is", [true])), expected: ["t2"] },
  {
    name: "not blocked",
    set: all(c("blocked", "is", [false])),
    expected: ["t1", "t3", "t4", "t5"],
  },
  {
    name: "open pull request",
    set: all(c("prState", "is", ["open"])),
    expected: ["t2"],
  },
  {
    name: "repository, any case",
    set: all(c("githubRepo", "is", ["ACME/web"])),
    expected: ["t2"],
  },
  {
    name: "GitHub state is not open",
    set: all(c("githubState", "is_not", ["OPEN"])),
    expected: ["t1", "t3", "t4", "t5"],
  },
  {
    name: "sync conflict",
    set: all(c("syncConflict", "is", [true])),
    expected: ["t2"],
  },
  {
    name: "top-level only",
    set: all(c("parent", "is", [null])),
    expected: ["t1", "t3", "t4", "t5"],
  },
  {
    name: "active cycle, resolved in each ticket's own project",
    set: all(c("cycle", "is", ["status:ACTIVE"])),
    expected: ["t2"],
  },
  {
    name: "upcoming cycle",
    set: all(c("cycle", "is", ["status:UPCOMING"])),
    expected: ["t1"],
  },
  {
    name: "not in an active cycle keeps tickets with no cycle",
    set: all(c("cycle", "is_not", ["status:ACTIVE"])),
    expected: ["t1", "t3", "t4", "t5"],
  },
  {
    name: "active cycle or no cycle",
    set: all(c("cycle", "is", ["status:ACTIVE", null])),
    expected: ["t2", "t4", "t5"],
  },
  {
    name: "the same set a day later, by the server date",
    set: all(c("cycle", "is", ["status:ACTIVE"])),
    context: { ...WORKSPACE, cycleToday: "2026-12-15" },
    expected: ["t1"],
  },
  {
    name: "initiative status",
    set: all(c("initiative", "is", ["status:ACTIVE", "status:PLANNED"])),
    expected: ["t1", "t4"],
  },
  {
    name: "initiative status and id",
    set: all(c("initiative", "is", ["status:PLANNED", "i1"])),
    expected: ["t1", "t4"],
  },
  {
    name: "initiative not planned",
    set: all(c("initiative", "is_not", ["status:PLANNED"])),
    expected: ["t1", "t2", "t3", "t5"],
  },
  {
    name: "a missing initiative counts as no initiative",
    set: all(c("initiative", "is", [null])),
    expected: ["t2", "t3", "t5"],
  },
  {
    name: "a missing initiative is not any initiative",
    set: all(c("initiative", "is_not", ["deleted"])),
    expected: ["t1", "t2", "t3", "t4", "t5"],
  },
  {
    name: "a deleted cycle counts as no cycle",
    set: all(c("cycle", "is", [null])),
    expected: ["t4", "t5"],
  },
  { name: "cycle by id or none", set: all(c("cycle", "is", ["c1", null])) },
  {
    name: "no plan",
    set: all(c("plan", "is", ["none"])),
    expected: ["t1", "t2", "t3", "t5"],
  },
  {
    name: "project in workspace scope",
    set: all(c("project", "is", ["p2"])),
    expected: ["t3", "t5"],
  },
  {
    name: "project ignored in project scope",
    set: all(c("project", "is", ["p2"])),
    context: PROJECT,
  },
  {
    name: "completed on a day",
    set: all(c("completed", "on", ["2026-12-01"])),
    expected: ["t4"],
  },
  {
    name: "updated today in Auckland",
    set: all(c("updated", "on", ["today"])),
    context: { ...WORKSPACE, timeZone: "Pacific/Auckland" },
    expected: ["t1"],
  },
  {
    name: "created before a day",
    set: all(c("created", "before", ["2026-12-01"])),
  },
];

let db: IRelationalDb<FilterDB>;

beforeAll(async () => {
  db = createTestRelationalDb() as unknown as IRelationalDb<FilterDB>;
  const schema = db.schema;
  await schema
    .createTable("tickets")
    .addColumn("id", "text", (col) => col.primaryKey())
    .addColumn("project_id", "text")
    .addColumn("status_id", "text")
    .addColumn("status_category", "text")
    .addColumn("priority", "text")
    .addColumn("agent_id", "text")
    .addColumn("created_by", "text")
    .addColumn("created_by_kind", "text")
    .addColumn("cycle_id", "text")
    .addColumn("initiative_id", "text")
    .addColumn("parent_id", "text")
    .addColumn("source", "text")
    .addColumn("github_repo", "text")
    .addColumn("github_state", "text")
    .addColumn("has_conflict", "boolean")
    .addColumn("estimate", "integer")
    .addColumn("start_date", "text")
    .addColumn("due_date", "text")
    .addColumn("created_at", "timestamptz")
    .addColumn("updated_at", "timestamptz")
    .addColumn("archived_at", "timestamptz")
    .addColumn("plan_count", "integer")
    .addColumn("title", "text")
    .execute();
  for (const [table, columns] of [
    ["statuses", ["project_id", "id", "name", "category"]],
    ["labels", ["project_id", "id", "name"]],
    ["ticket_assignees", ["ticket_id", "address", "github_login"]],
    ["ticket_labels", ["ticket_id", "label_id"]],
    ["ticket_links", ["ticket_id", "kind", "state"]],
    ["ticket_relations", ["ticket_id", "kind", "target_ticket_id"]],
  ] as const) {
    let create = schema.createTable(table);
    for (const column of columns) create = create.addColumn(column, "text");
    await create.execute();
  }
  await schema
    .createTable("cycles")
    .addColumn("project_id", "text")
    .addColumn("id", "text")
    .addColumn("start_date", "text")
    .addColumn("end_date", "text")
    .addColumn("completed_at", "timestamptz")
    .execute();
  await schema
    .createTable("initiatives")
    .addColumn("id", "text")
    .addColumn("status", "text")
    .execute();
  await schema
    .createTable("status_history")
    .addColumn("ticket_id", "text")
    .addColumn("category", "text")
    .addColumn("entered_at", "timestamptz")
    .execute();

  await db
    .insertInto("cycles")
    .values([
      {
        project_id: "p1",
        id: "c1",
        start_date: "2026-12-01",
        end_date: "2026-12-14",
        completed_at: null,
      },
      {
        project_id: "p1",
        id: "c2",
        start_date: "2026-12-15",
        end_date: "2026-12-28",
        completed_at: null,
      },
      {
        project_id: "p2",
        id: "c1",
        start_date: "2026-12-01",
        end_date: "2026-12-14",
        completed_at: new Date("2026-12-01T12:00:00Z"),
      },
    ])
    .execute();
  await db
    .insertInto("initiatives")
    .values([
      { id: "i1", status: "ACTIVE" },
      { id: "i2", status: "PLANNED" },
    ])
    .execute();
  await db.insertInto("statuses").values(STATUSES).execute();
  await db.insertInto("labels").values(LABELS).execute();
  for (const row of ROWS) {
    await db
      .insertInto("tickets")
      .values({
        id: row.id,
        project_id: row.projectId,
        status_id: row.statusId,
        status_category: row.statusCategory,
        priority: row.priority,
        agent_id: row.agentId,
        created_by: row.createdBy,
        created_by_kind: row.createdByKind,
        cycle_id: row.cycleId,
        initiative_id: row.initiativeId,
        parent_id: row.parentId,
        source: row.source,
        github_repo: row.githubRepo,
        github_state: row.githubState,
        has_conflict: row.hasConflict,
        estimate: row.estimate,
        start_date: row.startDate,
        due_date: row.dueDate,
        created_at: new Date(row.createdAt),
        updated_at: new Date(row.updatedAt),
        archived_at: null,
        plan_count: row.planCount,
        title: row.title,
      })
      .execute();
    for (const a of row.assignees)
      await db
        .insertInto("ticket_assignees")
        .values({
          ticket_id: row.id,
          address: a.address,
          github_login: a.githubLogin,
        })
        .execute();
    for (const l of row.labels)
      await db
        .insertInto("ticket_labels")
        .values({ ticket_id: row.id, label_id: l.id })
        .execute();
    for (const l of row.links)
      await db
        .insertInto("ticket_links")
        .values({ ticket_id: row.id, kind: l.kind, state: l.state })
        .execute();
  }
  // t3 is open and blocks t2; t4 is done and blocks t1, which leaves t1 unblocked.
  await db
    .insertInto("ticket_relations")
    .values([
      { ticket_id: "t3", kind: "BLOCKS", target_ticket_id: "t2" },
      { ticket_id: "t4", kind: "BLOCKS", target_ticket_id: "t1" },
    ])
    .execute();
  await db
    .insertInto("status_history")
    .values([
      {
        ticket_id: "t4",
        category: "STARTED",
        entered_at: new Date("2026-11-20T09:00:00Z"),
      },
      {
        ticket_id: "t4",
        category: "COMPLETED",
        entered_at: new Date("2026-12-01T05:00:00Z"),
      },
    ])
    .execute();
});

afterAll(async () => {
  await db.destroy();
});

describe("filter parity", () => {
  // AC 06-8
  // AC 09-19
  it.each(CASES)(
    "$name: SQL and the client matcher select the same tickets",
    async (entry) => {
      const context = entry.context ?? WORKSPACE;
      const sqlIds = (
        await db
          .selectFrom("tickets")
          .select("tickets.id")
          .where((eb) => compileFilterSet(eb, entry.set, context))
          .orderBy("tickets.id")
          .execute()
      ).map((row) => row.id);
      const clientIds = ROWS.filter((row) =>
        matchFilterSet(
          {
            ...row,
            statusName: statusName(row),
            cycleState: cycleStateOf(row, context.cycleToday),
            initiativeKnown:
              row.initiativeId === null ||
              ["i1", "i2"].includes(row.initiativeId),
            cycleKnown:
              row.cycleId === null ||
              CYCLES.some(
                (entry) =>
                  entry.project === row.projectId && entry.id === row.cycleId,
              ),
          },
          entry.set,
          context,
        ),
      ).map((row) => row.id);
      expect(clientIds).toEqual(sqlIds);
      if (entry.expected) expect(sqlIds).toEqual(entry.expected);
    },
  );
});
