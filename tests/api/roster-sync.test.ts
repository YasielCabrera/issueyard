// The roster sync job on a Switchboard: a second member the bot writes into
// the members roster is admitted to the workspace drive and reads its list;
// a roster operation that member signs and syncs admits nobody.
import type { DocumentPermissionService } from "@powerhousedao/reactor-api";
import type { Action } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountV1,
  ProjectV1,
  IssueV1,
  IssueV2,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import { startClientPeer } from "../harness/two-reactors/index.js";

let tracker: Tracker;
let alice: TestIdentity;
let bob: TestIdentity;
let carol: TestIdentity;
let workspace: TrackerWorkspace;
let tables: DocumentPermissionService;

const LIST = `query ($workspaceId: PHID!) {
  listIssues(query: { workspaceId: $workspaceId, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) {
    rows { id title }
  }
}`;

const permission = (address: string) =>
  tables.getUserPermission(workspace.driveId, address.toLowerCase());

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  bob = await tracker.identity("bob");
  carol = await tracker.identity("carol");
  workspace = await tracker.createWorkspace(alice, "team");
  const projectId = await tracker.createProject(alice, workspace, "TM");
  await tracker.createIssue(workspace, projectId, "Shared issue");
  tables = (
    tracker.switchboard.handle as unknown as {
      api: { documentPermissionService: DocumentPermissionService };
    }
  ).api.documentPermissionService;
}, 120_000);

afterAll(async () => {
  await tracker?.stop();
});

describe("roster sync on a Switchboard", () => {
  // AC 04-4
  it("admits a member the bot adds, and nobody a member-signed roster operation names", async () => {
    expect(await permission(bob.address)).toBeNull();
    await tracker.addMember(workspace, bob);
    expect(await until(() => permission(bob.address), Boolean, 5_000)).toBe(
      "WRITE",
    );
    const listed = await until(
      () =>
        tracker.call<{ listIssues: { rows: { title: string }[] } }>(
          LIST,
          { workspaceId: workspace.workspaceId },
          bob,
        ),
      (result) => result.data?.listIssues.rows.length === 1,
      5_000,
    );
    expect(listed.data?.listIssues.rows).toEqual([
      expect.objectContaining({ title: "Shared issue" }),
    ]);

    // Bob's own client, with the enforcement flags off, signs ADD_MEMBER
    // for carol on the members roster.
    const group = await tracker.switchboard.client.read.getDocumentModelModule(
      "powerhouse/reactor-group",
    );
    const peer = await startClientPeer({
      name: "bob",
      identity: bob,
      renown: tracker.renown,
      switchboard: tracker.switchboard,
      documentModels: [
        group,
        AccountV1,
        ProjectV1,
        IssueV1,
        IssueV2,
        ViewV1,
        WorkspaceV1,
      ],
      featureFlags: {
        authEnforcement: false,
        authGroups: false,
        authConditions: false,
        documentDecisions: false,
      },
    });
    try {
      const remote = await peer.attachDrive(workspace.driveId);
      const roster = workspace.rosters.members;
      await until(
        async () => {
          peer.syncManager.triggerPull(remote);
          return peer.client.read.get(roster).catch(() => null);
        },
        Boolean,
        15_000,
      );
      const addMember = (
        group.actions as Record<string, (input: object) => Action>
      ).addMember;
      // Even with every flag off, a reactor checks the policy the roster
      // carries, which grants execute to the bot alone.
      const job = await peer.client.write.execute(roster, "main", [
        addMember({ address: carol.address.toLowerCase() }),
      ]);
      await expect(job.readable).rejects.toThrow(/Authorization denied/);
      peer.syncManager.triggerPull(remote);
      const stored = await tracker.switchboard.client.read.get(roster);
      expect(
        (stored.state as unknown as { global: { members: string[] } }).global
          .members,
      ).not.toContain(carol.address.toLowerCase());
    } finally {
      await peer.stop();
    }
    // A pass after the forged operation still admits nobody new.
    const dave = await tracker.identity("dave");
    await tracker.addMember(workspace, dave);
    expect(await until(() => permission(dave.address), Boolean, 5_000)).toBe(
      "WRITE",
    );
    expect(await permission(carol.address)).toBeNull();
  }, 90_000);
});
