import { afterEach, describe, expect, it, vi } from "vitest";
import { fixture } from "../../../tests/harness/operations/fixtures.js";
import { setStuckDocumentLister } from "../api.js";
import {
  AGENT_KEY,
  ALICE,
  AT,
  BOB,
  BOT_ADDRESS,
  BOT_KEY,
  PROJECT,
  world,
  type World,
} from "../../../tests/harness/notifier/world.js";

vi.setConfig({ testTimeout: 60_000 });

let w: World | undefined;
afterEach(async () => {
  setStuckDocumentLister(undefined);
  await w?.close();
  w = undefined;
});

/** Per type: the ids a row sets and the keys of its payload (11 "What each type stores and opens"). */
const SHAPE: Record<string, { ids: string[]; payload: string[] }> = {
  assigned: { ids: ["ticket_id"], payload: [] },
  mentioned: { ids: ["ticket_id", "comment_id"], payload: ["in"] },
  commented: {
    ids: ["ticket_id", "comment_id"],
    payload: ["internal", "reply"],
  },
  status_changed: {
    ids: ["ticket_id"],
    payload: ["fromStatusId", "toStatusId"],
  },
  reacted: { ids: ["ticket_id", "comment_id"], payload: ["emoji"] },
  plan_ready: { ids: ["ticket_id", "plan_id"], payload: ["revision"] },
  plan_commented: {
    ids: ["ticket_id", "plan_id", "comment_id"],
    payload: ["reply"],
  },
  agent_started: { ids: ["ticket_id"], payload: ["agentId"] },
  github_conflict: { ids: ["ticket_id"], payload: ["fields"] },
  sync_error: { ids: [], payload: ["error", "repository", "repositoryId"] },
  edit_not_applied: { ids: ["ticket_id"], payload: ["error", "target"] },
  forged_operation: {
    ids: ["ticket_id"],
    payload: ["documentId", "documentType", "operationType"],
  },
  sync_stuck: {
    ids: ["ticket_id"],
    payload: ["documentId", "documentType", "since"],
  },
};

describe("what each type stores", () => {
  // AC 11-27
  it("sets the ids and payload keys of its type and no ticket title or comment text", async () => {
    w = await world();
    const bot = { address: BOT_ADDRESS, appKey: BOT_KEY };
    await w.create(ALICE, {
      title: "SECRET-TITLE",
      description: "SECRET-DESCRIPTION",
    });
    await w.ticket(
      w.actions.ticket.addAssignee({ address: BOB, at: AT }),
      ALICE,
    );
    await w.comment("c1", "SECRET-COMMENT one", BOB);
    await w.comment("c2", `SECRET-COMMENT [@Bob](mention:${BOB})`, ALICE);
    await w.ticket(
      w.actions.ticket.setStatus({
        statusId: "progress",
        sortKey: "a1",
        at: AT,
      }),
      ALICE,
    );
    await w.ticket(
      w.actions.ticket.addReaction({ id: "c1", emoji: "👍", at: AT }),
      ALICE,
    );
    await w.ticket(
      w.actions.ticket.setAgent({ agentId: "agent-1", at: AT }),
      ALICE,
      AGENT_KEY,
    );
    await w.redeliver(
      fixture({
        documentId: w.ticketId,
        documentType: "ticket-landia/ticket",
        type: "SET_CONFLICT",
        input: { fields: ["title"] },
        state: {
          ...w.ticketState(),
          github: { conflict: { fields: ["title"] } },
        },
        signer: bot,
        at: w.clock.now(),
        index: 1_000,
      }),
    );
    await w.ticket(
      w.actions.ticket.setDescription({
        description: "x",
        expectedRevisionId: "stale",
        revisionId: "r9",
        at: AT,
      }),
      BOB,
    );
    await w.ticket(
      w.actions.ticket.assignNumber({
        number: 1,
        projectId: PROJECT,
        at: AT,
      }),
      BOB,
    );
    await w.plan(
      w.actions.plan.initPlan({
        ticketId: w.ticketId,
        title: "SECRET-PLAN",
        body: "b",
        revisionId: "r1",
        at: AT,
      }),
      ALICE,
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
    await w.plan(
      w.actions.plan.addPlanComment({
        id: "pc1",
        body: "SECRET-PC",
        at: AT,
      }),
      BOB,
    );
    await w.redeliver(
      fixture({
        documentId: PROJECT,
        documentType: "ticket-landia/project",
        type: "SET_SYNC_STATUS",
        input: { repositoryId: "repo-1", lastError: "Bad credentials" },
        state: w.project,
        signer: bot,
        at: w.clock.now(),
      }),
    );
    await w.engine.syncWatch([
      { documentId: w.ticketId, since: new Date("2026-12-01T00:00:00Z") },
    ]);

    const rows = await w.rows();
    for (const [type, shape] of Object.entries(SHAPE)) {
      const row = rows.find((r) => r.type === type);
      expect(row, type).toBeDefined();
      const set = ["ticket_id", "plan_id", "comment_id"].filter(
        (id) => (row as Record<string, unknown>)[id] !== null,
      );
      if (type === "mentioned") expect(set).toContain("ticket_id");
      else expect(set.sort(), type).toEqual([...shape.ids].sort());
      expect(Object.keys(row!.payload).sort(), type).toEqual(
        [...shape.payload].sort(),
      );
    }
    expect(JSON.stringify(rows)).not.toContain("SECRET");
  });

  // AC 11-9
  it("never writes an agent as a recipient or a source of a row's address", async () => {
    w = await world();
    await w.create(ALICE);
    await w.comment("c1", "[@Claude Code](mention:agent:agent-1)", BOB);
    await w.ticket(
      w.actions.ticket.setAgent({ agentId: "agent-1", at: AT }),
      ALICE,
      AGENT_KEY,
    );
    await w.comment("c2", "agent says hi", ALICE, {});
    const members = new Set(w.workspace.members.map((m) => m.address));
    for (const row of await w.rows()) {
      expect(members.has(row.address)).toBe(true);
      expect(["agent-1", AGENT_KEY]).not.toContain(row.address);
    }
  });
});
