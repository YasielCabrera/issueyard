// 05 "Sub-issues": two devices, each offline, set parents that close a
// loop neither could see. When both sync, the owner's automation clears the
// parent of the issue whose SET_PARENT is the later one, with reason LOOP,
// and the index's activity names why.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Issue } from "../../document-models/issue/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import { trackerDevice } from "../harness/tracker/peer.js";
import {
  readOperations,
  stateOf,
  type ClientPeer,
} from "../harness/two-reactors/index.js";

let tracker: Tracker;
let alice: TestIdentity;
let workspace: TrackerWorkspace;
let projectId: string;
const peers: ClientPeer[] = [];

const ACTIVITY = `query ($w: PHID!, $i: PHID!) {
  planActivity(workspaceId: $w, issueId: $i, first: 50) { rows { type actor { kind } summary } }
}`;

const device = (name: string) =>
  trackerDevice(tracker, peers, workspace.driveId, name, alice);

type Parent = { parentId: string | null };
const parentOn = async (client: ClientPeer["client"], id: string) =>
  (await stateOf<Parent>(client, id))?.parentId;

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "loops");
  projectId = await tracker.createProject(alice, workspace, "LP");
}, 120_000);

afterAll(async () => {
  for (const peer of peers) await peer.stop();
  await tracker?.stop();
});

describe("a parent loop made offline", () => {
  // AC 05-8
  it("ends with the later SET_PARENT's parent cleared by the bot and an activity entry saying why", async () => {
    const a = await tracker.createIssue(workspace, projectId, "Issue A");
    const b = await tracker.createIssue(workspace, projectId, "Issue B");
    const laptop = await device("laptop");
    const desktop = await device("desktop");
    for (const { peer, pull } of [laptop, desktop])
      for (const id of [a, b])
        await until(
          async () => (pull(), parentOn(peer.client, id)),
          (parent) => parent === null,
          30_000,
        );

    laptop.peer.link.online = false;
    desktop.peer.link.online = false;
    const set = async (peer: ClientPeer, id: string, parentId: string) =>
      (
        await peer.client.write.execute(id, "main", [
          Issue.actions.setParent({
            parentId,
            at: new Date().toISOString(),
          }),
        ])
      ).readable;
    await set(laptop.peer, a, b);
    // A later timestamp for the desktop's operation.
    await new Promise((resolve) => setTimeout(resolve, 20));
    await set(desktop.peer, b, a);
    expect(await parentOn(laptop.peer.client, a)).toBe(b);
    expect(await parentOn(desktop.peer.client, b)).toBe(a);

    laptop.peer.link.online = true;
    desktop.peer.link.online = true;
    const owner = tracker.switchboard.client;
    const bot = workspace.botAddress.toLowerCase();
    const botParentChanges = async (id: string) =>
      (await readOperations(owner, id)).filter(
        (operation) =>
          operation.type === "SET_PARENT" && operation.signerAddress === bot,
      );
    // The operation lands in the log before the document state shows it, so
    // wait for both.
    await until(
      async () => {
        laptop.pull();
        desktop.pull();
        return {
          changes: await botParentChanges(b),
          parent: await parentOn(owner, b),
        };
      },
      ({ changes, parent }) => changes.length > 0 && parent === null,
      30_000,
    );
    expect(await parentOn(owner, a)).toBe(b);
    expect(await parentOn(owner, b)).toBeNull();

    // The clearing operation is the bot's, with the reason, on B only.
    const cleared = await botParentChanges(b);
    expect(cleared).toHaveLength(1);
    expect(cleared[0].input).toMatchObject({ parentId: null, reason: "LOOP" });
    expect(cleared[0].error).toBeNull();
    expect(await botParentChanges(a)).toEqual([]);

    // Both devices end with the owner's tree.
    for (const { peer, pull } of [laptop, desktop])
      expect(
        await until(
          async () => (pull(), parentOn(peer.client, b)),
          (parent) => parent === null,
          30_000,
        ),
      ).toBeNull();
    expect(await parentOn(laptop.peer.client, a)).toBe(b);

    // The index's activity entry for B names the rule.
    type Entry = {
      type: string;
      actor: { kind: string };
      summary: { reason?: string };
    };
    const entries = await until(
      async () => {
        const activity = await tracker.call<{
          planActivity: { rows: Entry[] };
        }>(ACTIVITY, { w: workspace.workspaceId, i: b }, alice);
        return (activity.data?.planActivity.rows ?? []).filter(
          (entry) => entry.type === "set_parent",
        );
      },
      (rows) => rows.some((entry) => entry.summary.reason === "LOOP"),
      30_000,
    );
    // The newest comes first.
    expect(entries[0]).toMatchObject({
      actor: { kind: "BOT" },
      summary: {
        changes: [{ field: "parentId", from: a, to: null }],
        reason: "LOOP",
      },
    });
  }, 180_000);
});
