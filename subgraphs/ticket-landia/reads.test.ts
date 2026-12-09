import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { GraphQLError } from "graphql";
import { afterEach, describe, expect, it } from "vitest";
import { TicketIndex, type DB } from "../../processors/ticket-index/index.js";
import { documents } from "../../tests/harness/operations/documents.js";
import { ALICE } from "../../tests/harness/operations/fixtures.js";
import * as reads from "./reads.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

const ALL = () => Promise.resolve({ kind: "all" as const });
const query = (
  extra: Partial<reads.TicketQueryInput> = {},
): reads.TicketQueryInput => ({
  workspaceId: "w1",
  projectId: "p1",
  ordering: { field: "MANUAL", direction: "ASC" },
  today: "2026-06-01",
  timeZone: "UTC",
  ...extra,
});

async function seeded(count = 5) {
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
  const ops = [
    docs.initWorkspace(),
    docs.initProject("p1", "TL"),
    docs.initProject("p2", "OPS"),
  ];
  for (let n = 1; n <= count; n += 1) {
    ops.push(docs.initTicket(`t${n}`, "p1", { title: `Ticket number ${n}` }));
    ops.push(
      docs.ticketOp(`t${n}`, "SET_SORT_KEY", (s) => (s.sortKey = `a${n}`)),
    );
    ops.push(docs.assignNumber(`t${n}`, n));
  }
  await index.onOperations(ops);
  const scope = await reads.scopeOf(store, "w1", ALICE, ALL);
  return { store, docs, index, scope };
}

const code = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return "resolved";
  } catch (error) {
    return error instanceof GraphQLError
      ? error.extensions.code
      : String(error);
  }
};

describe("index reads", () => {
  it("pages a project's tickets by keyset, each ticket once", async () => {
    const { store, scope } = await seeded(7);
    const seen: string[] = [];
    let after: string | null = null;
    for (let page = 0; page < 5; page += 1) {
      const result = await reads.listTickets(store, scope, query(), {
        first: 3,
        after,
      });
      seen.push(...result.rows.map((row) => row.key as string));
      after = result.endCursor;
      if (!result.hasMore) break;
    }
    expect(seen).toEqual([
      "TL-1",
      "TL-2",
      "TL-3",
      "TL-4",
      "TL-5",
      "TL-6",
      "TL-7",
    ]);
    expect(
      await code(
        reads.listTickets(
          store,
          scope,
          query({ ordering: { field: "TITLE", direction: "ASC" } }),
          { first: 3, after },
        ),
      ),
    ).toBe("INVALID_INPUT");
  });

  // AC 18-5
  it("answers NOT_FOUND, never FORBIDDEN, for a workspace the caller can't read", async () => {
    const { store } = await seeded(1);
    expect(
      await code(
        reads.scopeOf(
          store,
          "w1",
          "0x00000000000000000000000000000000000000ee",
          ALL,
        ),
      ),
    ).toBe("NOT_FOUND");
    expect(
      await code(
        reads.scopeOf(store, "w1", ALICE, () =>
          Promise.resolve({ kind: "none" as const }),
        ),
      ),
    ).toBe("NOT_FOUND");
  });

  it("groups by status in category order with counts, and pages one group", async () => {
    const { store, docs, index, scope } = await seeded(4);
    await index.onOperations([
      docs.ticketOp("t2", "SET_STATUS", (s) => (s.statusId = "done")),
      docs.ticketOp("t3", "SET_STATUS", (s) => (s.statusId = "backlog")),
    ]);
    const groups = await reads.ticketGroups(
      store,
      scope,
      query({ group: "STATUS" }),
      10,
    );
    expect(groups.map((g) => [g.key, g.count])).toEqual([
      ["status:backlog", 1],
      ["status:todo", 2],
      ["status:done", 1],
    ]);
    const todo = groups[1].firstPage!;
    expect(todo.rows.map((row) => row.key)).toEqual(["TL-1", "TL-4"]);
  });

  it("gives each group the first page listTickets gives it, with a cursor that continues it", async () => {
    const { store, docs, index, scope } = await seeded(9);
    const statuses = ["backlog", "done", "todo"];
    const priorities = ["HIGH", "LOW"];
    await index.onOperations(
      Array.from({ length: 9 }, (_, i) =>
        docs.ticketOp(`t${i + 1}`, "SET_STATUS", (s) => {
          s.statusId = statuses[i % 3];
          s.priority = priorities[i % 2];
          if (i % 4 === 0) s.assignees.push({ address: ALICE });
        }),
      ),
    );
    for (const extra of [
      { group: "STATUS" },
      { group: "ASSIGNEE", ordering: { field: "TITLE", direction: "DESC" } },
      { group: "PRIORITY", subGroup: "STATUS" },
    ] as const) {
      const q = query(extra);
      const groups = await reads.ticketGroups(store, scope, q, 2);
      for (const group of groups) {
        const args = {
          groupKey: group.key,
          subGroupKey: group.subKey,
          first: 2,
        };
        const expected = await reads.listTickets(store, scope, q, args);
        expect(group.firstPage).toEqual(expected);
        const next = await reads.listTickets(store, scope, q, {
          ...args,
          after: group.firstPage!.endCursor,
        });
        const all = await reads.listTickets(store, scope, q, {
          ...args,
          first: 50,
        });
        expect(next.rows).toEqual(all.rows.slice(2, 4));
      }
    }
  });

  it("matches listTickets in workspace scope, in the no-status group and with null sort values", async () => {
    const { store, docs, index, scope } = await seeded(8);
    await index.onOperations([
      docs.initTicket("t9", "p2", { title: "Ops ticket" }),
      docs.assignNumber("t9", 1),
      ...Array.from({ length: 8 }, (_, i) =>
        docs.ticketOp(`t${i + 1}`, "SET_STATUS", (s) => {
          s.statusId = i % 2 ? "todo" : "done";
          s.priority = i % 3 ? "HIGH" : "LOW";
          if (i % 3 === 1) s.dueDate = `2026-07-0${i + 1}`;
        }),
      ),
      // Deleting the statuses leaves p1's tickets in the no-status group
      // with the categories they had: COMPLETED and UNSTARTED.
      docs.projectOp("p1", "DELETE_STATUS", (s) => {
        s.statuses = s.statuses.filter(
          (status) => status.id !== "done" && status.id !== "todo",
        );
      }),
    ]);
    for (const extra of [
      { group: "STATUS" },
      { projectId: null, group: "STATUS" },
      { projectId: null, group: "STATUS", subGroup: "PRIORITY" },
      { projectId: null, group: "PRIORITY", subGroup: "STATUS" },
      { group: "PRIORITY", ordering: { field: "DUE_DATE", direction: "DESC" } },
      { group: "PRIORITY", ordering: { field: "DUE_DATE", direction: "ASC" } },
    ] as const) {
      const q = query(extra);
      const groups = await reads.ticketGroups(store, scope, q, 2);
      const counts = await reads.ticketGroups(store, scope, q, 0);
      expect(groups.map((g) => [g.key, g.subKey, g.count])).toEqual(
        counts.map((g) => [g.key, g.subKey, g.count]),
      );
      for (const group of groups) {
        const args = {
          groupKey: group.key,
          subGroupKey: group.subKey,
          first: 2,
        };
        const expected = await reads.listTickets(store, scope, q, args);
        expect(group.firstPage).toEqual(expected);
        const next = await reads.listTickets(store, scope, q, {
          ...args,
          after: group.firstPage!.endCursor,
        });
        const all = await reads.listTickets(store, scope, q, {
          ...args,
          first: 50,
        });
        expect(next.rows).toEqual(all.rows.slice(2, 4));
      }
    }
    const none = await reads.ticketGroups(
      store,
      scope,
      query({ group: "STATUS" }),
      8,
    );
    expect(none.map((g) => [g.key, g.count])).toEqual([["status:none", 8]]);
    expect(none[0].firstPage!.rows.map((row) => row.statusCategory)).toEqual([
      ...Array<string>(4).fill("UNSTARTED"),
      ...Array<string>(4).fill("COMPLETED"),
    ]);
  });

  it("applies a filter set and refuses arguments over their limits", async () => {
    const { store, docs, index, scope } = await seeded(3);
    await index.onOperations([
      docs.ticketOp("t2", "SET_PRIORITY", (s) => (s.priority = "HIGH")),
      docs.ticketOp("t3", "ADD_ASSIGNEE", (s) =>
        s.assignees.push({ address: ALICE }),
      ),
    ]);
    const filtered = await reads.listTickets(
      store,
      scope,
      query({
        filters: [
          {
            version: 1,
            match: "any",
            conditions: [
              { id: "c1", field: "priority", op: "is", values: ["HIGH"] },
              { id: "c2", field: "assignee", op: "is", values: ["me"] },
            ],
          },
        ],
      }),
      { first: 50 },
    );
    expect(filtered.rows.map((row) => row.key)).toEqual(["TL-2", "TL-3"]);
    const unassigned = await reads.listTickets(
      store,
      scope,
      query({
        filters: [
          {
            version: 1,
            match: "all",
            conditions: [
              { id: "c", field: "assignee", op: "is", values: [null] },
            ],
          },
        ],
      }),
      { first: 50 },
    );
    expect(unassigned.rows.map((row) => row.key)).toEqual(["TL-1", "TL-2"]);
    expect(
      await code(reads.listTickets(store, scope, query(), { first: 501 })),
    ).toBe("LIMIT_EXCEEDED");
    expect(
      await code(
        reads.ticketsByIds(
          store,
          scope,
          Array.from({ length: 501 }, (_, i) => `x${i}`),
        ),
      ),
    ).toBe("LIMIT_EXCEEDED");
    expect(
      await code(
        reads.searchTickets(store, scope, {
          text: "x".repeat(201),
          includeArchived: false,
          first: 5,
        }),
      ),
    ).toBe("LIMIT_EXCEEDED");
    expect(
      await code(
        reads.listTickets(
          store,
          scope,
          query({ group: "STATUS", subGroup: "STATUS" }),
          { first: 5 },
        ),
      ),
    ).toBe("INVALID_INPUT");
  });

  // AC 18-17
  it("resolves current, moved and deleted keys from ticket_keys, and the keeper of a duplicate", async () => {
    const { store, docs, index, scope } = await seeded(3);
    await index.onOperations([
      docs.ticketOp("t2", "MOVE_TO_PROJECT", (s) => {
        s.formerNumbers.push({ projectId: "p1", number: 2, reason: "MOVED" });
        s.projectId = "p2";
        s.number = null;
      }),
      docs.assignNumber("t2", 1),
      docs.deleteTicket("t3"),
      docs.initTicket("dup", "p1"),
      docs.assignNumber("dup", 1),
    ]);
    expect(await reads.resolveRef(store, scope, "tl-1")).toMatchObject({
      kind: "TICKET",
      ticketId: "t1",
      key: "TL-1",
    });
    expect(await reads.resolveRef(store, scope, "TL-2")).toMatchObject({
      kind: "MOVED",
      ticketId: "t2",
      key: "OPS-1",
    });
    expect(await reads.resolveRef(store, scope, "TL-3")).toMatchObject({
      kind: "DELETED",
    });
    expect(await reads.resolveRef(store, scope, "TL-9")).toEqual({
      kind: "NOT_FOUND",
    });
    expect(await reads.resolveRef(store, scope, "TL-·t1")).toMatchObject({
      kind: "TICKET",
      ticketId: "t1",
    });
    expect(await reads.resolveRef(store, scope, "t2")).toMatchObject({
      kind: "TICKET",
      key: "OPS-1",
    });
  });

  it("resolves a provisional key whose document id holds - and _, as base64url ids do", async () => {
    const { store, docs, index, scope } = await seeded(1);
    await index.onOperations([
      docs.initTicket("a_b-cdef", "p1"),
      docs.initTicket("axb-cdef", "p1"),
    ]);
    for (const ref of ["TL-·a_b-", "tl-·A_B-C"])
      expect(await reads.resolveRef(store, scope, ref)).toMatchObject({
        kind: "TICKET",
        ticketId: "a_b-cdef",
      });
  });

  it("searches by prefix with marked titles, and serves children, relations, counts and the first sort key", async () => {
    const { store, docs, index, scope } = await seeded(3);
    await index.onOperations([
      docs.ticketOp("t1", "SET_TITLE", (s) => (s.title = "Fix login redirect")),
      docs.ticketOp("t2", "SET_PARENT", (s) => (s.parentId = "t1")),
      docs.ticketOp("t3", "ADD_RELATION", (s) =>
        s.relations.push({
          id: "r1",
          kind: "BLOCKS",
          targetTicketId: "t1",
          createdAt: "2026-01-01T00:00:00Z",
        }),
      ),
    ]);
    const hits = await reads.searchTickets(store, scope, {
      text: "log",
      includeArchived: false,
      first: 5,
    });
    expect(hits.map((hit) => hit.titleMarked)).toEqual([
      "Fix login redirect",
    ]);
    const byKey = await reads.searchTickets(store, scope, {
      text: "tl-1",
      includeArchived: false,
      first: 5,
    });
    expect(byKey.map((hit) => hit.row.id)).toEqual(["t1"]);
    const [child] = await reads.ticketChildren(store, scope, ["t1"], false);
    expect(child).toMatchObject({
      id: "t2",
      parentChain: [{ id: "t1", key: "TL-1" }],
    });
    const [parent] = await reads.ticketsByIds(store, scope, ["t1"]);
    expect(parent).toMatchObject({
      childCount: 1,
      childDoneCount: 0,
      relationCount: 1,
      blocked: true,
    });
    expect(await reads.ticketRelations(store, scope, ["t1"])).toMatchObject([
      { id: "r1", kind: "BLOCKS", source: { id: "t3" }, target: { id: "t1" } },
    ]);
    expect(await reads.ticketCounts(store, scope, "p1")).toEqual({
      byStatus: [{ id: "todo", count: 3 }],
      byLabel: [],
    });
    expect(await reads.firstSortKey(store, scope, "p1", "todo")).toBe("a1");
  });

  it("feeds changes after a cursor and resets a pruned one", async () => {
    const { store, docs, index, scope } = await seeded(1);
    const start = await reads.newestCursor(store, scope);
    await index.onOperations([
      docs.ticketOp("t1", "SET_TITLE", (s) => (s.title = "Renamed")),
    ]);
    const batch = await reads.changesAfter(store, scope, start);
    expect(batch).toMatchObject({
      reset: false,
      changes: [{ kind: "TICKET", id: "t1", projectId: "p1" }],
    });
    await store
      .deleteFrom("index_changes")
      .where("seq", "<=", batch.cursor)
      .execute();
    await index.onOperations([
      docs.ticketOp("t1", "SET_TITLE", (s) => (s.title = "Again")),
    ]);
    expect((await reads.changesAfter(store, scope, "1")).reset).toBe(true);
  });

  // AC 18-7
  it("names the argument and its limit, and rate-limits the 11th listTicketIds in a minute", async () => {
    const { store, scope } = await seeded(1);
    const extensions = async (promise: Promise<unknown>) => {
      try {
        await promise;
        return null;
      } catch (error) {
        return (error as GraphQLError).extensions;
      }
    };
    expect(
      await extensions(
        reads.listTickets(store, scope, query(), { first: 10000 }),
      ),
    ).toEqual({
      code: "LIMIT_EXCEEDED",
      argument: "first",
      limit: 500,
    });
    expect(
      await extensions(
        reads.ticketsByIds(
          store,
          scope,
          Array.from({ length: 501 }, (_, i) => `x${i}`),
        ),
      ),
    ).toMatchObject({
      argument: "ids",
      limit: 500,
    });
    expect(
      await extensions(
        reads.searchTickets(store, scope, {
          text: "x".repeat(201),
          includeArchived: false,
          first: 5,
        }),
      ),
    ).toMatchObject({ argument: "text", limit: 200 });
    const viewerScope = {
      ...scope,
      viewer: "0x00000000000000000000000000000000000000c1",
    };
    for (let call = 0; call < 10; call += 1)
      await reads.listTicketIds(store, viewerScope, query(), 10);
    const limited = await extensions(
      reads.listTicketIds(store, viewerScope, query(), 10),
    );
    expect(limited).toMatchObject({ code: "RATE_LIMITED" });
    expect((limited as { retryAfter: number }).retryAfter).toBeGreaterThan(0);
  });

  // AC 18-8
  it("pages a group to the end once per ticket that stays in it while others leave and join", async () => {
    const { store, docs, index, scope } = await seeded(6);
    const page = (after: string | null) =>
      reads.listTickets(store, scope, query({ group: "STATUS" }), {
        groupKey: "status:todo",
        first: 2,
        after,
      });
    const first = await page(null);
    await index.onOperations([
      docs.ticketOp("t3", "SET_STATUS", (s) => (s.statusId = "done")),
      docs.ticketOp("t1", "SET_STATUS", (s) => (s.statusId = "done")),
    ]);
    const second = await page(first.endCursor);
    const third = await page(second.endCursor);
    const keys = [...first.rows, ...second.rows, ...third.rows].map(
      (row) => row.key,
    );
    expect(keys).toEqual(["TL-1", "TL-2", "TL-4", "TL-5", "TL-6"]);
    expect(third.hasMore).toBe(false);
  });

  // AC 02-9
  it("opens a ticket moved from A to B and back by each of its three keys", async () => {
    const { store, docs, index, scope } = await seeded(1);
    const move = (to: string, from: string, number: number) =>
      docs.ticketOp("t1", "MOVE_TO_PROJECT", (s) => {
        s.formerNumbers.push({ projectId: from, number, reason: "MOVED" });
        s.projectId = to;
        s.number = null;
      });
    await index.onOperations([
      move("p2", "p1", 1),
      docs.assignNumber("t1", 1),
      move("p1", "p2", 1),
      docs.assignNumber("t1", 2),
    ]);
    const states = await store
      .selectFrom("ticket_keys")
      .select(["number", "state"])
      .orderBy("assigned_at")
      .execute();
    expect(states.map((row) => row.state).sort()).toEqual([
      "ACTIVE",
      "MOVED_OUT",
      "MOVED_OUT",
    ]);
    for (const ref of ["TL-1", "OPS-1", "TL-2"])
      expect(await reads.resolveRef(store, scope, ref)).toMatchObject({
        ticketId: "t1",
        key: "TL-2",
      });
  });

  // AC 06-1
  it("lists the non-archived tickets of every project in workspace scope", async () => {
    const { store, docs, index, scope } = await seeded(2);
    await index.onOperations([
      docs.initTicket("other", "p2"),
      docs.ticketOp(
        "t2",
        "ARCHIVE",
        (s) => (s.archivedAt = "2026-02-01T00:00:00.000Z"),
      ),
    ]);
    const all = await reads.listTickets(
      store,
      scope,
      query({ projectId: null }),
      { first: 50 },
    );
    expect(all.rows.map((row) => row.id).sort()).toEqual(["other", "t1"]);
  });

  // AC 06-9
  it("keeps unassigned tickets in Assignee is not Bob, and matches me or nobody", async () => {
    const bob = "0x00000000000000000000000000000000000000b2";
    const { store, docs, index, scope } = await seeded(3);
    await index.onOperations([
      docs.ticketOp("t1", "ADD_ASSIGNEE", (s) =>
        s.assignees.push({ address: bob }),
      ),
      docs.ticketOp("t2", "ADD_ASSIGNEE", (s) =>
        s.assignees.push({ address: ALICE }),
      ),
    ]);
    const keys = async (op: "is" | "is_not", values: (string | null)[]) =>
      (
        await reads.listTickets(
          store,
          scope,
          query({
            filters: [
              {
                version: 1,
                match: "all",
                conditions: [{ id: "c", field: "assignee", op, values }],
              },
            ],
          }),
          { first: 50 },
        )
      ).rows.map((row) => row.key);
    expect(await keys("is_not", [bob])).toEqual(["TL-2", "TL-3"]);
    expect(await keys("is", ["me", null])).toEqual(["TL-2", "TL-3"]);
  });

  // AC 06-19
  it("ranks a title match above a comment-only match and marks the snippet", async () => {
    const { store, docs, index, scope } = await seeded(2);
    await index.onOperations([
      docs.ticketOp("t1", "ADD_COMMENT", (s) =>
        s.comments.push({
          id: "c1",
          body: "the deploy failed again",
          deletedAt: null,
        }),
      ),
      docs.ticketOp("t2", "SET_TITLE", (s) => (s.title = "Deploy pipeline")),
    ]);
    const hits = await reads.searchTickets(store, scope, {
      text: "deploy",
      includeArchived: false,
      first: 5,
    });
    expect(hits.map((hit) => hit.row.key)).toEqual(["TL-2", "TL-1"]);
    expect(hits[1]).toMatchObject({
      snippetSource: "COMMENT",
      snippet: "the \uE000deploy\uE001 failed again",
    });
  });

  // AC 14-17
  it("refuses listTickets(first: 10000) and the 61st searchTickets in a minute", async () => {
    const { store, scope } = await seeded(1);
    expect(
      await code(reads.listTickets(store, scope, query(), { first: 10000 })),
    ).toBe("LIMIT_EXCEEDED");
    const searcher = {
      ...scope,
      viewer: "0x00000000000000000000000000000000000000c2",
    };
    for (let call = 0; call < 60; call += 1)
      await reads.searchTickets(store, searcher, {
        text: "ticket",
        includeArchived: false,
        first: 1,
      });
    expect(
      await code(
        reads.searchTickets(store, searcher, {
          text: "ticket",
          includeArchived: false,
          first: 1,
        }),
      ),
    ).toBe("RATE_LIMITED");
  });
});
