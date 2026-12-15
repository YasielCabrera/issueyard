// 09 "Operations": two devices add cycles offline that overlap only once
// merged. The later ADD_CYCLE fails with CycleOverlap, is listed as an
// operation that didn't apply, and every device ends with the one cycle.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountV1,
  ProjectV1,
  IssueV1,
  IssueV2,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import { Project } from "../../document-models/project/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import {
  readOperations,
  startClientPeer,
  type ClientPeer,
} from "../harness/two-reactors/index.js";

let tracker: Tracker;
let alice: TestIdentity;
let workspace: TrackerWorkspace;
let projectId: string;
const peers: ClientPeer[] = [];

type Cycle = { id: string; name: string };

async function cyclesOn(client: ClientPeer["client"]) {
  const document = await client.read.get(projectId).catch(() => null);
  return document
    ? (document.state as unknown as { global: { cycles: Cycle[] } }).global
        .cycles
    : undefined;
}

async function device(name: string) {
  const [group, drive] = await Promise.all(
    ["powerhouse/reactor-group", "powerhouse/reactor-drive"].map((type) =>
      tracker.switchboard.client.read.getDocumentModelModule(type),
    ),
  );
  const peer = await startClientPeer({
    name,
    identity: alice,
    renown: tracker.renown,
    switchboard: tracker.switchboard,
    documentModels: [
      group,
      drive,
      AccountV1,
      ProjectV1,
      IssueV1,
      IssueV2,
      ViewV1,
      WorkspaceV1,
    ],
  });
  peers.push(peer);
  const remote = await peer.attachDrive(workspace.driveId);
  const pull = () => peer.syncManager.triggerPull(remote);
  await until(
    async () => (pull(), peer.client.read.get(projectId).catch(() => null)),
    (document) => document !== null,
    30_000,
  );
  return { peer, pull };
}

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "cycles");
  projectId = await tracker.createProject(alice, workspace, "CY");
}, 120_000);

afterAll(async () => {
  for (const peer of peers) await peer.stop();
  await tracker?.stop();
});

describe("cycles added offline that overlap once merged", () => {
  // AC 09-2
  it("keep the first, fail the later with CycleOverlap, and leave one cycle everywhere", async () => {
    const owner = tracker.switchboard.client;
    const [laptop, desktop] = await Promise.all([
      device("laptop"),
      device("desktop"),
    ]);
    laptop.peer.link.online = false;
    desktop.peer.link.online = false;
    const add = (id: string, startDate: string, endDate: string) =>
      Project.actions.addCycle({
        id,
        name: id,
        startDate,
        endDate,
        at: new Date().toISOString(),
      });
    await (
      await laptop.peer.client.write.execute(projectId, "main", [
        add("sprint-a", "2026-12-14", "2026-12-27"),
      ])
    ).readable;
    await new Promise((resolve) => setTimeout(resolve, 20));
    await (
      await desktop.peer.client.write.execute(projectId, "main", [
        add("sprint-b", "2026-12-20", "2027-01-02"),
      ])
    ).readable;
    expect(await cyclesOn(laptop.peer.client)).toHaveLength(1);
    expect(await cyclesOn(desktop.peer.client)).toHaveLength(1);

    const adds = async () =>
      (await readOperations(owner, projectId)).filter(
        (operation) => operation.type === "ADD_CYCLE",
      );
    // The laptop reconnects first, so which cycle the owner meets first
    // doesn't depend on a race between the two pushes.
    laptop.peer.link.online = true;
    await until(
      async () => {
        laptop.pull();
        return adds();
      },
      (operations) => operations.length === 1,
      30_000,
    );
    desktop.peer.link.online = true;
    const merged = await until(
      async () => {
        laptop.pull();
        desktop.pull();
        return adds();
      },
      (operations) => operations.length === 2,
      30_000,
    );
    const [first, later] = merged;
    expect((first.input as { id: string }).id).toBe("sprint-a");
    expect(first.error).toBeNull();
    expect((later.input as { id: string }).id).toBe("sprint-b");
    expect(later.error).toMatch(/overlap/i);
    expect((await cyclesOn(owner))?.map((c) => c.id)).toStrictEqual([
      "sprint-a",
    ]);
    for (const { peer, pull } of [laptop, desktop]) {
      const ids = await until(
        async () => (pull(), (await cyclesOn(peer.client))?.map((c) => c.id)),
        (list) => list?.length === 1 && list[0] === "sprint-a",
        30_000,
      );
      expect(ids).toStrictEqual(["sprint-a"]);
    }
  }, 120_000);
});
