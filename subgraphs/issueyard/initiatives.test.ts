import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TicketIndex, type DB } from "../../processors/ticket-index/index.js";
import { initiativeWorld } from "../../tests/harness/i/initiatives.js";
import { documents } from "../../tests/harness/operations/documents.js";
import { ALICE } from "../../tests/harness/operations/fixtures.js";
import * as reads from "./reads.js";
import { initiative, initiatives } from "./initiatives.js";

let db: IRelationalDb | undefined;

const ALL = () => Promise.resolve({ kind: "all" as const });
const NONE = () => Promise.resolve({ kind: "none" as const });
const T0 = "2026-01-01T00:00:00.000Z";
const at = (day: string) => ({ now: () => new Date(`${day}T00:00:00.000Z`) });
const TODAY = at("2026-02-25");

/** Each test reads only its own initiatives through `ids`, so one index serves the file. */
const list = (ids: string[], extra: object = {}) => ({
  ids,
  sort: "PRIORITY",
  direction: "ASC",
  first: 50,
  ...extra,
});

async function seeded() {
  db = createTestRelationalDb();
  const store = await db.createNamespace<DB>(TicketIndex.getNamespace("d"));
  const docs = documents();
  docs.drives.set("pr", "drive-restricted");
  const index = new TicketIndex(
    TicketIndex.getNamespace("d"),
    {},
    store,
    "d",
    docs.resolver,
  );
  await index.initAndUpgrade();
  const world = initiativeWorld();
  await index.onOperations([
    docs.initWorkspace(),
    docs.initProject("p1", "IY"),
    docs.initProject("p2", "OP"),
    docs.initProject("pr", "RS"),
    docs.projectOp("pr", "SET_RESTRICTED", (s) => (s.restricted = true)),
  ]);
  const ticket = (
    id: string,
    projectId: string,
    initiativeId: string | null,
    status: string,
    extra: { estimate?: number; archivedAt?: string } = {},
  ) => {
    if (projectId === "pr") docs.drives.set(id, "drive-restricted");
    return [
      docs.initTicket(id, projectId),
      docs.ticketOp(id, "SET_INITIATIVE", (s) => {
        s.initiativeId = initiativeId;
        s.statusId = status;
        s.estimate = extra.estimate ?? null;
        s.archivedAt = extra.archivedAt ?? null;
      }),
    ];
  };
  const scope = (readsRestricted: boolean) =>
    reads.scopeOf(store, "w1", ALICE, (driveId) =>
      readsRestricted || driveId === "drive-w1" ? ALL() : NONE(),
    );
  return { store, docs, index, world, ticket, scope };
}

type World = Awaited<ReturnType<typeof seeded>>;
let w: World;

beforeAll(async () => {
  w = await seeded();
  const { index, world, ticket } = w;
  await index.onOperations([
    world.init("h1", {
      title: "Launch",
      at: T0,
      status: "ACTIVE",
      startDate: "2026-01-01",
      targetDate: "2026-04-10",
      projectIds: ["p1", "p2"],
    }),
    world.init("n-done", { title: "A", at: T0, status: "COMPLETED" }),
    world.init("n-open", { title: "B", at: T0 }),
    world.init("n-none", { title: "C", at: T0, targetDate: "2026-12-31" }),
    world.init("v1", { title: "Launch", at: T0, projectIds: ["p1", "pr"] }),
    world.init("r1", {
      title: "Rollout",
      at: T0,
      status: "ACTIVE",
      startDate: "2026-01-01",
      targetDate: "2026-03-01",
      projectIds: ["p1", "pr"],
    }),
    world.init("f-a", {
      title: "A",
      at: T0,
      status: "ACTIVE",
      projectIds: ["p1"],
    }),
    world.init("f-b", {
      title: "B",
      at: T0,
      status: "PLANNED",
      projectIds: ["p2"],
    }),
    world.init("f-c", {
      title: "C",
      at: T0,
      status: "PLANNED",
      projectIds: ["p1"],
    }),
    world.init("s-late", {
      title: "Zed",
      at: T0,
      priority: "HIGH",
      targetDate: "2026-09-01",
    }),
    world.init("s-soon", {
      title: "Yak",
      at: T0,
      priority: "HIGH",
      targetDate: "2026-03-01",
    }),
    world.init("s-urgent", { title: "Xu", at: T0, priority: "URGENT" }),
    world.init("s-none", { title: "Aaa", at: T0 }),
    ...["a", "b", "c", "d", "e"].map((id) =>
      world.init(`p-${id}`, { title: id, at: T0 }),
    ),
    ...["a", "b", "c", "d"].map((id) =>
      world.init(`m-${id}`, {
        title: id,
        at: T0,
        priority: "MEDIUM",
        targetDate: `2026-0${"abcd".indexOf(id) + 1}-15`,
      }),
    ),
  ]);
  await index.onOperations([
    ...ticket("t1", "p1", "h1", "done", { estimate: 3 }),
    ...ticket("t2", "p1", "h1", "todo", { estimate: 2 }),
    ...ticket("t3", "p2", "h1", "canceled"),
    ...ticket("t4", "p2", "h1", "progress"),
    ...ticket("t5", "p2", "h1", "todo", { archivedAt: T0 }),
    ...ticket("t6", "p1", "n-done", "todo"),
    ...ticket("t7", "p1", "n-open", "todo"),
    ...ticket("t8", "p1", "v1", "done"),
    ...ticket("t9", "pr", "v1", "todo"),
    ...ticket("t10", "p1", "s-late", "done"),
    ...ticket("r-a", "p1", "r1", "done"),
    ...ticket("r-b", "pr", "r1", "todo"),
    ...ticket("r-c", "pr", "r1", "progress"),
  ]);
}, 60_000);

afterAll(async () => {
  await db?.destroy();
  db = undefined;
});

describe("initiatives", () => {
  // AC 09-11
  it("returns progress and the health of the formula, for the server date", async () => {
    const { store, scope } = w;
    const read = await initiative(
      store,
      await scope(true),
      { id: "h1" },
      at("2026-03-22"),
    );
    expect(read.initiative.progress).toMatchObject({
      total: 4,
      completed: 1,
      canceled: 1,
      started: 2,
      totalPoints: 5,
      completedPoints: 3,
      unestimated: 2,
    });
    expect(read.initiative).toMatchObject({
      health: "OFF_TRACK",
      noHealth: null,
    });
    const early = await initiative(
      store,
      await scope(true),
      { id: "h1" },
      at("2026-02-01"),
    );
    expect(early.initiative.health).toBe("ON_TRACK");
    expect(read.byProject.map((row) => row.projectId)).toEqual(["p1", "p2"]);
    expect(read.byProject[0].progress).toMatchObject({
      total: 2,
      completed: 1,
    });
    expect(read.byProject[1].progress).toMatchObject({ total: 2, canceled: 1 });
  });

  // AC 09-11
  it("reads elapsed time at the server's current instant", async () => {
    const { store, scope } = w;
    const noon = await initiative(
      store,
      await scope(true),
      { id: "h1" },
      { now: () => new Date("2026-02-25T12:00:00.000Z") },
    );
    const midnight = await initiative(
      store,
      await scope(true),
      { id: "h1" },
      { now: () => new Date("2026-02-25T00:00:00.000Z") },
    );
    expect(noon.initiative.elapsed!).toBeGreaterThan(
      midnight.initiative.elapsed!,
    );
  });

  // AC 09-11
  it("shows no health for finished initiatives, without a target, or without open work", async () => {
    const { store, scope } = w;
    const page = await initiatives(
      store,
      await scope(true),
      list(["n-done", "n-open", "n-none"]),
      TODAY,
    );
    const reason = Object.fromEntries(
      page.rows.map((row) => [row.id, row.noHealth]),
    );
    expect(reason).toEqual({
      "n-done": "STATUS",
      "n-open": "NO_TARGET_DATE",
      "n-none": "NO_OPEN_WORK",
    });
  });

  it("counts only tickets and projects the caller can read", async () => {
    const { store, scope } = w;
    const full = await initiative(
      store,
      await scope(true),
      { id: "v1" },
      TODAY,
    );
    expect(full.initiative.progress.total).toBe(2);
    expect(full.initiative.projectIds.sort()).toEqual(["p1", "pr"]);
    const limited = await initiative(
      store,
      await scope(false),
      { id: "v1" },
      TODAY,
    );
    expect(limited.initiative.progress.total).toBe(1);
    expect(limited.initiative.projectIds).toEqual(["p1"]);
    expect(limited.byProject.map((row) => row.projectId)).toEqual(["p1"]);
  });

  // AC 09-12
  it("computes progress and health without a restricted project's tickets and names no trace of the project", async () => {
    const { store, scope } = w;
    const full = await initiative(
      store,
      await scope(true),
      { id: "r1" },
      TODAY,
    );
    expect(full.initiative.progress).toMatchObject({ total: 3, completed: 1 });
    expect(full.initiative.health).toBe("OFF_TRACK");
    expect(full.initiative.projectIds.sort()).toEqual(["p1", "pr"]);

    const limited = await initiative(
      store,
      await scope(false),
      { id: "r1" },
      TODAY,
    );
    expect(limited.initiative.progress).toMatchObject({
      total: 1,
      completed: 1,
    });
    expect(limited.initiative).toMatchObject({
      health: "ON_TRACK",
      noHealth: null,
      projectIds: ["p1"],
    });
    expect(limited.byProject.map((row) => row.projectId)).toEqual(["p1"]);

    const page = await initiatives(
      store,
      await scope(false),
      list(["r1"]),
      TODAY,
    );
    expect(page.rows[0]).toMatchObject({
      health: "ON_TRACK",
      noHealth: null,
      projectIds: ["p1"],
      progress: { total: 1, completed: 1 },
    });
    expect(JSON.stringify(page)).not.toContain('"pr"');
  });

  it("answers NOT_FOUND for an unknown initiative", async () => {
    await expect(
      initiative(w.store, await w.scope(true), { id: "nope" }, TODAY),
    ).rejects.toMatchObject({ extensions: { code: "NOT_FOUND" } });
  });

  it("filters by status, project and ids, and counts every status", async () => {
    const { store, scope } = w;
    const read = await scope(true);
    const ids = ["f-a", "f-b", "f-c"];
    const planned = await initiatives(
      store,
      read,
      list(ids, { status: ["PLANNED"] }),
      TODAY,
    );
    expect(planned.rows.map((row) => row.id).sort()).toEqual(["f-b", "f-c"]);
    expect(planned.statusCounts).toEqual([
      { status: "PROPOSED", count: 0 },
      { status: "PLANNED", count: 2 },
      { status: "ACTIVE", count: 1 },
      { status: "COMPLETED", count: 0 },
      { status: "CANCELED", count: 0 },
    ]);
    const inP1 = await initiatives(
      store,
      read,
      list(ids, { projectId: "p1" }),
      TODAY,
    );
    expect(inP1.rows.map((row) => row.id).sort()).toEqual(["f-a", "f-c"]);
    expect(inP1.statusCounts.find((c) => c.status === "PLANNED")!.count).toBe(
      1,
    );
    const byId = await initiatives(store, read, list(["f-b"]), TODAY);
    expect(byId.rows.map((row) => row.id)).toEqual(["f-b"]);
  });

  it("sorts by priority then target by default, and by the other keys", async () => {
    const { store, scope } = w;
    const read = await scope(true);
    const ids = async (extra: object) =>
      (
        await initiatives(
          store,
          read,
          list(["s-late", "s-soon", "s-urgent", "s-none"], extra),
          TODAY,
        )
      ).rows.map((row) => row.id);
    expect(await ids({})).toEqual(["s-urgent", "s-soon", "s-late", "s-none"]);
    expect(await ids({ sort: "TARGET" })).toEqual([
      "s-soon",
      "s-late",
      "s-none",
      "s-urgent",
    ]);
    expect(await ids({ sort: "TARGET", direction: "DESC" })).toEqual([
      "s-late",
      "s-soon",
      "s-none",
      "s-urgent",
    ]);
    expect(await ids({ sort: "TITLE" })).toEqual([
      "s-none",
      "s-urgent",
      "s-soon",
      "s-late",
    ]);
    expect((await ids({ sort: "PROGRESS", direction: "DESC" }))[0]).toBe(
      "s-late",
    );
    expect((await ids({ sort: "HEALTH" }))[0]).toBe("s-late");
    expect((await ids({ sort: "OWNER" })).length).toBe(4);
  });

  it("pages by keyset and caps the page size", async () => {
    const { store, scope } = w;
    const read = await scope(true);
    const ids = ["p-a", "p-b", "p-c", "p-d", "p-e"];
    const first = await initiatives(
      store,
      read,
      list(ids, { first: 2 }),
      TODAY,
    );
    expect(first.hasMore).toBe(true);
    const second = await initiatives(
      store,
      read,
      list(ids, { first: 2, after: first.endCursor }),
      TODAY,
    );
    const third = await initiatives(
      store,
      read,
      list(ids, { first: 2, after: second.endCursor }),
      TODAY,
    );
    expect(
      [first, second, third].flatMap((page) => page.rows.map((row) => row.id)),
    ).toEqual(ids);
    expect(third.hasMore).toBe(false);
    await expect(
      initiatives(store, read, list(ids, { first: 101 }), TODAY),
    ).rejects.toMatchObject({ extensions: { code: "LIMIT_EXCEEDED" } });
  });

  it("refuses a garbage cursor and a cursor from other arguments", async () => {
    const { store, scope } = w;
    const read = await scope(true);
    const ids = ["p-a", "p-b", "p-c"];
    const page = await initiatives(store, read, list(ids, { first: 1 }), TODAY);
    for (const after of [
      "not a cursor",
      Buffer.from("[1]").toString("base64url"),
      Buffer.from("null").toString("base64url"),
      "p-a",
    ]) {
      await expect(
        initiatives(store, read, list(ids, { after }), TODAY),
      ).rejects.toMatchObject({ extensions: { code: "INVALID_INPUT" } });
    }
    await expect(
      initiatives(
        store,
        read,
        list(ids, { sort: "TITLE", after: page.endCursor }),
        TODAY,
      ),
    ).rejects.toMatchObject({ extensions: { code: "INVALID_INPUT" } });
  });

  it("resumes after the sort tuple when a row changes between pages", async () => {
    const { store, index, ticket, scope } = w;
    const read = await scope(true);
    const ids = ["m-a", "m-b", "m-c", "m-d"];
    const first = await initiatives(
      store,
      read,
      list(ids, { sort: "PROGRESS", first: 2 }),
      TODAY,
    );
    expect(first.rows.map((row) => row.id)).toEqual(["m-a", "m-b"]);
    await index.onOperations(ticket("tm", "p1", "m-b", "done"));
    const second = await initiatives(
      store,
      read,
      list(ids, { sort: "PROGRESS", first: 2, after: first.endCursor }),
      TODAY,
    );
    expect(second.rows.map((row) => row.id)).toEqual(["m-c", "m-d"]);
  });
});

describe("a ticket whose initiative isn't there", () => {
  // AC 09-19
  it("counts as No initiative in a filter and in the grouping", async () => {
    const { store, index, ticket, scope } = w;
    await index.onOperations(ticket("t-gone", "p1", "gone", "todo"));
    const read = await scope(true);
    const noInitiative = {
      version: 1,
      match: "all",
      conditions: [{ id: "c1", field: "initiative", op: "is", values: [null] }],
    };
    const query = {
      workspaceId: "w1",
      projectId: "p1",
      ordering: { field: "MANUAL" as const, direction: "ASC" as const },
      today: "2026-02-25",
      timeZone: "UTC",
    };
    const groups = await reads.ticketGroups(
      store,
      read,
      { ...query, group: "INITIATIVE", filters: [noInitiative] },
      10,
    );
    expect(groups.map((g) => [g.key, g.count])).toStrictEqual([
      ["initiative:none", 1],
    ]);
    const all = await reads.ticketGroups(
      store,
      read,
      { ...query, group: "INITIATIVE" },
      10,
    );
    expect(all.map((g) => g.key)).not.toContain("initiative:gone");
  });
});
