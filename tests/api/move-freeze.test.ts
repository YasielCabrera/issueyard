/** @module-tag slow */
// The desktop's side of a workspace move (02 "Moving a workspace to a cloud
// home", steps 2 and the cancel): `FREEZE` stops the numbering of the
// workspace and survives a restart, `CANCEL` resumes it and numbers what
// waited, and nobody but an owner of the workspace gets either. The move
// across two Switchboards runs in tests/topology/move.test.ts.
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Workspace } from "../../document-models/workspace/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import { freshDataDir } from "../harness/switchboard/index.js";
import {
  startTracker,
  until,
  type GraphQLResult,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

const MOVE = `mutation ($workspaceId: PHID!, $phase: MovePhase!, $peerUrl: URL!) {
  moveWorkspace(workspaceId: $workspaceId, phase: $phase, peerUrl: $peerUrl) { phase pendingOperations }
}`;
const LIST = `query ($workspaceId: PHID!, $projectId: PHID) {
  listTickets(query: { workspaceId: $workspaceId, projectId: $projectId, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) {
    rows { id key }
  }
}`;
const CLOUD = "https://home.test";

const dataDir = freshDataDir("move-freeze");
let tracker: Tracker;
let alice: TestIdentity;
let bob: TestIdentity;
let carol: TestIdentity;
let mallory: TestIdentity;
let team: TrackerWorkspace;
let projectId: string;

const code = (result: GraphQLResult) =>
  result.errors[0]?.extensions?.code as string | undefined;

const phase = (caller: TestIdentity, phase: string, peerUrl = CLOUD) =>
  tracker.call(MOVE, { workspaceId: team.workspaceId, phase, peerUrl }, caller);

const rows = async () =>
  (
    await tracker.call<{
      listTickets: { rows: { id: string; key: string | null }[] };
    }>(LIST, { workspaceId: team.workspaceId, projectId }, alice)
  ).data?.listTickets.rows ?? [];

const keysOf = async () =>
  (await rows())
    .map((row) => row.key)
    .filter((key): key is string => !!key)
    .sort((a, b) => a.localeCompare(b));

async function identities() {
  [alice, bob, carol, mallory] = await Promise.all(
    ["alice", "bob", "carol", "mallory"].map((name) => tracker.identity(name)),
  );
}

beforeAll(async () => {
  tracker = await startTracker({ dataDir, keepData: true });
  await identities();
  team = await tracker.createWorkspace(alice, "own");
  projectId = await tracker.createProject(alice, team, "MV");
  await tracker.addMember(team, bob, "members");
  await tracker.addMember(team, carol, "admins");
  await tracker.createTicket(team, projectId, "before the move");
  await until(keysOf, (keys) => keys.length === 1, 15_000);
}, 180_000);

afterAll(async () => {
  await tracker?.stop();
  rmSync(dataDir, { recursive: true, force: true });
});

describe("who may move a workspace", () => {
  it("refuses FREEZE and CANCEL to members, admins and outsiders", async () => {
    for (const [caller, expected] of [
      [bob, "FORBIDDEN"],
      [carol, "FORBIDDEN"],
      [mallory, "NOT_FOUND"],
    ] as const)
      for (const name of ["FREEZE", "CANCEL"]) {
        expect(code(await phase(caller, name))).toBe(expected);
      }
    expect(await keysOf()).toEqual(["MV-1"]);
  });

  it("refuses a peer that isn't https or on this computer, and this Switchboard itself", async () => {
    expect(code(await phase(alice, "FREEZE", "http://example.com"))).toBe(
      "INVALID_INPUT",
    );
    expect(code(await phase(alice, "FREEZE", tracker.switchboard.url))).toBe(
      "INVALID_INPUT",
    );
  });

  it("refuses FINALIZE on the desktop until SET_SWITCHBOARD names the new Switchboard", async () => {
    expect(code(await phase(alice, "FINALIZE"))).toBe("MOVE_NOT_READY");
  });
});

describe("the freeze", () => {
  // AC 02-11
  it("stops numbering while frozen, across a restart, and CANCEL numbers what waited", async () => {
    expect((await phase(alice, "FREEZE")).errors).toEqual([]);
    expect((await phase(alice, "FREEZE")).errors).toEqual([]);

    await tracker.createTicket(team, projectId, "during the freeze");
    await until(rows, (found) => found.length === 2, 15_000);
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(await keysOf()).toEqual(["MV-1"]);

    await tracker.stop();
    tracker = await startTracker({ dataDir, keepData: true });
    await identities();
    await tracker.createTicket(team, projectId, "after a restart");
    await until(rows, (found) => found.length === 3, 15_000);
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(await keysOf()).toEqual(["MV-1"]);

    const cancelled = await phase(alice, "CANCEL");
    expect(cancelled.errors).toEqual([]);
    expect(await until(keysOf, (keys) => keys.length === 3, 15_000)).toEqual([
      "MV-1",
      "MV-2",
      "MV-3",
    ]);

    await tracker.createTicket(team, projectId, "resumed");
    expect(await until(keysOf, (keys) => keys.length === 4, 15_000)).toContain(
      "MV-4",
    );
    expect((await phase(alice, "CANCEL")).errors).toEqual([]);
  }, 180_000);

  // AC 02-11, AC 04-16
  it("refuses CANCEL once SET_SWITCHBOARD has named another Switchboard", async () => {
    expect((await phase(alice, "FREEZE")).errors).toEqual([]);
    const write = await tracker.switchboard.client.write.execute(
      team.workspaceId,
      "main",
      [
        Workspace.actions.setSwitchboard({
          switchboard: {
            address: "0xc10dd00000000000000000000000000000000001",
            appKey: "did:key:cloud",
            url: CLOUD,
          },
          at: new Date().toISOString(),
        }),
      ],
    );
    await write.readable;
    expect(code(await phase(alice, "CANCEL"))).toBe("MOVE_FINAL");
  }, 60_000);
});
