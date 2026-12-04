import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, describe, expect, it } from "vitest";
import { TicketIndex, type DB } from "../../processors/ticket-index/index.js";
import { documents } from "../../tests/harness/operations/documents.js";
import {
  ALICE,
  BOT_ADDRESS,
  BOT_KEY,
} from "../../tests/harness/operations/fixtures.js";
import * as plans from "./plans.js";
import * as reads from "./reads.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

const ALL = () => Promise.resolve({ kind: "all" as const });
const REF = "attachment://v1:abc123";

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
    docs.initTicket("t1", "p1"),
    docs.assignNumber("t1", 42),
    docs.ticketOp("t1", "ADD_ATTACHMENT", (s) =>
      (s.attachments as unknown[]).push({ id: "a1", ref: REF, name: "x.png" }),
    ),
  ]);
  const scope = await reads.scopeOf(store, "w1", ALICE, ALL);
  return { store, docs, index, scope };
}

const at = (minute: number) =>
  new Date(Date.UTC(2026, 0, 2, 0, minute)).toISOString();

describe("plan index rows and reads", () => {
  it("keeps a revision per content change, a row per event and the open comment counts", async () => {
    const { store, docs, index, scope } = await seeded();
    const update = (
      change: Parameters<typeof docs.planOp>[2],
      input: Record<string, unknown>,
      minute: number,
      error?: string,
    ) =>
      docs.planOp("p-1", "UPDATE_PLAN", change, {
        input: { expectedRevision: 1, expectedRevisionId: "x", ...input },
        at: at(minute),
        error,
      });
    const content =
      (body: string) => (s: { body: string; revision: number }) => {
        s.body = body;
        s.revision += 1;
      };
    await index.onOperations([
      docs.initPlan("p-1", "t1", { title: "Ship", body: "one", at: at(0) }),
      docs.planOp("p-1", "ASSIGN_PLAN_NUMBER", (s) => (s.number = 1), {
        input: { number: 1 },
        signer: { address: BOT_ADDRESS, appKey: BOT_KEY },
        at: at(0),
      }),
      update(content("two"), { body: "two" }, 1),
      update(content(`two ![x](${REF})`), { body: "three" }, 3),
      update(() => undefined, { body: "lost" }, 4, "StaleRevision"),
      update((s) => (s.reviewStatus = "READY"), { reviewStatus: "READY" }, 10),
      docs.planOp(
        "p-1",
        "ADD_PLAN_COMMENT",
        (s) =>
          s.comments.push(
            { id: "c1", parentId: null, deletedAt: null, resolvedAt: null },
            { id: "c2", parentId: null, deletedAt: null, resolvedAt: null },
          ),
        { input: { id: "c1", body: "Hm" }, at: at(11) },
      ),
      update(
        (s) => {
          s.comments[0].resolvedAt = at(12);
          s.body = "one";
          s.revision += 1;
        },
        { body: "one", restoredFromRevision: 1, resolveCommentIds: ["c1"] },
        12,
      ),
    ]);

    const [row] = await plans.ticketPlans(store, scope, {
      ticketId: "t1",
      includeArchived: false,
    });
    expect(row).toMatchObject({
      number: 1,
      reviewStatus: "READY",
      revision: 4,
      openCommentCount: 1,
      attachmentIds: [],
    });
    const ticket = await store
      .selectFrom("tickets")
      .select(["open_plan_comment_count"])
      .where("id", "=", "t1")
      .executeTakeFirstOrThrow();
    expect(ticket.open_plan_comment_count).toBe(1);

    const revisions = await plans.planRevisions(store, scope, {
      planId: "p-1",
      withBody: true,
      first: 50,
    });
    expect(
      revisions.rows.map((r) => [r.revision, r.body, r.restoredFrom]),
    ).toEqual([
      [4, "one", 1],
      [3, `two ![x](${REF})`, null],
      [2, "two", null],
      [1, "one", null],
    ]);
    expect(revisions.rows[2]).toMatchObject({ charsAdded: 3, charsRemoved: 3 });

    const activity = await plans.planActivity(store, scope, {
      planId: "p-1",
      first: 50,
    });
    expect(activity.rows.map((r) => r.type).reverse()).toEqual([
      "plan_created",
      "plan_edited",
      "plan_edit_failed",
      "plan_review_status_changed",
      "plan_comments_resolved",
      "plan_revision_restored",
    ]);
    expect(activity.rows.every((r) => r.family === "PLAN")).toBe(true);
    expect(activity.rows.every((r) => r.planNumber === 1)).toBe(true);
  });

  it("records the attachments a body uses and drops every row of a deleted plan", async () => {
    const { store, docs, index, scope } = await seeded();
    await index.onOperations([
      docs.initPlan("p-1", "t1", { body: `See ![shot](${REF})` }),
    ]);
    const [row] = await plans.ticketPlans(store, scope, {
      ticketId: "t1",
      includeArchived: true,
    });
    expect(row.attachmentIds).toEqual(["a1"]);

    await index.onOperations([
      docs.deletePlan("p-1"),
      docs.ticketOp("t1", "UNREGISTER_PLAN", () => undefined, {
        input: { planId: "p-1", number: 1 },
        signer: { address: BOT_ADDRESS, appKey: BOT_KEY },
      }),
    ]);
    expect(
      await plans.ticketPlans(store, scope, {
        ticketId: "t1",
        includeArchived: true,
      }),
    ).toEqual([]);
    const left = await store
      .selectFrom("plan_attachments")
      .selectAll()
      .execute();
    expect(left).toEqual([]);
    const activity = await plans.planActivity(store, scope, {
      ticketId: "t1",
      first: 50,
    });
    expect(
      activity.rows
        .filter((r) => r.family === "PLAN")
        .map((r) => [r.type, r.planId]),
    ).toEqual([["plan_deleted", "p-1"]]);
  });

  it("resolves plan refs through the ticket's current, moved and provisional keys", async () => {
    const { store, docs, index, scope } = await seeded();
    await index.onOperations([
      docs.initPlan("plan-abc", "t1"),
      docs.planOp("plan-abc", "ASSIGN_PLAN_NUMBER", (s) => (s.number = 2), {
        input: { number: 2 },
        signer: { address: BOT_ADDRESS, appKey: BOT_KEY },
      }),
    ]);
    const plan = { kind: "PLAN", ticketId: "t1", planId: "plan-abc" };
    for (const ref of ["TL-42/P2", "tl-42/p2", "TL-42/P·plan", "plan-abc"])
      expect(await reads.resolveRef(store, scope, ref), ref).toMatchObject(
        plan,
      );
    expect(await reads.resolveRef(store, scope, "TL-42/P3")).toEqual({
      kind: "NOT_FOUND",
    });
  });
});
