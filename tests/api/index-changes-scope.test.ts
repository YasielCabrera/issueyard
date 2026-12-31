// What an indexChanges subscriber is sent, by what it can read: a member
// gets a batch for an issue of the workspace drive and nothing for an issue
// of a restricted project, which lives in a drive the member has no row on
// (02 "Drives"). An address in ADMINS reads that drive, which shows the
// change was indexed and only withheld.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LIST_ISSUES } from "../harness/graphql.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  restrictedProject,
  type RestrictedProject,
} from "../harness/restricted/index.js";
import {
  batchOf,
  CHANGES,
  openSubscriptions,
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

let tracker: Tracker;
let alice: TestIdentity;
let bob: TestIdentity;
let workspace: TrackerWorkspace;
let open: string;
let restricted: RestrictedProject;

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  bob = await tracker.identity("bob");
  workspace = await tracker.createWorkspace(alice, "scoped");
  open = await tracker.createProject(alice, workspace, "OPEN");
  await tracker.addMember(workspace, bob);
  restricted = await restrictedProject(tracker, workspace);
  // Bob reads the workspace once roster sync has given him its drive.
  await until(
    () =>
      tracker.call(LIST_ISSUES, { workspaceId: workspace.workspaceId }, bob),
    (result) => result.errors.length === 0,
    10_000,
  );
}, 120_000);

afterAll(async () => {
  await tracker?.stop();
});

describe("indexChanges by what the subscriber reads", () => {
  // AC 18-9
  it("sends a member a batch for an issue it reads and none for an issue of a restricted project", async () => {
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

      const hidden = await tracker.createIssue(
        { ...workspace, driveId: restricted.driveId },
        restricted.projectId,
        "Rotate the signing key",
      );
      // The admin's batch proves the restricted issue was indexed and fed.
      const seen = await admin.next(
        (m) =>
          m.id === "a" &&
          !!batchOf(m)?.changes.some((change) => change.id === hidden),
      );
      expect(batchOf(seen)?.changes).toContainEqual({
        kind: "ISSUE",
        id: hidden,
        projectId: restricted.projectId,
      });

      const visible = await tracker.createIssue(
        workspace,
        open,
        "Fix the login page",
      );
      // A project update can precede the issue's batch. Keep those messages
      // for the same restricted-content assertions as the matching batch.
      const batch = await member.next(
        (m) =>
          m.id === "m" &&
          !!batchOf(m)?.changes.some((change) => change.id === visible),
      );
      expect(batchOf(batch)).toMatchObject({ reset: false });
      expect(batchOf(batch)?.changes).toContainEqual({
        kind: "ISSUE",
        id: visible,
        projectId: open,
      });
      // No batch, before or with the visible one, names the restricted
      // issue or its project.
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
});
