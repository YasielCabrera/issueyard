import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, describe, expect, it } from "vitest";
import { TicketIndex, type DB } from "../../processors/ticket-index/index.js";
import { serverToday } from "../../processors/shared/index.js";
import { documents } from "../../tests/harness/operations/documents.js";
import { ALICE } from "../../tests/harness/operations/fixtures.js";
import { addDays } from "../../packages/planning/src/index.js";
import * as cycles from "./cycles.js";
import * as reads from "./reads.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

const ALL = () => Promise.resolve({ kind: "all" as const });
const day = (date: string, time = "10:00") => `${date}T${time}:00.000Z`;

type Draft = {
  id: string;
  name: string;
  start: string;
  end: string;
  completedAt?: string;
};

async function seeded() {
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
    docs.initProject("p2", "OPS"),
  ]);
  const scope = await reads.scopeOf(store, "w1", ALICE, ALL);
  const api = {
    store,
    docs,
    index,
    scope,
    cycles: async (...drafts: Draft[]) => {
      await index.onOperations([
        docs.projectOp("p1", "SET_FEATURES", (s) => {
          (s.features as { cycles: boolean }).cycles = true;
        }),
        ...drafts.map((c) =>
          docs.projectOp("p1", "ADD_CYCLE", (s) => {
            (s.cycles as unknown[]).push({
              id: c.id,
              name: c.name,
              goal: null,
              startDate: c.start,
              endDate: c.end,
              completedAt: c.completedAt ?? null,
            });
          }),
        ),
      ]);
    },
    ticket: async (id: string, at: string, project = "p1") => {
      await index.onOperations([docs.initTicket(id, project, { at })]);
    },
    setCycle: async (id: string, cycleId: string | null, at: string) => {
      await index.onOperations([
        docs.ticketOp(id, "SET_CYCLE", (s) => (s.cycleId = cycleId), {
          input: { cycleId },
          at,
        }),
      ]);
    },
    setStatus: async (id: string, statusId: string, at: string) => {
      await index.onOperations([
        docs.ticketOp(id, "SET_STATUS", (s) => (s.statusId = statusId), {
          input: { statusId },
          at,
        }),
      ]);
    },
  };
  return api;
}

const progressArgs = { projectId: "p1", group: "PLANNED" as const, first: 20 };

describe("cycles reads", () => {
  // AC 09-3
  it("shows a cycle that starts today as ACTIVE everywhere, with no operation that day", async () => {
    const { cycles: add, store, scope, ticket, setCycle } = await seeded();
    const today = serverToday();
    await add(
      { id: "c1", name: "Sprint 1", start: today, end: addDays(today, 13) },
      {
        id: "c2",
        name: "Sprint 2",
        start: addDays(today, 14),
        end: addDays(today, 27),
      },
    );
    await ticket("t1", day(addDays(today, -3)));
    await ticket("t2", day(addDays(today, -3)));
    await setCycle("t1", "c1", day(addDays(today, -1)));
    await setCycle("t2", "c2", day(addDays(today, -1)));

    const page = await cycles.cycles(store, scope, progressArgs, today);
    expect(page.rows.map((r) => [r.id, r.state])).toStrictEqual([
      ["c1", "ACTIVE"],
      ["c2", "UPCOMING"],
    ]);
    const detail = await cycles.cycle(
      store,
      scope,
      { projectId: "p1", id: "c1" },
      today,
    );
    expect(detail?.cycle.state).toBe("ACTIVE");
    expect(detail?.cycle.progress.total).toBe(1);

    const filtered = await reads.listTickets(
      store,
      scope,
      {
        workspaceId: "w1",
        projectId: "p1",
        ordering: { field: "MANUAL", direction: "ASC" },
        today,
        timeZone: "UTC",
        filters: [
          {
            version: 1,
            match: "all",
            conditions: [
              { id: "x", field: "cycle", op: "is", values: ["status:ACTIVE"] },
            ],
          },
        ],
      },
      { first: 50 },
    );
    expect(filtered.rows.map((r) => r.id)).toStrictEqual(["t1"]);
  });

  // AC 09-19
  it("filters by the server's active cycle whatever date the query carries", async () => {
    const { cycles: add, store, scope, ticket, setCycle } = await seeded();
    const today = serverToday();
    await add(
      {
        id: "now",
        name: "Now",
        start: addDays(today, -2),
        end: addDays(today, 11),
      },
      {
        id: "next",
        name: "Next",
        start: addDays(today, 12),
        end: addDays(today, 25),
      },
    );
    await ticket("a", day(addDays(today, -5)));
    await ticket("b", day(addDays(today, -5)));
    await setCycle("a", "now", day(addDays(today, -1)));
    await setCycle("b", "next", day(addDays(today, -1)));
    const idsFor = async (queryToday: string, value: string) =>
      (
        await reads.listTickets(
          store,
          scope,
          {
            workspaceId: "w1",
            projectId: "p1",
            ordering: { field: "MANUAL", direction: "ASC" },
            today: queryToday,
            timeZone: "UTC",
            filters: [
              {
                version: 1,
                match: "all",
                conditions: [
                  { id: "x", field: "cycle", op: "is", values: [value] },
                ],
              },
            ],
          },
          { first: 50 },
        )
      ).rows.map((r) => r.id);
    const tomorrow = addDays(today, 1);
    const farAhead = addDays(today, 13);
    expect(await idsFor(tomorrow, "status:ACTIVE")).toStrictEqual(["a"]);
    expect(await idsFor(farAhead, "status:ACTIVE")).toStrictEqual(["a"]);
    expect(await idsFor(farAhead, "status:UPCOMING")).toStrictEqual(["b"]);
  });

  // AC 09-9
  it("counts a ticket carried over twice, in three cycles, and leaves a planned-out stretch out", async () => {
    const { cycles: add, store, scope, ticket, setCycle } = await seeded();
    await add(
      { id: "c1", name: "S1", start: "2026-12-01", end: "2026-12-07" },
      { id: "c2", name: "S2", start: "2026-12-08", end: "2026-12-14" },
      { id: "c3", name: "S3", start: "2026-12-15", end: "2026-12-21" },
    );
    await ticket("carried", day("2026-11-30"));
    await ticket("planned-out", day("2026-11-30"));
    await setCycle("carried", "c1", day("2026-12-02"));
    await setCycle("carried", "c2", day("2026-12-08", "00:05"));
    await setCycle("carried", "c3", day("2026-12-15", "00:05"));
    await setCycle("planned-out", "c1", day("2026-12-02"));
    await setCycle("planned-out", null, day("2026-12-04"));
    await setCycle("planned-out", "c2", day("2026-12-09"));

    const carried = await cycles.ticketCycles(store, scope, {
      ticketId: "carried",
    });
    expect(carried.cycleIds).toStrictEqual(["c1", "c2", "c3"]);
    expect(carried.carriedOver).toBe(2);
    expect(carried.stretches.map((s) => s.cycleId)).toStrictEqual([
      "c1",
      "c2",
      "c3",
    ]);
    const out = await cycles.ticketCycles(store, scope, {
      ticketId: "planned-out",
    });
    expect(out.stretches).toHaveLength(2);
    expect(out.cycleIds).toStrictEqual(["c2"]);
    expect(out.carriedOver).toBe(0);
  });

  // AC 09-18
  it("reports tickets left unfinished after a transfer, and a ticket taken out the day before the end as removed only", async () => {
    const {
      cycles: add,
      store,
      scope,
      ticket,
      setCycle,
      setStatus,
    } = await seeded();
    const finishedAt = day("2026-12-10", "10:00");
    await add(
      {
        id: "c1",
        name: "S1",
        start: "2026-12-01",
        end: "2026-12-14",
        completedAt: finishedAt,
      },
      { id: "c2", name: "S2", start: "2026-12-10", end: "2026-12-24" },
    );
    for (const id of ["a", "b", "d", "done", "out"])
      await ticket(id, day("2026-11-30"));
    for (const id of ["a", "b", "done", "out"])
      await setCycle(id, "c1", day("2026-12-01", "09:00"));
    await setCycle("d", "c1", day("2026-12-05"));
    await setStatus("done", "done", day("2026-12-06"));
    await setCycle("out", null, day("2026-12-09", "10:00"));
    for (const id of ["a", "b", "d"])
      await setCycle(id, "c2", day("2026-12-10", "10:05"));

    const detail = await cycles.cycle(
      store,
      scope,
      { projectId: "p1", id: "c1" },
      "2026-12-20",
    );
    expect(detail?.cycle.state).toBe("COMPLETED");
    expect(detail?.count.leftUnfinished).toBe(3);
    expect(detail?.count.removed).toBe(1);
    expect(detail?.count.addedAfterStart).toBe(1);
    expect(detail?.count.completed).toBe(1);
    const next = await cycles.cycle(
      store,
      scope,
      { projectId: "p1", id: "c2" },
      "2026-12-20",
    );
    expect(next?.count.carriedOverIn).toBe(3);
    expect(next?.count.leftUnfinished).toBeNull();
  });

  // AC 09-16
  it("clears the cycle but keeps the initiative when a ticket moves to another project", async () => {
    const {
      cycles: add,
      docs,
      index,
      store,
      scope,
      ticket,
      setCycle,
    } = await seeded();
    await add({ id: "c1", name: "S1", start: "2026-12-01", end: "2026-12-14" });
    await ticket("t1", day("2026-11-30"));
    await setCycle("t1", "c1", day("2026-12-02"));
    await index.onOperations([
      docs.ticketOp("t1", "SET_INITIATIVE", (s) => (s.initiativeId = "i1"), {
        input: { initiativeId: "i1" },
        at: day("2026-12-02", "11:00"),
      }),
      docs.ticketOp(
        "t1",
        "MOVE_TO_PROJECT",
        (s) => {
          s.projectId = "p2";
          s.cycleId = null;
        },
        { input: { projectId: "p2" }, at: day("2026-12-03") },
      ),
    ]);
    const row = await store
      .selectFrom("tickets")
      .select(["project_id", "cycle_id", "initiative_id"])
      .where("id", "=", "t1")
      .executeTakeFirstOrThrow();
    expect(row).toStrictEqual({
      project_id: "p2",
      cycle_id: null,
      initiative_id: "i1",
    });
    const history = await cycles.ticketCycles(store, scope, { ticketId: "t1" });
    expect(history.stretches).toStrictEqual([
      {
        cycleId: "c1",
        enteredAt: new Date(day("2026-12-02")),
        leftAt: new Date(day("2026-12-03")),
      },
    ]);
    expect(history.cycleIds).toStrictEqual([]);
  });

  // AC 09-18
  it("counts a ticket that moved to another project as removed from the cycle it left", async () => {
    const {
      cycles: add,
      docs,
      index,
      store,
      scope,
      ticket,
      setCycle,
    } = await seeded();
    await add({ id: "c1", name: "S1", start: "2026-12-01", end: "2026-12-14" });
    await ticket("t1", day("2026-11-30"));
    await ticket("t2", day("2026-11-30"));
    await setCycle("t1", "c1", day("2026-12-02"));
    await setCycle("t2", "c1", day("2026-12-02"));
    await index.onOperations([
      docs.ticketOp(
        "t1",
        "MOVE_TO_PROJECT",
        (s) => {
          s.projectId = "p2";
          s.cycleId = null;
        },
        { input: { projectId: "p2" }, at: day("2026-12-05") },
      ),
    ]);
    const detail = await cycles.cycle(
      store,
      scope,
      { projectId: "p1", id: "c1" },
      "2026-12-07",
    );
    expect(detail?.count.removed).toBe(1);
    expect(detail?.count.scope).toBe(1);
  });

  // AC 09-15
  it("groups a ticket whose cycle was deleted under No cycle", async () => {
    const { cycles: add, store, scope, ticket, setCycle } = await seeded();
    await add({ id: "c1", name: "S1", start: "2026-12-01", end: "2026-12-14" });
    for (const id of ["t1", "t2", "t3"]) await ticket(id, day("2026-11-30"));
    await setCycle("t1", "c1", day("2026-12-02"));
    await setCycle("t2", "gone", day("2026-12-02"));
    const groups = await reads.ticketGroups(
      store,
      scope,
      {
        workspaceId: "w1",
        projectId: "p1",
        ordering: { field: "MANUAL", direction: "ASC" },
        today: "2026-12-07",
        timeZone: "UTC",
        group: "CYCLE",
      },
      10,
    );
    expect(groups.map((g) => [g.key, g.count])).toStrictEqual([
      ["cycle:c1", 1],
      ["cycle:none", 2],
    ]);
  });

  it("pages planned cycles oldest first and completed ones newest first, with the total", async () => {
    const { cycles: add, store, scope } = await seeded();
    await add(
      { id: "old", name: "Old", start: "2026-10-01", end: "2026-10-14" },
      { id: "mid", name: "Mid", start: "2026-11-01", end: "2026-11-14" },
      { id: "run", name: "Run", start: "2026-12-07", end: "2026-12-20" },
      { id: "soon", name: "Soon", start: "2026-12-21", end: "2027-01-03" },
    );
    const today = "2026-12-09";
    const planned = await cycles.cycles(store, scope, progressArgs, today);
    expect(planned.rows.map((r) => r.id)).toStrictEqual(["run", "soon"]);
    const first = await cycles.cycles(
      store,
      scope,
      { projectId: "p1", group: "COMPLETED", first: 1 },
      today,
    );
    expect(first.rows.map((r) => r.id)).toStrictEqual(["mid"]);
    expect([first.hasMore, first.totalCount]).toStrictEqual([true, 2]);
    const second = await cycles.cycles(
      store,
      scope,
      { projectId: "p1", group: "COMPLETED", first: 1, after: first.endCursor },
      today,
    );
    expect(second.rows.map((r) => r.id)).toStrictEqual(["old"]);
    expect(second.hasMore).toBe(false);
    await expect(
      cycles.cycles(
        store,
        scope,
        { projectId: "p1", group: "PLANNED", first: 1, after: first.endCursor },
        today,
      ),
    ).rejects.toMatchObject({ extensions: { code: "INVALID_INPUT" } });
    await expect(
      cycles.cycles(
        store,
        scope,
        { projectId: "p1", group: "COMPLETED", first: 1, after: "garbage" },
        today,
      ),
    ).rejects.toMatchObject({ extensions: { code: "INVALID_INPUT" } });
  });

  it("computes progress without archived unfinished tickets, the unfinished ids and the by-assignee rows", async () => {
    const {
      cycles: add,
      docs,
      index,
      store,
      scope,
      ticket,
      setCycle,
      setStatus,
    } = await seeded();
    await add({ id: "c1", name: "S1", start: "2026-12-01", end: "2026-12-14" });
    for (const id of ["a", "b", "c", "d", "e"]) {
      await ticket(id, day("2026-11-30"));
      await setCycle(id, "c1", day("2026-12-01"));
    }
    await setStatus("b", "done", day("2026-12-03"));
    await setStatus("c", "canceled", day("2026-12-03"));
    await setStatus("d", "progress", day("2026-12-03"));
    await index.onOperations([
      docs.ticketOp("e", "ARCHIVE", (s) => (s.archivedAt = day("2026-12-04")), {
        at: day("2026-12-04"),
      }),
      docs.ticketOp(
        "a",
        "SET_ASSIGNEES",
        (s) => (s.assignees = [{ address: ALICE }]),
        { at: day("2026-12-02") },
      ),
      docs.ticketOp(
        "b",
        "SET_ASSIGNEES",
        (s) => (s.assignees = [{ address: ALICE }, { githubLogin: "bob" }]),
        { at: day("2026-12-02") },
      ),
      docs.ticketOp("b", "SET_ESTIMATE", (s) => (s.estimate = 3), {
        at: day("2026-12-02"),
      }),
    ]);
    const detail = await cycles.cycle(
      store,
      scope,
      { projectId: "p1", id: "c1" },
      "2026-12-09",
    );
    expect(detail?.cycle.progress).toMatchObject({
      total: 4,
      completed: 1,
      canceled: 1,
      started: 2,
      totalPoints: 3,
      completedPoints: 3,
      unestimated: 3,
    });
    expect(detail?.cycle.unfinished).toBe(2);
    expect(
      await cycles.unfinishedTicketIds(store, scope, {
        projectId: "p1",
        cycleId: "c1",
      }),
    ).toStrictEqual(["a", "d"]);
    const rows = await cycles.cycleAssignees(store, scope, {
      projectId: "p1",
      cycleId: "c1",
    });
    expect(
      rows.map((r) => [
        r.assignee?.address ?? r.assignee?.githubLogin ?? null,
        r.total,
        r.completed,
      ]),
    ).toStrictEqual([
      [ALICE, 2, 1],
      ["bob", 1, 1],
      [null, 2, 0],
    ]);
  });
});
