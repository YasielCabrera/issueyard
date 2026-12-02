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
    const todo = groups[1].firstPage as { rows: { key: string }[] };
    expect(todo.rows.map((row) => row.key)).toEqual(["TL-1", "TL-4"]);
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
});
