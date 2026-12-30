// 03 "Issue": `createdBy` and `createdAt` on INIT_ISSUE are overrides for
// the bot's imports. A member who sends them gets neither: the index and
// the activity show the signer as the creator and the operation's time as
// the creation time. The member creates the issue on their own device and
// it syncs to the owner.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { testWallet, type TestIdentity } from "../harness/renown/index.js";
import {
  createIssueOn,
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import { trackerDevice } from "../harness/tracker/peer.js";
import {
  readOperations,
  type ClientPeer,
} from "../harness/two-reactors/index.js";

let tracker: Tracker;
let alice: TestIdentity;
let bob: TestIdentity;
let workspace: TrackerWorkspace;
let projectId: string;
const peers: ClientPeer[] = [];

const LIST = `query ($w: PHID!, $p: PHID) {
  listIssues(query: { workspaceId: $w, projectId: $p, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) {
    rows { id createdBy createdByKind createdAt }
  }
}`;

const ACTIVITY = `query ($w: PHID!, $i: PHID!) {
  planActivity(workspaceId: $w, issueId: $i, first: 50) { rows { type actor { kind address } at } }
}`;

type Row = {
  id: string;
  createdBy: string | null;
  createdByKind: string;
  createdAt: string;
};

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  bob = await tracker.identity("bob");
  workspace = await tracker.createWorkspace(alice, "authors");
  projectId = await tracker.createProject(alice, workspace, "AU");
  await tracker.addMember(workspace, bob);
}, 120_000);

afterAll(async () => {
  for (const peer of peers) await peer.stop();
  await tracker?.stop();
});

describe("a member's INIT_ISSUE with creator overrides", () => {
  // AC 03-7
  it("shows the signer and the operation time in the index and the activity", async () => {
    const owner = tracker.switchboard.client;
    const { peer, pull } = await trackerDevice(
      tracker,
      peers,
      workspace.driveId,
      "bob-laptop",
      bob,
    );
    type Statuses = { statuses: { id: string; category: string }[] };
    const statuses = await until(
      async () => {
        pull();
        const project = await peer.client.read.get(projectId).catch(() => null);
        return (
          (project?.state as unknown as { global?: Statuses } | undefined)
            ?.global?.statuses ?? []
        );
      },
      (list) => list.length > 0,
      30_000,
    );
    const todo = statuses.find((status) => status.category === "UNSTARTED")!;

    const someoneElse = testWallet("carol").address.toLowerCase();
    const issueId = await createIssueOn(peer.client, workspace, {
      projectId,
      title: "Claimed as someone else's",
      statusId: todo.id,
      createdBy: { address: someoneElse, appKey: null, label: null },
      createdAt: "2020-01-01T00:00:00.000Z",
    });

    const row = await until(
      async () => {
        pull();
        const listed = await tracker.call<{ listIssues: { rows: Row[] } }>(
          LIST,
          { w: workspace.workspaceId, p: projectId },
          alice,
        );
        return listed.data?.listIssues.rows.find((r) => r.id === issueId);
      },
      Boolean,
      30_000,
    );
    const init = (await readOperations(owner, issueId)).find(
      (operation) => operation.type === "INIT_ISSUE",
    )!;
    const signer = bob.address.toLowerCase();
    expect(init.signerAddress).toBe(signer);
    const operationTime = new Date(init.timestampUtcMs).toISOString();
    expect(row).toMatchObject({
      createdBy: signer,
      createdByKind: "HUMAN",
    });
    expect(new Date(row!.createdAt).toISOString()).toBe(operationTime);

    // The activity's creation entry: the signer, at the operation's time.
    type Entry = {
      type: string;
      actor: { kind: string; address: string | null };
      at: string;
    };
    const created = await until(
      async () => {
        const activity = await tracker.call<{
          planActivity: { rows: Entry[] };
        }>(ACTIVITY, { w: workspace.workspaceId, i: issueId }, alice);
        return activity.data?.planActivity.rows.find(
          (entry) => entry.type === "issue_created",
        );
      },
      Boolean,
      30_000,
    );
    expect(created).toMatchObject({
      actor: { address: signer, kind: "HUMAN" },
    });
    expect(new Date(created!.at).toISOString()).toBe(operationTime);
  }, 180_000);
});
