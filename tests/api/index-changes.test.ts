// The indexChanges subscription over graphql-ws at /graphql/subscriptions,
// as Connect opens it, and indexStatus.total.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { graphqlIndexApi } from "../../ui/lib/index-api.js";
import type { ChangeBatch } from "../../ui/lib/index-api.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  openSubscriptions,
  startTracker,
  type Tracker,
  type TrackerWorkspace,
  type WsMessage,
} from "../harness/tracker/index.js";

let tracker: Tracker;
let alice: TestIdentity;
let workspace: TrackerWorkspace;
let projectId: string;

const CHANGES = `subscription ($workspaceId: PHID!, $cursor: String) {
  indexChanges(workspaceId: $workspaceId, cursor: $cursor) {
    cursor reset changes { kind id projectId }
  }
}`;

type Batch = {
  cursor: string;
  reset: boolean;
  changes: { kind: string; id: string; projectId: string | null }[];
};

const batchOf = (message: WsMessage) =>
  (message.payload?.data as { indexChanges: Batch } | undefined)?.indexChanges;

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "live");
  projectId = await tracker.createProject(alice, workspace, "LV");
}, 120_000);

afterAll(async () => {
  await tracker?.stop();
});

describe("indexChanges", () => {
  // AC 02-7
  it("delivers a ticket change made on the owner to a subscriber within 2 seconds", async () => {
    const connection = await openSubscriptions(tracker.switchboard.url, alice);
    try {
      connection.subscribe("1", CHANGES, {
        workspaceId: workspace.workspaceId,
        cursor: null,
      });
      // The subscription starts at the newest change; give it a moment to.
      await new Promise((resolve) => setTimeout(resolve, 300));
      const started = Date.now();
      const ticketId = await tracker.createTicket(
        workspace,
        projectId,
        "Seen live",
      );
      const event = await connection.next(
        (m) =>
          m.id === "1" &&
          m.type === "next" &&
          !!batchOf(m)?.changes.some((c) => c.id === ticketId),
        2_000,
      );
      expect(Date.now() - started).toBeLessThanOrEqual(2_000);
      expect(batchOf(event)).toMatchObject({
        reset: false,
        changes: expect.arrayContaining([
          { kind: "TICKET", id: ticketId, projectId },
        ]) as unknown,
      });
    } finally {
      connection.close();
    }
  }, 30_000);

  // AC 02-7
  it("delivers a ticket change to Connect's own change feed over the socket", async () => {
    // A minute's poll interval: only the socket can deliver within 2 seconds,
    // and only the socket names the changed ticket (a poll reports a reset).
    const api = graphqlIndexApi({
      origin: tracker.switchboard.url,
      token: () => alice.bearerToken(),
      pollMs: 60_000,
    });
    const batches: ChangeBatch[] = [];
    const stop = api.watchChanges(
      { workspaceId: workspace.workspaceId },
      (batch) => batches.push(batch),
    );
    try {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const started = Date.now();
      const ticketId = await tracker.createTicket(
        workspace,
        projectId,
        "Seen by Connect",
      );
      await expect
        .poll(
          () =>
            batches.some((batch) =>
              batch.changes.some((change) => change.id === ticketId),
            ),
          { timeout: 2_000, interval: 20 },
        )
        .toBe(true);
      expect(Date.now() - started).toBeLessThanOrEqual(2_000);
    } finally {
      stop();
    }
  }, 30_000);

  it("refuses a second indexChanges on one connection, and allows one on another", async () => {
    const first = await openSubscriptions(tracker.switchboard.url, alice);
    const second = await openSubscriptions(tracker.switchboard.url, alice);
    try {
      const variables = { workspaceId: workspace.workspaceId, cursor: "0" };
      first.subscribe("a", CHANGES, variables);
      await first.next((m) => m.id === "a" && m.type === "next");
      first.subscribe("b", CHANGES, variables);
      const refused = await first.next(
        (m) => m.id === "b" && (m.type === "error" || m.type === "next"),
      );
      const errors =
        refused.type === "error"
          ? (refused.payload as unknown as WsMessage["payload"][])
          : refused.payload?.errors;
      expect(JSON.stringify(errors)).toContain("LIMIT_EXCEEDED");

      second.subscribe("c", CHANGES, variables);
      const allowed = await second.next((m) => m.id === "c");
      expect(allowed.type).toBe("next");
      expect(batchOf(allowed)?.changes.length).toBeGreaterThan(0);

      // Completing the first frees its connection for a new one.
      first.complete("a");
      await new Promise((resolve) => setTimeout(resolve, 200));
      first.subscribe("d", CHANGES, variables);
      expect((await first.next((m) => m.id === "d")).type).toBe("next");
    } finally {
      first.close();
      second.close();
    }
  }, 30_000);
});

describe("indexStatus", () => {
  it("counts the ticket file nodes of the workspace's drives as its total", async () => {
    const status = await tracker.call<{
      indexStatus: { total: number; indexed: number; state: string };
    }>(
      `query ($w: PHID!) { indexStatus(workspaceId: $w) { total indexed state } }`,
      { w: workspace.workspaceId },
      alice,
    );
    expect(status.errors).toEqual([]);
    const tickets = (
      await tracker.switchboard.client.read.drives.listNodes(workspace.driveId)
    ).results.filter(
      (node) =>
        (node as { documentType?: string }).documentType ===
        "ticket-landia/ticket",
    ).length;
    expect(tickets).toBeGreaterThan(0);
    expect(status.data!.indexStatus.total).toBe(tickets);
    expect(status.data!.indexStatus.indexed).toBe(tickets);
  }, 30_000);

  it("frees the connection as soon as a client completes its subscription", async () => {
    const connection = await openSubscriptions(tracker.switchboard.url, alice);
    try {
      const variables = { workspaceId: workspace.workspaceId, cursor: "0" };
      connection.subscribe("e", CHANGES, variables);
      await connection.next((m) => m.id === "e" && m.type === "next");
      // The subscription now waits for the index's next wake-up, which
      // nothing here causes; the complete must not wait for it.
      await new Promise((resolve) => setTimeout(resolve, 100));
      const started = Date.now();
      connection.complete("e");
      connection.subscribe("f", CHANGES, variables);
      const next = await connection.next((m) => m.id === "f");
      expect(next.type).toBe("next");
      expect(Date.now() - started).toBeLessThan(2_000);
    } finally {
      connection.close();
    }
  }, 30_000);
});
