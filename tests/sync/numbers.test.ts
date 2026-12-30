// The allocator and the index across two reactors: the owner's Switchboard
// with the project package, and Connect-shaped client peers of the owner's
// account. An issue created on a device cut off from the owner gets its
// number when it syncs; a device that receives an issue only after a move
// also gets its old number.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Issue } from "../../document-models/issue/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  createIssueOn,
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import { trackerDevice } from "../harness/tracker/peer.js";
import type { ClientPeer } from "../harness/two-reactors/index.js";

let tracker: Tracker;
let alice: TestIdentity;
let workspace: TrackerWorkspace;
let iy: string;
let ops: string;
const peers: ClientPeer[] = [];

type IssueState = {
  projectId: string;
  number: number | null;
  formerNumbers: { projectId: string; number: number; reason: string }[];
};

const device = (name: string) =>
  trackerDevice(tracker, peers, workspace.driveId, name, alice);

async function stateOn(peer: ClientPeer, id: string) {
  const document = await peer.client.read.get(id).catch(() => null);
  return document
    ? ((document.state as unknown as { global: IssueState }).global ?? null)
    : null;
}

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "devices");
  iy = await tracker.createProject(alice, workspace, "IY");
  ops = await tracker.createProject(alice, workspace, "OPS");
}, 120_000);

afterAll(async () => {
  for (const peer of peers) await peer.stop();
  await tracker?.stop();
});

describe("numbers across devices", () => {
  let issueId = "";

  it("numbers an issue created on a device offline from the owner once it syncs", async () => {
    const { peer, pull } = await device("laptop");
    type Statuses = { statuses: { id: string; category: string }[] };
    const statuses = await until(
      async () => {
        pull();
        const project = await peer.client.read.get(iy).catch(() => null);
        return (
          (project?.state as unknown as { global?: Statuses } | undefined)
            ?.global?.statuses ?? []
        );
      },
      (list) => list.length > 0,
      20_000,
    );
    const todo = statuses.find((status) => status.category === "UNSTARTED")!;

    peer.link.online = false;
    issueId = await createIssueOn(peer.client, workspace, {
      projectId: iy,
      title: "Written on a plane",
      statusId: todo.id,
    });
    expect((await stateOn(peer, issueId))?.number).toBeNull();
    expect(
      await tracker.switchboard.client.read.get(issueId).catch(() => null),
    ).toBeNull();

    peer.link.online = true;
    const numbered = await until(
      async () => {
        pull();
        return (await stateOn(peer, issueId))?.number ?? null;
      },
      (number) => number !== null,
      30_000,
    );
    expect(numbered).toBe(1);
  }, 90_000);

  // AC 05-33
  it("gives a moved issue its old number too on a device that got it only after the move", async () => {
    const opsTodo = (
      (await tracker.switchboard.client.read.get(ops)).state as unknown as {
        global: { statuses: { id: string; category: string }[] };
      }
    ).global.statuses.find((status) => status.category === "UNSTARTED")!;
    const moved = await tracker.switchboard.client.write.execute(
      issueId,
      "main",
      [
        Issue.actions.moveToProject({
          projectId: ops,
          statusId: opsTodo.id,
          labelIds: [],
          at: new Date().toISOString(),
        }),
      ],
    );
    await moved.readable;
    const owner = await until(
      async () =>
        (
          (await tracker.switchboard.client.read.get(issueId))
            .state as unknown as { global: IssueState }
        ).global,
      (state) => state.number !== null,
      15_000,
    );
    expect(owner.formerNumbers).toEqual([
      { projectId: iy, number: 1, reason: "MOVED" },
    ]);
    expect(owner).toMatchObject({ projectId: ops, number: 1 });

    const { peer, pull } = await device("phone");
    const received = await until(
      async () => {
        pull();
        return stateOn(peer, issueId);
      },
      (state) => state?.number === 1 && state.projectId === ops,
      30_000,
    );
    expect(received?.formerNumbers).toEqual([
      { projectId: iy, number: 1, reason: "MOVED" },
    ]);
  }, 90_000);
});
