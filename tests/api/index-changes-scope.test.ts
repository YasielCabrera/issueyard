// What an indexChanges subscriber is sent, by what it can read: a member
// gets a batch for a ticket of the workspace drive and nothing for a ticket
// of a restricted project, which lives in a drive the member has no row on
// (02 "Drives"). An address in ADMINS reads that drive, which shows the
// change was indexed and only withheld.
import type { DocumentPermissionService } from "@powerhousedao/reactor-api";
import { generateId } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Project } from "../../document-models/project/index.js";
import { projectPolicy } from "../../document-models/project/policy.js";
import { STATUSES } from "../harness/operations/documents.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  openSubscriptions,
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
  type WsMessage,
} from "../harness/tracker/index.js";

const CHANGES = `subscription ($workspaceId: PHID!, $cursor: String) {
  indexChanges(workspaceId: $workspaceId, cursor: $cursor) {
    cursor reset changes { kind id projectId }
  }
}`;

const LIST = `query ($workspaceId: PHID!) {
  listTickets(query: { workspaceId: $workspaceId, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) {
    rows { id }
  }
}`;

type Batch = {
  cursor: string;
  reset: boolean;
  changes: { kind: string; id: string; projectId: string | null }[];
};

const batchOf = (message: WsMessage) =>
  (message.payload?.data as { indexChanges?: Batch } | undefined)?.indexChanges;

let tracker: Tracker;
let alice: TestIdentity;
let bob: TestIdentity;
let workspace: TrackerWorkspace;
let open: string;
let restricted: { driveId: string; projectId: string };

/** A restricted project in its own drive, written by the bot, with no row for members. */
async function restrictedProject(): Promise<{
  driveId: string;
  projectId: string;
}> {
  const client = tracker.switchboard.client;
  const tables = (
    tracker.switchboard.handle as unknown as {
      api: { documentPermissionService: DocumentPermissionService };
    }
  ).api.documentPermissionService;
  const slug = `restricted-${generateId().slice(0, 8)}`;
  const drive = await client.write.drives.create({
    global: { name: "Restricted" },
    slug,
  });
  await drive.readable;
  const driveId = drive.documentId;
  await tables.setDocumentProtection(driveId, true);
  const policy = projectPolicy(workspace.rosters, workspace.botAddress);
  const project = await client.read.newDocument("ticket-landia/project", {
    initialState: { auth: policy },
  });
  (project.state as { auth?: unknown }).auth = policy;
  const added = await client.write.drives.addFile(driveId, project);
  await added.readable;
  const projectId = added.documentId;
  const statuses = STATUSES.map((status) => ({ ...status, id: generateId() }));
  const job = await client.write.execute(projectId, "main", [
    Project.actions.initProject({
      workspaceId: workspace.workspaceId,
      key: "SEC",
      name: "Security",
      restricted: true,
      rosterId: null,
      statuses,
      features: {
        cycles: false,
        initiatives: true,
        estimates: false,
        subTickets: true,
      },
      automation: {
        agentStartedStatusId: null,
        prOpenedStatusId: null,
        prMergedStatusId: null,
        autoArchive: { completedDays: 28, canceledDays: 7 },
        completeParentWhenChildrenDone: false,
        closeChildrenWhenParentCloses: false,
      },
      at: new Date().toISOString(),
    } as never),
  ]);
  await job.readable;
  return { driveId, projectId };
}

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  bob = await tracker.identity("bob");
  workspace = await tracker.createWorkspace(alice, "scoped");
  open = await tracker.createProject(alice, workspace, "OPEN");
  await tracker.addMember(workspace, bob);
  restricted = await restrictedProject();
  // Bob reads the workspace once roster sync has given him its drive.
  await until(
    () => tracker.call(LIST, { workspaceId: workspace.workspaceId }, bob),
    (result) => result.errors.length === 0,
    10_000,
  );
}, 120_000);

afterAll(async () => {
  await tracker?.stop();
});

describe("indexChanges by what the subscriber reads", () => {
  // AC 18-9
  it("sends a member a batch for a ticket it reads and none for a ticket of a restricted project", async () => {
    const member = await openSubscriptions(tracker.switchboard.url, bob);
    const admin = await openSubscriptions(tracker.switchboard.url, alice);
    try {
      member.subscribe("m", CHANGES, {
        workspaceId: workspace.workspaceId,
        cursor: null,
      });
      admin.subscribe("a", CHANGES, {
        workspaceId: workspace.workspaceId,
        cursor: null,
      });
      // Both start at the newest change; let the scope check finish first.
      await new Promise((resolve) => setTimeout(resolve, 500));

      const hidden = await tracker.createTicket(
        { ...workspace, driveId: restricted.driveId },
        restricted.projectId,
        "Rotate the signing key",
      );
      // The admin's batch proves the restricted ticket was indexed and fed.
      const seen = await admin.next(
        (m) =>
          m.id === "a" &&
          !!batchOf(m)?.changes.some((change) => change.id === hidden),
      );
      expect(batchOf(seen)?.changes).toContainEqual({
        kind: "TICKET",
        id: hidden,
        projectId: restricted.projectId,
      });

      const visible = await tracker.createTicket(
        workspace,
        open,
        "Fix the login page",
      );
      const batch = await member.next((m) => m.id === "m" && m.type === "next");
      expect(batchOf(batch)).toMatchObject({ reset: false });
      expect(batchOf(batch)?.changes).toContainEqual({
        kind: "TICKET",
        id: visible,
        projectId: open,
      });
      // No batch, before or with the visible one, names the restricted
      // ticket or its project.
      for (const message of [batch, ...member.messages]) {
        const ids = (batchOf(message)?.changes ?? []).flatMap((change) => [
          change.id,
          change.projectId,
        ]);
        expect(ids).not.toContain(hidden);
        expect(ids).not.toContain(restricted.projectId);
      }
    } finally {
      member.close();
      admin.close();
    }
  }, 60_000);

  // AC 18-9
  it("refuses a member's second indexChanges on one connection", async () => {
    const connection = await openSubscriptions(tracker.switchboard.url, bob);
    try {
      const variables = { workspaceId: workspace.workspaceId, cursor: "0" };
      connection.subscribe("first", CHANGES, variables);
      expect((await connection.next((m) => m.id === "first")).type).toBe(
        "next",
      );
      connection.subscribe("second", CHANGES, variables);
      const refused = await connection.next((m) => m.id === "second");
      expect(JSON.stringify(refused.payload)).toContain("LIMIT_EXCEEDED");
    } finally {
      connection.close();
    }
  }, 30_000);
});
