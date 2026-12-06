import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initiativePolicy } from "../../document-models/initiative/policy.js";
import { TicketIndex, type DB } from "../../processors/ticket-index/index.js";
import {
  ROSTERS,
  documents,
} from "../../tests/harness/operations/documents.js";
import {
  ALICE,
  ALICE_KEY,
  BOT_ADDRESS,
  BOT_KEY,
  fixture,
} from "../../tests/harness/operations/fixtures.js";
import * as plans from "./plans.js";
import * as reads from "./reads.js";
import * as widgets from "./widgets.js";

let db: IRelationalDb | undefined;

// Each test builds a pglite index and replays its tickets through the projection.
vi.setConfig({ testTimeout: 30_000 });

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

const ALL = () => Promise.resolve({ kind: "all" as const });
const at = (day: number, hour = 10) =>
  new Date(Date.UTC(2026, 2, day, hour)).toISOString();
const MARCH = (day: number) => `2026-03-${String(day).padStart(2, "0")}`;

type World = Awaited<ReturnType<typeof world>>;

async function world() {
  db = createTestRelationalDb();
  const store = await db.createNamespace<DB>(TicketIndex.getNamespace("d"));
  const docs = documents();
  const index = new TicketIndex(
    TicketIndex.getNamespace("d"),
    {},
    store,
    "d",
    docs.resolver,
  );
  await index.initAndUpgrade();
  await index.onOperations([
    docs.initWorkspace(),
    docs.initProject("p1", "TL"),
  ]);
  const scope = await reads.scopeOf(store, "w1", ALICE, ALL);
  const ticket = (
    id: string,
    options: { createdAt?: number; estimate?: number } = {},
  ) => {
    const op = docs.initTicket(id, "p1", { at: at(options.createdAt ?? 1, 9) });
    if (options.estimate) docs.tickets.get(id)!.estimate = options.estimate;
    return op;
  };
  const status = (id: string, statusId: string, day: number, hour = 10) =>
    docs.ticketOp(id, "SET_STATUS", (s) => (s.statusId = statusId), {
      input: { statusId },
      at: at(day, hour),
    });
  const setCycle = (id: string, cycleId: string | null, day: number) =>
    docs.ticketOp(id, "SET_CYCLE", (s) => (s.cycleId = cycleId), {
      input: { cycleId },
      at: at(day),
    });
  const archive = (id: string, day: number) =>
    docs.ticketOp(id, "ARCHIVE_TICKET", (s) => (s.archivedAt = at(day)), {
      at: at(day),
    });
  const addCycle = (
    id: string,
    startDate: string,
    endDate: string,
    completedAt: string | null = null,
  ) =>
    docs.projectOp("p1", "ADD_CYCLE", () =>
      (docs.projects.get("p1")!.cycles as unknown[]).push({
        id,
        name: id,
        goal: null,
        startDate,
        endDate,
        completedAt,
      }),
    );
  return {
    store,
    docs,
    index,
    scope,
    deliver: (...ops: Parameters<TicketIndex["onOperations"]>[0]) =>
      index.onOperations(ops),
    ticket,
    status,
    setCycle,
    archive,
    addCycle,
  };
}

const query = (overrides: Record<string, unknown> = {}) => ({
  workspaceId: "w1",
  projectId: "p1",
  filters: null,
  today: MARCH(10),
  timeZone: "UTC",
  ...overrides,
});

const burnupArgs = (
  source: { kind: string; cycleId?: string; initiativeId?: string },
  extra: Record<string, unknown> = {},
) => ({
  query: query(),
  source,
  measure: "COUNT" as const,
  days: 90,
  forecastWeeks: 4,
  ...extra,
});

const series = (result: Awaited<ReturnType<typeof widgets.burnup>>) =>
  (result.days as { date: string; scope: number; completed: number }[]).map(
    (day) => [day.date, day.scope, day.completed],
  );

describe("burnup", () => {
  // AC 09-10
  it("takes scope on a past day from the cycle's tickets at the end of that day, including ones moved out later", async () => {
    const w = await world();
    await w.deliver(
      w.addCycle("c1", MARCH(2), MARCH(15)),
      w.ticket("t1"),
      w.ticket("t2"),
      w.ticket("t3"),
      w.ticket("t4"),
      w.setCycle("t1", "c1", 2),
      w.setCycle("t2", "c1", 2),
      w.setCycle("t3", "c1", 2),
      w.status("t1", "done", 3),
      w.status("t2", "canceled", 3),
      w.setCycle("t4", "c1", 4),
      w.setCycle("t3", null, 4),
    );
    const result = await widgets.burnup(
      w.store,
      w.scope,
      burnupArgs({ kind: "CYCLE", cycleId: "c1" }),
      MARCH(5),
    );
    expect(series(result)).toEqual([
      [MARCH(2), 3, 0],
      [MARCH(3), 2, 1],
      [MARCH(4), 2, 1],
      [MARCH(5), 2, 1],
    ]);
    expect(result.endDate).toBe(MARCH(15));
  });

  it("drops a ticket archived unfinished from the day it was archived and keeps one archived completed", async () => {
    const w = await world();
    await w.deliver(
      w.addCycle("c1", MARCH(2), MARCH(15)),
      w.ticket("t1"),
      w.ticket("t2"),
      w.setCycle("t1", "c1", 2),
      w.setCycle("t2", "c1", 2),
      w.status("t2", "done", 3),
      w.archive("t1", 4),
      w.archive("t2", 4),
    );
    const result = await widgets.burnup(
      w.store,
      w.scope,
      burnupArgs({ kind: "CYCLE", cycleId: "c1" }),
      MARCH(5),
    );
    expect(series(result)).toEqual([
      [MARCH(2), 2, 0],
      [MARCH(3), 2, 1],
      [MARCH(4), 1, 1],
      [MARCH(5), 1, 1],
    ]);
  });

  it("forecasts from the clipped window of a cycle on its third day", async () => {
    const w = await world();
    await w.deliver(
      w.addCycle("c1", MARCH(2), MARCH(15)),
      w.ticket("t1"),
      w.ticket("t2"),
      w.ticket("t3"),
      w.setCycle("t1", "c1", 2),
      w.setCycle("t2", "c1", 2),
      w.status("t1", "done", 3),
      w.setCycle("t3", "c1", 3),
      w.status("t2", "done", 4),
    );
    const result = await widgets.burnup(
      w.store,
      w.scope,
      burnupArgs({ kind: "ACTIVE_CYCLE" }),
      MARCH(4),
    );
    expect(result.noForecast).toBeNull();
    expect(result.forecast).toMatchObject({
      projected: MARCH(7),
      optimistic: MARCH(6),
      pessimistic: MARCH(8),
    });
  });

  it("says why there is no forecast and draws none for a completed cycle", async () => {
    const w = await world();
    await w.deliver(
      w.addCycle("c1", MARCH(2), MARCH(15)),
      w.addCycle("c0", MARCH(1), MARCH(1), at(1)),
      w.ticket("t1"),
      w.setCycle("t1", "c1", 2),
    );
    const open = await widgets.burnup(
      w.store,
      w.scope,
      burnupArgs({ kind: "CYCLE", cycleId: "c1" }),
      MARCH(4),
    );
    expect(open.forecast).toBeNull();
    expect(open.noForecast).toBe("NO_COMPLETIONS");
    const done = await widgets.burnup(
      w.store,
      w.scope,
      burnupArgs({ kind: "CYCLE", cycleId: "c0" }),
      MARCH(4),
    );
    expect([done.forecast, done.noForecast]).toEqual([null, null]);
  });

  it("finds the active cycle by the date it is given and returns nothing when there is none", async () => {
    const w = await world();
    await w.deliver(
      w.addCycle("c1", MARCH(2), MARCH(15)),
      w.ticket("t1"),
      w.setCycle("t1", "c1", 2),
    );
    const active = await widgets.burnup(
      w.store,
      w.scope,
      burnupArgs({ kind: "ACTIVE_CYCLE" }),
      MARCH(3),
    );
    expect(series(active)).toHaveLength(2);
    const none = await widgets.burnup(
      w.store,
      w.scope,
      burnupArgs({ kind: "ACTIVE_CYCLE" }),
      MARCH(20),
    );
    expect(none.days).toEqual([]);
  });

  it("counts an initiative's current members from the day they were created, and every ticket for ALL", async () => {
    const w = await world();
    const state = {
      title: "Ship",
      status: "ACTIVE",
      ownerAddress: ALICE,
      priority: "NONE",
      startDate: MARCH(2),
      targetDate: MARCH(20),
      projectIds: ["p1"],
      createdAt: at(1),
    };
    await w.deliver(
      fixture({
        documentId: "i1",
        documentType: "ticket-landia/initiative",
        type: "INIT_INITIATIVE",
        signer: { address: ALICE, appKey: ALICE_KEY },
        state,
        scopes: {
          auth: {
            grants: initiativePolicy(ROSTERS, BOT_ADDRESS).grants,
            creator: null,
          },
        },
      }),
      w.ticket("t1", { createdAt: 2 }),
      w.ticket("t2", { createdAt: 3 }),
      w.docs.ticketOp("t1", "SET_INITIATIVE", (s) => (s.initiativeId = "i1"), {
        input: { initiativeId: "i1" },
        at: at(2),
      }),
    );
    const initiative = await widgets.burnup(
      w.store,
      w.scope,
      burnupArgs({ kind: "INITIATIVE", initiativeId: "i1" }),
      MARCH(4),
    );
    expect(series(initiative)).toEqual([
      [MARCH(2), 1, 0],
      [MARCH(3), 1, 0],
      [MARCH(4), 1, 0],
    ]);
    expect(initiative.endDate).toBe(MARCH(20));
    const all = await widgets.burnup(
      w.store,
      w.scope,
      burnupArgs({ kind: "ALL" }, { days: 30 }),
      MARCH(4),
    );
    const days = all.days as { date: string; scope: number }[];
    expect(days).toHaveLength(30);
    expect(days.find((day) => day.date === MARCH(3))?.scope).toBe(2);
  });

  it("measures points with unestimated tickets counting 0, and falls back to count when estimates are off", async () => {
    const w = await world();
    await w.deliver(
      w.addCycle("c1", MARCH(2), MARCH(15)),
      w.ticket("t1", { estimate: 5 }),
      w.ticket("t2"),
      w.setCycle("t1", "c1", 2),
      w.setCycle("t2", "c1", 2),
    );
    const args = burnupArgs(
      { kind: "CYCLE", cycleId: "c1" },
      { measure: "POINTS" },
    );
    const off = await widgets.burnup(w.store, w.scope, args, MARCH(3));
    expect(off.measure).toBe("COUNT");
    await w.deliver(
      w.docs.projectOp("p1", "SET_FEATURES", (p) => {
        (p.features as { estimates: boolean }).estimates = true;
      }),
    );
    const on = await widgets.burnup(w.store, w.scope, args, MARCH(3));
    expect(on.measure).toBe("POINTS");
    expect(series(on)[0]).toEqual([MARCH(2), 5, 0]);
    expect(on.unestimated).toBe(1);
  });

  it("doesn't count work finished before the window as the window's completions on ALL", async () => {
    const w = await world();
    const early = Array.from({ length: 12 }, (_, index) => `e${index}`);
    await w.deliver(
      ...early.flatMap((id) => [
        w.ticket(id, { createdAt: 1 }),
        w.status(id, "done", 1, 11),
      ]),
      w.ticket("a", { createdAt: 1 }),
      w.ticket("b", { createdAt: 1 }),
      w.ticket("open", { createdAt: 1 }),
      w.status("a", "done", 28),
      w.status("b", "done", 30),
    );
    const velocity = async (forecastWeeks: number) =>
      (
        await widgets.burnup(
          w.store,
          w.scope,
          burnupArgs({ kind: "ALL" }, { days: 30, forecastWeeks }),
          MARCH(31),
        )
      ).forecast!.velocity;
    const four = await velocity(4);
    const eight = await velocity(8);
    expect(Math.abs(four - eight)).toBeLessThan(0.05);
    expect(eight).toBeLessThan(0.2);
  });

  it("takes an initiative's earlier work as its baseline, not as completions", async () => {
    const w = await world();
    const state = {
      title: "Ship",
      status: "ACTIVE",
      ownerAddress: ALICE,
      priority: "NONE",
      startDate: MARCH(11),
      targetDate: MARCH(30),
      projectIds: ["p1"],
      createdAt: at(1),
    };
    const ids = ["t1", "t2", "t3", "t4", "t5", "t6", "t7"];
    await w.deliver(
      fixture({
        documentId: "i1",
        documentType: "ticket-landia/initiative",
        type: "INIT_INITIATIVE",
        signer: { address: ALICE, appKey: ALICE_KEY },
        state,
        scopes: {
          auth: {
            grants: initiativePolicy(ROSTERS, BOT_ADDRESS).grants,
            creator: null,
          },
        },
      }),
      ...ids.flatMap((id) => [
        w.ticket(id, { createdAt: 1 }),
        w.docs.ticketOp(id, "SET_INITIATIVE", (s) => (s.initiativeId = "i1"), {
          input: { initiativeId: "i1" },
          at: at(1),
        }),
      ]),
      ...["t1", "t2", "t3", "t4", "t5"].map((id) => w.status(id, "done", 5)),
      w.status("t6", "done", 15),
    );
    const result = await widgets.burnup(
      w.store,
      w.scope,
      burnupArgs({ kind: "INITIATIVE", initiativeId: "i1" }),
      MARCH(20),
    );
    expect(result.forecast!.velocity).toBeCloseTo(2 / 21, 6);
  });

  it("leaves canceled and archived-unfinished tickets out of the unestimated count", async () => {
    const w = await world();
    await w.deliver(
      w.addCycle("c1", MARCH(2), MARCH(15)),
      w.docs.projectOp("p1", "SET_FEATURES", (p) => {
        (p.features as { estimates: boolean }).estimates = true;
      }),
      w.ticket("t1", { estimate: 5 }),
      w.ticket("t2"),
      w.ticket("t3"),
      w.ticket("t4"),
      ...["t1", "t2", "t3", "t4"].map((id) => w.setCycle(id, "c1", 2)),
      w.status("t3", "canceled", 3),
      w.archive("t4", 3),
    );
    const result = await widgets.burnup(
      w.store,
      w.scope,
      burnupArgs({ kind: "CYCLE", cycleId: "c1" }, { measure: "POINTS" }),
      MARCH(5),
    );
    expect(result.unestimated).toBe(1);
  });

  it("refuses a source without its id, a cycle that doesn't exist and out of range arguments", async () => {
    const w = await world();
    const code = async (promise: Promise<unknown>) =>
      promise.then(
        () => null,
        (error: { extensions?: { code?: string } }) => error.extensions?.code,
      );
    expect(
      await code(
        widgets.burnup(
          w.store,
          w.scope,
          burnupArgs({ kind: "CYCLE" }),
          MARCH(4),
        ),
      ),
    ).toBe("INVALID_INPUT");
    expect(
      await code(
        widgets.burnup(
          w.store,
          w.scope,
          burnupArgs({ kind: "CYCLE", cycleId: "nope" }),
          MARCH(4),
        ),
      ),
    ).toBe("NOT_FOUND");
    expect(
      await code(
        widgets.burnup(
          w.store,
          w.scope,
          burnupArgs({ kind: "ALL" }, { days: 10 }),
          MARCH(4),
        ),
      ),
    ).toBe("INVALID_INPUT");
  });
});

describe("throughput", () => {
  // AC 11-21
  it("counts a ticket closed, reopened and closed again once, in the week of the last close", async () => {
    const w = await world();
    await w.deliver(
      w.ticket("t1", { createdAt: 2 }),
      w.ticket("t2", { createdAt: 2 }),
      w.status("t1", "done", 3),
      w.status("t1", "progress", 5),
      w.status("t1", "done", 10),
      w.status("t2", "done", 4),
      w.status("t2", "progress", 6),
    );
    const weeks = await widgets.throughput(
      w.store,
      w.scope,
      { query: query(), weeks: 4 },
      MARCH(18),
    );
    expect(weeks).toEqual([
      { weekStart: "2026-02-23", created: 0, completed: 0 },
      { weekStart: MARCH(2), created: 2, completed: 0 },
      { weekStart: MARCH(9), created: 0, completed: 1 },
      { weekStart: MARCH(16), created: 0, completed: 0 },
    ]);
  });

  it("counts archived tickets and the week of completion, not creation", async () => {
    const w = await world();
    await w.deliver(
      w.ticket("t1", { createdAt: 2 }),
      w.status("t1", "done", 11),
      w.archive("t1", 12),
    );
    const weeks = await widgets.throughput(
      w.store,
      w.scope,
      { query: query(), weeks: 4 },
      MARCH(18),
    );
    expect(
      weeks.map((week) => [week.weekStart, week.created, week.completed]),
    ).toEqual([
      ["2026-02-23", 0, 0],
      [MARCH(2), 1, 0],
      [MARCH(9), 0, 1],
      [MARCH(16), 0, 0],
    ]);
  });

  it("refuses fewer than 4 weeks", async () => {
    const w = await world();
    await expect(
      widgets.throughput(
        w.store,
        w.scope,
        { query: query(), weeks: 3 },
        MARCH(18),
      ),
    ).rejects.toMatchObject({ extensions: { code: "INVALID_INPUT" } });
  });
});

describe("ticketCount and ticketBreakdown", () => {
  async function filled() {
    const w = await world();
    await w.deliver(
      w.docs.projectOp("p1", "SET_FEATURES", (p) => {
        (p.features as { estimates: boolean }).estimates = true;
      }),
      w.ticket("t1", { estimate: 3 }),
      w.ticket("t2", { estimate: 2 }),
      w.ticket("t3"),
      w.status("t3", "done", 3),
      w.docs.ticketOp("t1", "SET_PRIORITY", (s) => (s.priority = "HIGH"), {
        input: { priority: "HIGH" },
        at: at(2),
      }),
      w.docs.ticketOp(
        "t1",
        "ADD_ASSIGNEE",
        (s) => s.assignees.push({ address: ALICE }),
        { input: { address: ALICE }, at: at(2) },
      ),
      w.docs.ticketOp(
        "t2",
        "ADD_ASSIGNEE",
        (s) => s.assignees.push({ address: ALICE }),
        { input: { address: ALICE }, at: at(2) },
      ),
    );
    return w;
  }

  it("counts tickets matching the filters, in points when estimates are on", async () => {
    const w = await filled();
    const open = {
      match: "all",
      conditions: [
        {
          field: "statusCategory",
          op: "is_not",
          values: ["COMPLETED", "CANCELED"],
        },
      ],
    };
    const count = await widgets.ticketCount(w.store, w.scope, {
      query: query({ filters: open }),
      measure: "COUNT",
    });
    expect(count).toEqual({ value: 2, measure: "COUNT" });
    const points = await widgets.ticketCount(w.store, w.scope, {
      query: query({ filters: open }),
      measure: "POINTS",
    });
    expect(points).toEqual({ value: 5, measure: "POINTS" });
  });

  it("lists every status of a project in order, empty ones included", async () => {
    const w = await filled();
    const bars = await widgets.ticketBreakdown(w.store, w.scope, {
      query: query(),
      by: "STATUS",
      measure: "COUNT",
    });
    expect(bars.map((bar) => [bar.key, bar.value])).toEqual([
      ["backlog", 0],
      ["todo", 2],
      ["progress", 0],
      ["review", 0],
      ["done", 1],
      ["canceled", 0],
    ]);
  });

  it("groups by category in the workspace and by project, priority and assignee with Unassigned", async () => {
    const w = await filled();
    const workspace = (by: string, overrides = {}) =>
      widgets.ticketBreakdown(w.store, w.scope, {
        query: query({ projectId: null, ...overrides }),
        by,
        measure: "COUNT",
      });
    expect(
      (await workspace("STATUS")).map((bar) => [bar.key, bar.value]),
    ).toEqual([
      ["UNSTARTED", 2],
      ["COMPLETED", 1],
    ]);
    expect(
      (await workspace("PROJECT")).map((bar) => [bar.label, bar.value]),
    ).toEqual([["Project TL", 3]]);
    expect(
      (await workspace("PRIORITY")).map((bar) => [bar.key, bar.value]),
    ).toEqual([
      ["HIGH", 1],
      ["NONE", 2],
    ]);
    expect(
      (await workspace("ASSIGNEE")).map((bar) => [bar.label, bar.value]),
    ).toEqual([
      ["Alice", 2],
      ["Unassigned", 1],
    ]);
    await expect(
      widgets.ticketBreakdown(w.store, w.scope, {
        query: query(),
        by: "PROJECT",
        measure: "COUNT",
      }),
    ).rejects.toMatchObject({ extensions: { code: "INVALID_INPUT" } });
  });

  it("counts a ticket once per label and puts unlabeled ones under No label", async () => {
    const w = await filled();
    await w.deliver(
      w.docs.projectOp("p1", "ADD_LABEL", (p) =>
        p.labels.push(
          { id: "l1", name: "Bug", color: "#f00", groupId: null },
          { id: "l2", name: "UX", color: "#0f0", groupId: null },
        ),
      ),
      w.docs.ticketOp("t1", "ADD_LABEL", (s) => s.labelIds.push("l1", "l2"), {
        input: { labelId: "l1" },
        at: at(2),
      }),
      w.docs.ticketOp("t2", "ADD_LABEL", (s) => s.labelIds.push("l1"), {
        input: { labelId: "l1" },
        at: at(2),
      }),
    );
    const bars = await widgets.ticketBreakdown(w.store, w.scope, {
      query: query(),
      by: "LABEL",
      measure: "COUNT",
    });
    expect(bars.map((bar) => [bar.label, bar.value])).toEqual([
      ["Bug", 2],
      ["No label", 1],
      ["UX", 1],
    ]);
  });
});

describe("activityFeed and pulse", () => {
  async function busy() {
    const w = await world();
    await w.deliver(
      w.ticket("t1"),
      w.docs.ticketOp(
        "t1",
        "ADD_COMMENT",
        (s) => s.comments.push({ id: "c1", body: "hello", deletedAt: null }),
        { input: { id: "c1", body: "hello" }, at: at(4, 2) },
      ),
      w.status("t1", "progress", 4, 23),
    );
    return w;
  }

  // AC 11-31
  it("lists only the families asked for", async () => {
    const w = await busy();
    const all = await widgets.activityFeed(w.store, w.scope, {
      query: query(),
      first: 20,
    });
    expect(new Set(all.rows.map((row) => row.family)).size).toBeGreaterThan(1);
    const comments = await widgets.activityFeed(w.store, w.scope, {
      query: query(),
      families: ["COMMENT"],
      first: 20,
    });
    expect(comments.rows.length).toBeGreaterThan(0);
    expect(comments.rows.every((row) => row.family === "COMMENT")).toBe(true);
  });

  it("files a GitHub edit under GITHUB, in the feed and on the ticket", async () => {
    const w = await world();
    await w.deliver(
      w.ticket("t1"),
      w.docs.ticketOp("t1", "APPLY_REMOTE", (s) => (s.title = "Renamed"), {
        input: { title: "Renamed" },
        signer: { address: BOT_ADDRESS, appKey: BOT_KEY },
        at: at(4, 2),
      }),
    );
    const of = async (families: string[]) =>
      (
        await widgets.activityFeed(w.store, w.scope, {
          query: query(),
          families,
          first: 20,
        })
      ).rows.map((row) => row.type);
    expect(await of(["GITHUB"])).toEqual(["apply_remote"]);
    expect(await of(["FIELDS"])).toEqual([]);
    const own = await plans.planActivity(w.store, w.scope, {
      ticketId: "t1",
      first: 20,
    });
    expect(own.rows.filter((row) => row.type === "apply_remote")).toMatchObject(
      [{ family: "GITHUB" }],
    );
  });

  it("drops a redacted comment's excerpt from the feed, also when it is indexed after the redaction", async () => {
    const w = await world();
    const add = (id: string, redactedAt: string | null = null) =>
      w.docs.ticketOp(
        id === "c1" ? "t1" : "t2",
        "ADD_COMMENT",
        (s) =>
          s.comments.push({
            id,
            body: "secret words",
            deletedAt: null,
            redactedAt,
          }),
        { input: { id, body: "secret words" }, at: at(4, 2) },
      );
    const excerpts = async () =>
      (
        await widgets.activityFeed(w.store, w.scope, {
          query: query(),
          families: ["COMMENT"],
          first: 20,
        })
      ).rows.map((row) => [row.ticketId, row.summary.excerpt]);
    await w.deliver(w.ticket("t1"), w.ticket("t2"), add("c1"));
    expect(await excerpts()).toEqual([["t1", "secret words"]]);
    await w.deliver(
      w.docs.ticketOp(
        "t1",
        "REDACT_COMMENT",
        (s) => {
          const comment = s.comments.find((c) => c.id === "c1")!;
          comment.body = "[redacted]";
          comment.redactedAt = at(5);
        },
        { input: { id: "c1", at: at(5) }, at: at(5) },
      ),
      add("c2", at(5)),
    );
    expect(
      (await excerpts()).sort((a, b) =>
        String(a[0]).localeCompare(String(b[0])),
      ),
    ).toEqual([
      ["t1", undefined],
      ["t2", undefined],
    ]);
  });

  it("pages newest first by keyset and filters by actor", async () => {
    const w = await busy();
    const first = await widgets.activityFeed(w.store, w.scope, {
      query: query(),
      first: 1,
    });
    expect(first.hasMore).toBe(true);
    const next = await widgets.activityFeed(w.store, w.scope, {
      query: query(),
      first: 20,
      after: first.endCursor,
    });
    expect(next.rows.map((row) => row.id)).not.toContain(first.rows[0].id);
    const other = await widgets.activityFeed(w.store, w.scope, {
      query: query(),
      actor: "0x0000000000000000000000000000000000000bad",
      first: 20,
    });
    expect(other.rows).toEqual([]);
  });

  it("refuses a cursor that isn't one or that came from other arguments", async () => {
    const w = await busy();
    const code = (promise: Promise<unknown>) =>
      promise.then(
        () => null,
        (error: { extensions?: { code?: string } }) => error.extensions?.code,
      );
    expect(
      await code(
        widgets.activityFeed(w.store, w.scope, {
          query: query(),
          first: 20,
          after: "not-a-cursor",
        }),
      ),
    ).toBe("INVALID_INPUT");
    const first = await widgets.activityFeed(w.store, w.scope, {
      query: query(),
      first: 1,
    });
    expect(
      await code(
        widgets.activityFeed(w.store, w.scope, {
          query: query(),
          families: ["COMMENT"],
          first: 20,
          after: first.endCursor,
        }),
      ),
    ).toBe("INVALID_INPUT");
  });

  it("splits the rows into families without scanning the table for types", async () => {
    const w = await busy();
    const of = async (families: string[]) =>
      (
        await widgets.activityFeed(w.store, w.scope, {
          query: query(),
          families,
          first: 20,
        })
      ).rows.map((row) => row.family);
    expect(new Set(await of(["STATUS"]))).toEqual(new Set(["STATUS"]));
    expect(new Set(await of(["CREATED", "COMMENT"]))).toEqual(
      new Set(["CREATED", "COMMENT"]),
    );
    expect(await of(["PLAN"])).toEqual([]);
    expect(await of(["FIELDS"])).toEqual([]);
  });

  it("buckets activity in the viewer's time zone and keeps ME to the viewer", async () => {
    const w = await busy();
    const hourly = (timeZone: string, today: string, who = "EVERYONE") =>
      widgets.pulse(w.store, w.scope, {
        query: query({ timeZone, today }),
        unit: "HOUR",
        columns: 2,
        who,
      });
    const utc = await hourly("UTC", MARCH(4));
    expect(utc).toHaveLength(2);
    expect(utc[1].cells[2]).toBeGreaterThan(0);
    expect(utc[1].cells[23]).toBeGreaterThan(0);
    const newYork = await hourly("America/New_York", MARCH(4));
    expect(newYork[0].cells[21]).toBeGreaterThan(0);
    expect(newYork[1].cells[18]).toBeGreaterThan(0);
    expect(new Date(newYork[1].start).toISOString()).toBe(at(4, 5));
    const mine = await hourly("UTC", MARCH(4), "ME");
    expect(mine[1].cells.reduce((sum, n) => sum + n, 0)).toBe(
      utc[1].cells.reduce((sum, n) => sum + n, 0),
    );
  });

  it("packs days into weekday rows and weeks into columns of 13", async () => {
    const w = await busy();
    const daily = await widgets.pulse(w.store, w.scope, {
      query: query({ today: MARCH(8) }),
      unit: "DAY",
      columns: 1,
      who: "EVERYONE",
    });
    expect(daily[0].cells).toHaveLength(7);
    expect(daily[0].cells[2]).toBeGreaterThan(0);
    const weekly = await widgets.pulse(w.store, w.scope, {
      query: query({ today: MARCH(8) }),
      unit: "WEEK",
      columns: 1,
      who: "EVERYONE",
    });
    expect(weekly[0].cells).toHaveLength(13);
    expect(weekly[0].cells.at(-1)!).toBeGreaterThan(0);
  });

  it("refuses a time zone it doesn't know", async () => {
    const w = await busy();
    await expect(
      widgets.pulse(w.store, w.scope, {
        query: query({ timeZone: "Mars/Base" }),
        unit: "DAY",
        columns: 1,
        who: "EVERYONE",
      }),
    ).rejects.toMatchObject({ extensions: { code: "INVALID_INPUT" } });
  });
});

describe("statusHistory", () => {
  // AC 11-23
  it("lists a ticket's stretches oldest first, and hides a ticket the caller can't read", async () => {
    const w: World = await world();
    await w.deliver(
      w.ticket("t1"),
      w.status("t1", "progress", 2),
      w.status("t1", "done", 4),
    );
    const stretches = await widgets.statusHistory(w.store, w.scope, {
      ticketId: "t1",
    });
    expect(
      stretches.map((s) => [s.statusId, s.category, s.leftAt !== null]),
    ).toEqual([
      ["todo", "UNSTARTED", true],
      ["progress", "STARTED", true],
      ["done", "COMPLETED", false],
    ]);
    expect(stretches[0].enteredAt).toBe(at(1, 9));
    await expect(
      widgets.statusHistory(w.store, w.scope, { ticketId: "missing" }),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
  });
});

describe("completionMoment", () => {
  it("is null for a ticket that is not completed now", () => {
    expect(
      widgets.completionMoment([
        { category: "COMPLETED", entered_at: at(1) },
        { category: "STARTED", entered_at: at(2) },
      ]),
    ).toBeNull();
  });

  it("starts at the first of consecutive completed stretches", () => {
    expect(
      widgets.completionMoment([
        { category: "STARTED", entered_at: at(1) },
        { category: "COMPLETED", entered_at: at(2) },
        { category: "COMPLETED", entered_at: at(3) },
      ]),
    ).toBe(Date.parse(at(2)));
  });
});

describe("a viewer outside a restricted project", () => {
  async function withRestricted() {
    const w = await world();
    w.docs.drives.set("pr", "drive-restricted");
    w.docs.drives.set("tr", "drive-restricted");
    await w.deliver(
      w.docs.initProject("pr", "RS"),
      w.docs.projectOp("pr", "SET_RESTRICTED", (s) => (s.restricted = true)),
      w.ticket("t1"),
      w.docs.initTicket("tr", "pr", { at: at(1, 9) }),
    );
    const full = await reads.scopeOf(w.store, "w1", ALICE, ALL);
    const limited = await reads.scopeOf(w.store, "w1", ALICE, (driveId) =>
      Promise.resolve(
        driveId === "drive-restricted"
          ? { kind: "none" as const }
          : { kind: "all" as const },
      ),
    );
    return { w, full, limited };
  }

  // AC 11-20
  it("sees workspace numbers without the project, and no-access for a widget on it", async () => {
    const { w, full, limited } = await withRestricted();
    const count = (scope: reads.Scope, projectId: string | null) =>
      widgets.ticketCount(w.store, scope, {
        query: query({ projectId }),
        measure: "COUNT",
      });
    expect(await count(full, null)).toEqual({ value: 2, measure: "COUNT" });
    expect(await count(limited, null)).toEqual({ value: 1, measure: "COUNT" });
    expect(await count(full, "pr")).toEqual({ value: 1, measure: "COUNT" });
    await expect(count(limited, "pr")).rejects.toMatchObject({
      extensions: { code: "NOT_FOUND" },
    });

    const projects = async (scope: reads.Scope) =>
      (
        await widgets.ticketBreakdown(w.store, scope, {
          query: query({ projectId: null }),
          by: "PROJECT",
          measure: "COUNT",
        })
      ).map((bar) => [bar.label, bar.value]);
    expect(
      (await projects(full)).sort((a, b) =>
        String(a[0]).localeCompare(String(b[0])),
      ),
    ).toEqual([
      ["Project RS", 1],
      ["Project TL", 1],
    ]);
    expect(await projects(limited)).toEqual([["Project TL", 1]]);
  });
});
