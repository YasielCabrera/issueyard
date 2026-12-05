import { afterEach, describe, expect, it, vi } from "vitest";

vi.setConfig({ testTimeout: 30_000 });
import { fixture } from "../../../tests/harness/operations/fixtures.js";
import {
  notifierStatus,
  purgeNotifications,
  retryNotifier,
  setStuckDocumentLister,
} from "../api.js";
import { startSyncWatch } from "../factory.js";
import {
  AGENT_KEY,
  ALICE,
  AT,
  BOB,
  BOT_ADDRESS,
  BOT_KEY,
  DAVE,
  PROJECT,
  world,
  type World,
} from "../../../tests/harness/notifier/world.js";

let w: World | undefined;
afterEach(async () => {
  setStuckDocumentLister(undefined);
  await w?.close();
  w = undefined;
});

const HOUR = 60 * 60 * 1000;
const bot = { address: BOT_ADDRESS, appKey: BOT_KEY };

const syncStatus = (w: World, lastError: string | null) =>
  fixture({
    documentId: PROJECT,
    documentType: "ticket-landia/project",
    type: "SET_SYNC_STATUS",
    input: { repositoryId: "repo-1", lastError },
    state: w.project,
    signer: bot,
    at: w.clock.now(),
  });

describe("plans", () => {
  // AC 11-8
  it("tells an agent's human and the ticket's watchers when the agent marks a plan Ready", async () => {
    w = await world();
    await w.create(BOB);
    await w.plan(
      w.actions.plan.initPlan({
        ticketId: w.ticketId,
        title: "P",
        body: "b",
        revisionId: "r1",
        at: AT,
      }),
      BOB,
    );
    await w.plan(
      w.actions.plan.updatePlan({
        expectedRevision: 1,
        expectedRevisionId: "r1",
        reviewStatus: "READY",
        at: AT,
      } as never),
      ALICE,
      AGENT_KEY,
    );
    const rows = (await w.rows()).filter((r) => r.type === "plan_ready");
    expect(rows.map((r) => r.address).sort()).toEqual([ALICE, BOB].sort());
    expect(rows[0]).toMatchObject({
      actor_kind: "AGENT",
      agent_id: "agent-1",
      actor_label: "Claude Code",
    });
  });

  it("tells a plan's author about a comment, and a thread about its reply", async () => {
    w = await world();
    await w.create(ALICE);
    await w.plan(
      w.actions.plan.initPlan({
        ticketId: w.ticketId,
        title: "P",
        body: "b",
        revisionId: "r1",
        at: AT,
      }),
      ALICE,
    );
    await w.plan(
      w.actions.plan.addPlanComment({ id: "pc1", body: "hm", at: AT }),
      BOB,
    );
    await w.plan(
      w.actions.plan.addPlanComment({
        id: "pc2",
        parentId: "pc1",
        body: "ok [@Bob](mention:" + BOB + ")",
        at: AT,
      }),
      ALICE,
    );
    const rows = await w.rows();
    expect(rows.filter((r) => r.address === ALICE).map((r) => r.type)).toEqual([
      "plan_commented",
    ]);
    expect(rows.filter((r) => r.address === BOB).map((r) => r.type)).toEqual([
      "mentioned",
    ]);
    expect(rows.find((r) => r.type === "mentioned")!.payload).toEqual({
      in: "plan_comment",
    });
  });

  it("tells the author of a plan edit that lost the merge", async () => {
    w = await world();
    await w.create(ALICE);
    await w.plan(
      w.actions.plan.initPlan({
        ticketId: w.ticketId,
        title: "P",
        body: "b",
        revisionId: "r1",
        at: AT,
      }),
      ALICE,
    );
    await w.plan(
      w.actions.plan.updatePlan({
        expectedRevision: 0,
        expectedRevisionId: "old",
        title: "T",
        revisionId: "r2",
        at: AT,
      }),
      BOB,
    );
    const rows = await w.rows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      address: BOB,
      type: "edit_not_applied",
      actor_kind: "BOT",
    });
    expect(rows[0].payload).toEqual({
      target: "plan",
      error: "StaleRevision",
    });
  });
});

describe("tickets", () => {
  it("tells a description edit's author when it lost the merge", async () => {
    w = await world();
    await w.create(ALICE);
    await w.ticket(
      w.actions.ticket.setDescription({
        description: "x",
        expectedRevisionId: "stale",
        revisionId: "r2",
        at: AT,
      }),
      BOB,
    );
    const rows = await w.rows();
    expect(rows.map((r) => [r.address, r.type])).toEqual([
      [BOB, "edit_not_applied"],
    ]);
  });

  it("tells the assignees of a GitHub conflict, else the admins", async () => {
    w = await world();
    await w.create(ALICE);
    const entry = (assignees: { address: string }[]) =>
      fixture({
        documentId: w!.ticketId,
        documentType: "ticket-landia/ticket",
        type: "SET_CONFLICT",
        input: { fields: ["title"] },
        state: {
          ...w!.ticketState(),
          assignees,
          github: { conflict: { fields: ["title", "labels"] } },
        },
        signer: bot,
        at: w!.clock.now(),
      });
    await w.redeliver(entry([{ address: BOB }]));
    await w.redeliver(entry([]));
    const rows = await w.rows();
    expect(rows.map((r) => [r.address, r.type])).toEqual([
      [BOB, "github_conflict"],
      [ALICE, "github_conflict"],
    ]);
    expect(rows[0].payload).toEqual({ fields: ["title", "labels"] });
  });
});

describe("forged operations", () => {
  it("tells only owners and admins, and changes nothing else", async () => {
    w = await world();
    w.setRoster("admins", [BOB]);
    await w.create(ALICE);
    await w.ticket(
      w.actions.ticket.assignNumber({
        number: 1,
        projectId: PROJECT,
        at: AT,
      }),
      BOB,
    );
    const rows = await w.rows();
    expect(rows.map((r) => r.address).sort()).toEqual([ALICE, BOB].sort());
    expect(rows.every((r) => r.type === "forged_operation")).toBe(true);
    expect(rows[0].payload).toMatchObject({
      documentType: "ticket-landia/ticket",
      operationType: "ASSIGN_NUMBER",
    });
  });
});

describe("rosters", () => {
  const member = (address: string) => ({
    id: "dave",
    address,
    handle: "dave",
    displayName: "Dave",
    avatarUrl: null,
    githubLogin: null,
    githubUserId: null,
    autoWatch: null,
    joinedAt: AT,
  });

  it("counts only the bot's roster operations, and tells the admins of any other as forged", async () => {
    w = await world();
    (w.workspace.members as unknown[]).push(member(DAVE));
    await w.create(ALICE);
    const mention = (id: string) => w!.comment(id, "cc @dave", ALICE);
    await w.rosterOp("members", "ADD_MEMBER", DAVE, {
      address: BOB,
      appKey: "did:key:bob",
    });
    await mention("c1");
    let rows = await w.rows();
    expect(rows.map((r) => [r.address, r.type])).toEqual([
      [ALICE, "forged_operation"],
    ]);
    expect(rows[0].payload).toMatchObject({
      documentType: "powerhouse/reactor-group",
      operationType: "ADD_MEMBER",
    });
    expect(rows[0].actor_address).toBe(BOB);
    await w.rosterOp("members", "ADD_MEMBER", DAVE, {
      address: BOT_ADDRESS,
      appKey: BOT_KEY,
    });
    await mention("c2");
    rows = await w.rows();
    expect(rows.filter((r) => r.address === DAVE).map((r) => r.type)).toEqual([
      "mentioned",
    ]);
    await w.rosterOp("members", "REMOVE_MEMBER", DAVE, {
      address: BOT_ADDRESS,
      appKey: BOT_KEY,
    });
    await mention("c3");
    expect((await w.rows()).filter((r) => r.address === DAVE)).toHaveLength(1);
  });

  it("keeps a forged member out after the cached workspace has gone stale", async () => {
    w = await world();
    (w.workspace.members as unknown[]).push(member(DAVE));
    await w.create(ALICE);
    await w.rosterOp("guests", "ADD_MEMBER", DAVE, {
      address: BOB,
      appKey: "did:key:bob",
    });
    w.clock.advance(10 * 60 * 1000);
    await w.comment("c1", "cc @dave", ALICE);
    expect((await w.rows()).filter((r) => r.address === DAVE)).toEqual([]);
  });
});

describe("failed jobs", () => {
  it("keeps a failed operation for Retry, and tells admins that notifications are paused", async () => {
    w = await world();
    await w.create(ALICE);
    w.clock.advance(10 * 60 * 1000);
    w.unreadable(true);
    await w.ticket(
      w.actions.ticket.addAssignee({ address: BOB, at: AT }),
      ALICE,
    );
    expect(await w.rows()).toEqual([]);
    const status = await notifierStatus("ws-1", ALICE);
    expect(status).toMatchObject({
      paused: true,
      count: 1,
      error: "The read failed.",
    });
    expect(await notifierStatus("ws-1", BOB)).toBeNull();
    expect(await retryNotifier("ws-1", BOB)).toBeNull();
    expect(await retryNotifier("ws-1", ALICE)).toEqual({
      retried: 0,
      failed: 1,
    });
    expect((await notifierStatus("ws-1", ALICE))?.count).toBe(1);
    w.unreadable(false);
    expect(await retryNotifier("ws-1", ALICE)).toEqual({
      retried: 1,
      failed: 0,
    });
    expect((await w.rows()).map((r) => [r.address, r.type])).toEqual([
      [BOB, "assigned"],
    ]);
    expect(await notifierStatus("ws-1", ALICE)).toMatchObject({
      paused: false,
      count: 0,
    });
    expect(await w.errors()).toEqual([]);
  });

  it("shows and retries only the failed jobs of the caller's workspace", async () => {
    w = await world();
    await w.create(ALICE);
    w.clock.advance(10 * 60 * 1000);
    w.unreadable(true);
    await w.ticket(
      w.actions.ticket.addAssignee({ address: BOB, at: AT }),
      ALICE,
    );
    w.unreadable(false);
    const [own] = await w.db
      .selectFrom("notifier_errors")
      .selectAll()
      .execute();
    for (const [operation, workspace] of [
      ["other-1", "ws-2"],
      ["unknown-1", null],
    ] as const)
      await w.db
        .insertInto("notifier_errors")
        .values({ ...own, operation_id: operation, workspace_id: workspace })
        .execute();
    expect((await notifierStatus("ws-1", ALICE))?.count).toBe(1);
    expect(await retryNotifier("ws-1", ALICE)).toEqual({
      retried: 1,
      failed: 0,
    });
    expect(
      (
        await w.db
          .selectFrom("notifier_errors")
          .select("operation_id")
          .execute()
      )
        .map((row) => row.operation_id)
        .sort((a, b) => String(a).localeCompare(String(b))),
    ).toEqual(["other-1", "unknown-1"]);
  });

  it("does not let a retried operation rewind the snapshot", async () => {
    w = await world();
    await w.create(ALICE);
    w.clock.advance(10 * 60 * 1000);
    w.unreadable(true);
    await w.ticket(
      w.actions.ticket.setStatus({
        statusId: "progress",
        sortKey: "a1",
        at: AT,
      }),
      ALICE,
    );
    w.unreadable(false);
    const later = await w.ticket(
      w.actions.ticket.setStatus({ statusId: "done", sortKey: "a2", at: AT }),
      ALICE,
    );
    await retryNotifier("ws-1", ALICE);
    expect(
      await w.db
        .selectFrom("notifier_ticket")
        .select(["status_id", "head_index"])
        .executeTakeFirstOrThrow(),
    ).toEqual({ status_id: "done", head_index: later.operation.index });
  });

  it("prunes failed-job rows after 30 days", async () => {
    w = await world();
    await w.create(ALICE);
    w.clock.advance(10 * 60 * 1000);
    w.unreadable(true);
    await w.comment("c1", "x", BOB);
    expect(await w.errors()).toHaveLength(1);
    await purgeNotifications(new Date(w.clock.nowMs() + 29 * 24 * HOUR));
    expect(await w.errors()).toHaveLength(1);
    await purgeNotifications(new Date(w.clock.nowMs() + 31 * 24 * HOUR));
    expect(await w.errors()).toEqual([]);
  });
});

describe("repository sync", () => {
  // AC 11-12
  it("notifies owners and admins once, not on repeated failures, and again after a recovery", async () => {
    w = await world();
    w.setRoster("admins", [BOB]);
    await w.redeliver(syncStatus(w, "Bad credentials"));
    await w.redeliver(syncStatus(w, "Bad credentials"));
    await w.redeliver(syncStatus(w, "Still bad"));
    let rows = await w.rows();
    expect(rows.map((r) => r.address).sort()).toEqual([ALICE, BOB].sort());
    expect(
      rows.every((r) => r.type === "sync_error" && r.actor_kind === "BOT"),
    ).toBe(true);
    expect(rows[0].payload).toEqual({
      repositoryId: "repo-1",
      repository: "acme/api",
      error: "Bad credentials",
    });
    w.clock.advance(HOUR);
    await w.redeliver(syncStatus(w, null));
    w.clock.advance(25 * HOUR);
    await w.redeliver(syncStatus(w, "Rate limited"));
    rows = await w.rows();
    expect(rows).toHaveLength(4);
  });

  it("holds back a failure that follows a recovery within 24 hours", async () => {
    w = await world();
    await w.redeliver(syncStatus(w, "Bad credentials"));
    await w.redeliver(syncStatus(w, null));
    await w.redeliver(syncStatus(w, "Bad credentials"));
    expect(await w.rows()).toHaveLength(1);
  });
});

describe("the sync watch", () => {
  // AC 11-26
  it("tells each owner and admin once a day about a document stuck in ERROR for over an hour", async () => {
    w = await world();
    w.setRoster("admins", [BOB]);
    await w.create(ALICE);
    const stuck = [{ documentId: w.ticketId }];
    setStuckDocumentLister(async () => stuck);
    const stop = startSyncWatch(w.engine, w.clock);
    await w.engine.syncWatch(stuck);
    expect(await w.rows()).toEqual([]);
    w.clock.advance(2 * HOUR);
    await vi_flush();
    let rows = await w.rows();
    expect(rows.map((r) => r.address).sort()).toEqual([ALICE, BOB].sort());
    expect(rows[0]).toMatchObject({
      type: "sync_stuck",
      ticket_id: w.ticketId,
    });
    expect(rows[0].source_operation_id).toBe(
      `sync_stuck:${w.ticketId}:2026-12-01`,
    );
    w.clock.advance(HOUR);
    await vi_flush();
    expect(await w.rows()).toHaveLength(2);
    w.clock.advance(24 * HOUR);
    await vi_flush();
    rows = await w.rows();
    expect(rows).toHaveLength(4);
    expect(new Set(rows.map((r) => r.source_operation_id)).size).toBe(2);
    stop();
  });

  it("forgets a document that left ERROR", async () => {
    w = await world();
    await w.create(ALICE);
    await w.engine.syncWatch([{ documentId: w.ticketId }]);
    await w.engine.syncWatch([]);
    w.clock.advance(3 * HOUR);
    await w.engine.syncWatch([{ documentId: w.ticketId }]);
    expect(await w.rows()).toEqual([]);
  });
});

/** Lets the hourly callbacks that the test clock ran finish their database work. */
const vi_flush = async () => {
  for (let i = 0; i < 20; i += 1) await new Promise((r) => setTimeout(r, 25));
};
