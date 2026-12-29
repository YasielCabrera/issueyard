/** @module-tag slow */
// The desktop's side of a workspace move (02 "Moving a workspace to a cloud
// home", steps 2, 3 and the cancel): `FREEZE` carries the drives to the cloud,
// stops the numbering of the workspace and survives a restart, `CANCEL` stops
// the carrying, resumes the numbering and numbers what waited, and nobody but
// the owner the desktop is signed in as gets either. The cloud is a hosted
// Switchboard in this process with the document models only: two Switchboards
// in one process share the processors' modules, and with them the host's
// identity, so the cloud's own phases run in tests/topology/move.test.ts.
import type { HostPlugin } from "@powerhousedao/host-core";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Workspace } from "../../document-models/workspace/index.js";
import {
  RenownDouble,
  testWallet,
  type TestIdentity,
} from "../harness/renown/index.js";
import {
  freshDataDir,
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../harness/switchboard/index.js";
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
  listIssues(query: { workspaceId: $workspaceId, projectId: $projectId, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) {
    rows { id key }
  }
}`;
const REPLICA_PLUGIN = "./hosts/desktop/plugins/replica-reactor.js";

const dataDir = freshDataDir("move-freeze");
let renown: RenownDouble;
/** The desktop that owns the workspace, signed in as Alice. */
let tracker: Tracker;
let cloud: TestSwitchboard;
let alice: TestIdentity;
let bob: TestIdentity;
let carol: TestIdentity;
let dave: TestIdentity;
let mallory: TestIdentity;
let team: TrackerWorkspace;
let projectId: string;
let firstIssue: string;

const code = (result: GraphQLResult) =>
  result.errors[0]?.extensions?.code as string | undefined;

/** A phase on the desktop, with the cloud as the peer. */
const phase = (
  caller: TestIdentity,
  phase: string,
  peerUrl = cloud.url,
  workspaceId = team.workspaceId,
) => tracker.call(MOVE, { workspaceId, phase, peerUrl }, caller);

/** How many of `ids` the cloud holds. */
const onCloud = async (ids: string[]) =>
  (
    await Promise.all(
      ids.map((id) => cloud.client.read.get(id).then(Boolean, () => false)),
    )
  ).filter(Boolean).length;

const rows = async () =>
  (
    await tracker.call<{
      listIssues: { rows: { id: string; key: string | null }[] };
    }>(LIST, { workspaceId: team.workspaceId, projectId }, alice)
  ).data?.listIssues.rows ?? [];

const keysOf = async () =>
  (await rows())
    .map((row) => row.key)
    .filter((key): key is string => !!key)
    .sort((a, b) => a.localeCompare(b));

async function identities() {
  [alice, bob, carol, dave, mallory] = await Promise.all(
    ["alice", "bob", "carol", "dave", "mallory"].map((name) =>
      tracker.identity(name),
    ),
  );
}

/** The desktop shape: the replica plugin's reactor, signed in as Alice. */
async function startDesktop() {
  const module = (await import(
    pathToFileURL(join(REPO_ROOT, REPLICA_PLUGIN)).href
  )) as { default: () => HostPlugin };
  return startTracker({
    renown,
    signInAs: "alice",
    dataDir,
    keepData: true,
    plugins: { [REPLICA_PLUGIN]: module.default() },
  });
}

beforeAll(async () => {
  renown = await RenownDouble.start();
  cloud = await startTestSwitchboard({
    renown,
    signInAs: "bot",
    auth: {
      enabled: true,
      resolveIdentity: true,
      requireAuthenticatedCaller: true,
      documentPermissions: { enabled: true },
      defaultProtection: false,
      admins: [testWallet("alice").address],
    },
    package: { documentModels: `${REPO_ROOT}/document-models/index.ts` },
  });
  tracker = await startDesktop();
  await identities();
  team = await tracker.createWorkspace(alice, "own");
  projectId = await tracker.createProject(alice, team, "MV");
  await tracker.addMember(team, bob, "members");
  await tracker.addMember(team, carol, "admins");
  await tracker.addMember(team, dave, "owners");
  firstIssue = await tracker.createIssue(team, projectId, "before the move");
  await until(keysOf, (keys) => keys.length === 1, 15_000);
}, 180_000);

afterAll(async () => {
  await tracker?.stop();
  await cloud?.stop();
  await renown?.stop();
  rmSync(dataDir, { recursive: true, force: true });
});

describe("who may move a workspace", () => {
  it("refuses FREEZE and CANCEL to members, admins and outsiders, and FREEZE to an owner the desktop isn't signed in as", async () => {
    for (const [caller, expected] of [
      [bob, "FORBIDDEN"],
      [carol, "FORBIDDEN"],
      [mallory, "NOT_FOUND"],
    ] as const)
      for (const name of ["FREEZE", "CANCEL"]) {
        expect(code(await phase(caller, name))).toBe(expected);
      }
    expect(code(await phase(dave, "FREEZE"))).toBe("FORBIDDEN");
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
  it("carries the workspace to the cloud and stops numbering while frozen, across a restart; CANCEL stops the carrying and numbers what waited", async () => {
    const carried = [team.driveId, team.workspaceId, projectId, firstIssue];
    expect(await onCloud(carried)).toBe(0);
    expect((await phase(alice, "FREEZE")).errors).toEqual([]);
    const differentPeer = "http://127.0.0.1:1";
    expect(code(await phase(alice, "FREEZE", differentPeer))).toBe(
      "MOVE_NOT_READY",
    );
    expect((await phase(alice, "FREEZE")).errors).toEqual([]);
    const forced = await tracker.call(
      `mutation ($id: PHID!) { forceUpgrade(workspaceId: $id, documentType: "issueyard/issue") { upgraded } }`,
      { id: team.workspaceId },
      alice,
    );
    expect(code(forced)).toBe("WORKSPACE_MOVING");
    expect(
      await until(
        () => onCloud(carried),
        (held) => held === carried.length,
        60_000,
      ),
    ).toBe(carried.length);

    await tracker.createIssue(team, projectId, "during the freeze");
    await until(rows, (found) => found.length === 2, 15_000);
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(await keysOf()).toEqual(["MV-1"]);

    await tracker.stop();
    tracker = await startDesktop();
    await identities();
    expect(code(await phase(alice, "CANCEL", differentPeer))).toBe(
      "MOVE_NOT_READY",
    );
    const afterRestart = await tracker.createIssue(
      team,
      projectId,
      "after a restart",
    );
    await until(rows, (found) => found.length === 3, 15_000);
    expect(
      await until(
        () => onCloud([afterRestart]),
        (held) => held === 1,
        60_000,
      ),
    ).toBe(1);
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    expect(await keysOf()).toEqual(["MV-1"]);

    const cancelled = await phase(alice, "CANCEL");
    expect(cancelled.errors).toEqual([]);
    expect(await until(keysOf, (keys) => keys.length === 3, 15_000)).toEqual([
      "MV-1",
      "MV-2",
      "MV-3",
    ]);

    const resumed = await tracker.createIssue(team, projectId, "resumed");
    expect(await until(keysOf, (keys) => keys.length === 4, 15_000)).toContain(
      "MV-4",
    );
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    expect(await onCloud([resumed])).toBe(0);
    expect((await phase(alice, "CANCEL")).errors).toEqual([]);
  }, 180_000);

  // AC 02-11, AC 04-16
  it("refuses CANCEL once SET_SWITCHBOARD has named another Switchboard", async () => {
    const other = await tracker.createWorkspace(alice, "other");
    const peer = cloud.url;
    expect(
      (await phase(alice, "FREEZE", peer, other.workspaceId)).errors,
    ).toEqual([]);
    const write = await tracker.switchboard.client.write.execute(
      other.workspaceId,
      "main",
      [
        Workspace.actions.setSwitchboard({
          switchboard: {
            address: "0xc10dd00000000000000000000000000000000001",
            appKey: "did:key:cloud",
            url: peer,
          },
          at: new Date().toISOString(),
        }),
      ],
    );
    await write.readable;
    expect(code(await phase(alice, "CANCEL", peer, other.workspaceId))).toBe(
      "MOVE_FINAL",
    );
  }, 60_000);
});
