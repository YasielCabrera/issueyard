import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { OperationWithContext } from "document-model";
import { sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";
import { ticketPolicy } from "../../document-models/ticket/policy.js";
import {
  ALICE,
  ALICE_KEY,
  BOT_ADDRESS,
} from "../../tests/harness/operations/fixtures.js";
import {
  ROSTERS,
  documents,
} from "../../tests/harness/operations/documents.js";
import { TicketIndex } from "./processor.js";
import type { DB } from "./schema.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

async function openIndex(
  docs: ReturnType<typeof documents>,
  drives = ["drive-w1"],
) {
  db = createTestRelationalDb();
  const namespace = TicketIndex.getNamespace("any");
  const store = await db.createNamespace<DB>(namespace);
  const instances = drives.map(
    (drive) => new TicketIndex(namespace, {}, store, drive, docs.resolver),
  );
  for (const instance of instances) await instance.initAndUpgrade();
  const deliver = async (...entries: OperationWithContext[]) => {
    for (const instance of instances) await instance.onOperations(entries);
  };
  return { store, deliver };
}

async function counts(store: Awaited<ReturnType<typeof openIndex>>["store"]) {
  const tables = [
    "workspaces",
    "members",
    "projects",
    "statuses",
    "tickets",
    "ticket_keys",
    "ticket_assignees",
    "ticket_labels",
    "ticket_relations",
    "ticket_search_text",
    "status_history",
    "activity",
  ] as const;
  const result: Record<string, number> = {};
  for (const table of tables) {
    const row = await store
      .selectFrom(table)
      .select((eb) => eb.fn.countAll<number>().as("n"))
      .executeTakeFirstOrThrow();
    result[table] = Number(row.n);
  }
  return result;
}

describe("ticket-index", () => {
  it("writes one row per index table for a ticket that three drives' instances all receive, twice", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs, ["d1", "d2", "d3"]);
    const operations = [
      docs.initWorkspace(),
      docs.initProject("p1", "TL"),
      docs.initTicket("t1", "p1"),
      docs.ticketOp(
        "t1",
        "ADD_ASSIGNEE",
        (s) => s.assignees.push({ address: ALICE }),
        {
          input: { address: ALICE },
        },
      ),
      docs.assignNumber("t1", 1),
    ];
    await deliver(...operations);
    await deliver(...operations);
    expect(await counts(store)).toEqual({
      workspaces: 1,
      members: 1,
      projects: 1,
      statuses: 6,
      tickets: 1,
      ticket_keys: 1,
      ticket_assignees: 1,
      ticket_labels: 0,
      ticket_relations: 0,
      ticket_search_text: 1,
      status_history: 1,
      activity: 2,
    });
    const ticket = await store
      .selectFrom("tickets")
      .select([
        "key",
        "number",
        "drive_id",
        "status_category",
        "created_by",
        "created_by_kind",
      ])
      .executeTakeFirstOrThrow();
    expect(ticket).toEqual({
      key: "TL-1",
      number: 1,
      drive_id: "drive-w1",
      status_category: "UNSTARTED",
      created_by: ALICE,
      created_by_kind: "HUMAN",
    });
  });

  it("writes one row per index table when three drives' instances receive the same operations at the same time", async () => {
    const docs = documents();
    const drives = ["d1", "d2", "d3"];
    db = createTestRelationalDb();
    const namespace = TicketIndex.getNamespace("any");
    const store = await db.createNamespace<DB>(namespace);
    const instances = drives.map(
      (drive) => new TicketIndex(namespace, {}, store, drive, docs.resolver),
    );
    for (const instance of instances) await instance.initAndUpgrade();
    const operations = [
      docs.initWorkspace(),
      docs.initProject("p1", "TL"),
      docs.initTicket("t1", "p1"),
    ];
    await Promise.all(
      instances.map((instance) => instance.onOperations(operations)),
    );
    const errors = await store
      .selectFrom("index_errors")
      .select("error")
      .execute();
    expect(errors).toEqual([]);
    expect((await counts(store)).statuses).toBe(6);
    expect((await counts(store)).tickets).toBe(1);
  });

  it("shows the signer and the operation time for a member's INIT_TICKET with creator overrides", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(
      docs.initWorkspace(),
      docs.initProject("p1", "TL"),
      docs.initTicket("t1", "p1", {
        at: "2026-03-03T10:00:00.000Z",
        createdBy: {
          address: "0x00000000000000000000000000000000000000ff",
          appKey: "did:key:x",
        },
        createdAt: "2020-01-01T00:00:00.000Z",
      }),
    );
    const ticket = await store
      .selectFrom("tickets")
      .select(["created_by", "created_by_kind", "created_at"])
      .executeTakeFirstOrThrow();
    expect(ticket.created_by).toBe(ALICE);
    expect(ticket.created_by_kind).toBe("HUMAN");
    expect(new Date(ticket.created_at).toISOString()).toBe(
      "2026-03-03T10:00:00.000Z",
    );
    const activity = await store
      .selectFrom("activity")
      .select(["type", "actor_address", "actor_kind", "at"])
      .executeTakeFirstOrThrow();
    expect(activity).toMatchObject({
      type: "ticket_created",
      actor_address: ALICE,
      actor_kind: "HUMAN",
    });
    expect(new Date(activity.at).toISOString()).toBe(
      "2026-03-03T10:00:00.000Z",
    );
  });

  it("keeps an ACTIVE key, the MOVED_OUT key of a move, and a DELETED key after deletion", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(
      docs.initWorkspace(),
      docs.initProject("pa", "TL"),
      docs.initProject("pb", "OPS"),
      docs.initTicket("t1", "pa"),
      docs.assignNumber("t1", 42),
      docs.ticketOp(
        "t1",
        "MOVE_TO_PROJECT",
        (s) => {
          s.formerNumbers.push({
            projectId: "pa",
            number: 42,
            reason: "MOVED",
          });
          s.projectId = "pb";
          s.number = null;
        },
        { input: { projectId: "pb" } },
      ),
      docs.assignNumber("t1", 7),
    );
    const keys = () =>
      store
        .selectFrom("ticket_keys")
        .select(["project_id", "number", "state"])
        .orderBy("project_id")
        .execute();
    expect(await keys()).toEqual([
      { project_id: "pa", number: 42, state: "MOVED_OUT" },
      { project_id: "pb", number: 7, state: "ACTIVE" },
    ]);
    const activity = await store
      .selectFrom("activity")
      .select(["type", "summary"])
      .where("type", "=", "move_to_project")
      .executeTakeFirstOrThrow();
    expect(activity.summary).toEqual({
      fromProjectId: "pa",
      fromNumber: 42,
      toProjectId: "pb",
    });

    await deliver(docs.deleteTicket("t1"));
    expect(await keys()).toEqual([
      { project_id: "pa", number: 42, state: "DELETED" },
      { project_id: "pb", number: 7, state: "DELETED" },
    ]);
    expect((await counts(store)).tickets).toBe(0);
    expect((await counts(store)).activity).toBe(0);
  });

  it("records status stretches, previous values in activity, and skips operations stored with an error", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(
      docs.initWorkspace(),
      docs.initProject("p1", "TL"),
      docs.initTicket("t1", "p1", { title: "Old" }),
      docs.ticketOp("t1", "SET_TITLE", (s) => (s.title = "New"), {
        input: { title: "New" },
      }),
      docs.ticketOp("t1", "SET_STATUS", (s) => (s.statusId = "done"), {
        input: { statusId: "done" },
      }),
      docs.ticketOp("t1", "SET_PRIORITY", () => undefined, {
        input: { priority: "HIGH" },
        error: "StaleRevision",
      }),
      docs.ticketOp("t1", "SET_SORT_KEY", (s) => (s.sortKey = "b0"), {
        input: { sortKey: "b0" },
      }),
    );
    const history = await store
      .selectFrom("status_history")
      .select(["status_id", "category", "left_at"])
      .orderBy("entered_at")
      .execute();
    expect(
      history.map((h) => [h.status_id, h.category, h.left_at === null]),
    ).toEqual([
      ["todo", "UNSTARTED", false],
      ["done", "COMPLETED", true],
    ]);
    const activity = await store
      .selectFrom("activity")
      .select(["type", "summary"])
      .orderBy("at")
      .execute();
    expect(activity).toEqual([
      { type: "ticket_created", summary: { projectId: "p1" } },
      {
        type: "set_title",
        summary: { changes: [{ field: "title", from: "Old", to: "New" }] },
      },
      { type: "set_status", summary: { from: "todo", to: "done" } },
    ]);
  });

  // AC 04-18
  it("quarantines a ticket created with another policy or with a creator, and lists the template one", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    const template = ticketPolicy(ROSTERS, BOT_ADDRESS);
    await deliver(
      docs.initWorkspace(),
      docs.initProject("p1", "TL"),
      docs.initTicket("other", "p1", {
        policy: { grants: template.grants.slice(1) },
      }),
      docs.initTicket("creator", "p1", {
        policy: { grants: template.grants, creator: { address: ALICE } },
      }),
      docs.initTicket("listed", "p1"),
    );
    const listed = await store.selectFrom("tickets").select("id").execute();
    expect(listed).toEqual([{ id: "listed" }]);
    const flags = await store
      .selectFrom("document_flags")
      .select(["document_id", "reason", "signer_address", "signer_app_key"])
      .orderBy("document_id")
      .execute();
    expect(flags).toEqual([
      {
        document_id: "creator",
        reason: "OFF_TEMPLATE",
        signer_address: ALICE,
        signer_app_key: ALICE_KEY,
      },
      {
        document_id: "other",
        reason: "OFF_TEMPLATE",
        signer_address: ALICE,
        signer_app_key: ALICE_KEY,
      },
    ]);
    const searchable = await store
      .selectFrom("ticket_search_text")
      .select("ticket_id")
      .execute();
    expect(searchable).toEqual([{ ticket_id: "listed" }]);
  });

  it("marks a document that holds a bot-only operation signed by a member, with either app key", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(
      docs.initWorkspace(),
      docs.initProject("p1", "TL"),
      docs.initTicket("t1", "p1"),
      docs.initTicket("t2", "p1"),
      docs.ticketOp("t1", "ASSIGN_NUMBER", (s) => (s.number = 5), {
        input: { number: 5, projectId: "p1" },
        signer: { address: ALICE, appKey: ALICE_KEY },
      }),
      docs.ticketOp("t2", "ASSIGN_NUMBER", (s) => (s.number = 6), {
        input: { number: 6, projectId: "p1" },
        signer: { address: BOT_ADDRESS, appKey: "did:key:not-the-bot" },
      }),
    );
    const flags = await store
      .selectFrom("document_flags")
      .select(["document_id", "reason"])
      .orderBy("document_id")
      .execute();
    expect(flags).toEqual([
      { document_id: "t1", reason: "FORGED_OPERATION" },
      { document_id: "t2", reason: "FORGED_OPERATION" },
    ]);
  });

  it("records an operation it can't index instead of throwing", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(docs.initTicket("t1", "missing-project"));
    const errors = await store
      .selectFrom("index_errors")
      .select(["document_id", "error"])
      .execute();
    expect(errors).toEqual([
      {
        document_id: "t1",
        error: "The project missing-project isn't indexed yet.",
      },
    ]);
  });

  it("updates ticket keys and categories when the project's key or a status category changes", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    await deliver(
      docs.initWorkspace(),
      docs.initProject("p1", "TL"),
      docs.initTicket("t1", "p1"),
      docs.assignNumber("t1", 3),
      docs.projectOp("p1", "SET_PROJECT_KEY", (s) => (s.key = "WEB")),
      docs.projectOp("p1", "UPDATE_STATUS", (s) => {
        s.statuses[1].category = "STARTED";
      }),
    );
    const ticket = await store
      .selectFrom("tickets")
      .select(["key", "status_category"])
      .executeTakeFirstOrThrow();
    expect(ticket).toEqual({ key: "WEB-3", status_category: "STARTED" });
  });
});

describe("planner statistics", () => {
  it("analyzes its tables after 500 operations, as autovacuum would on Postgres", async () => {
    const docs = documents();
    const { store, deliver } = await openIndex(docs);
    // The test database holds this namespace only.
    const analyzed = async () =>
      (
        await sql<{
          n: number;
        }>`select count(*)::int as n from pg_stats where tablename = 'tickets'`.execute(
          store,
        )
      ).rows[0].n;
    await deliver(docs.initWorkspace(), docs.initProject("p1", "TL"));
    const tickets = Array.from({ length: 249 }, (_, n) =>
      docs.initTicket(`t${n}`, "p1", { title: `Ticket ${n}` }),
    );
    await deliver(...tickets);
    expect(await analyzed()).toBe(0);
    await deliver(
      ...Array.from({ length: 249 }, (_, n) =>
        docs.assignNumber(`t${n}`, n + 1),
      ),
    );
    expect(await analyzed()).toBeGreaterThan(0);
  });
});
