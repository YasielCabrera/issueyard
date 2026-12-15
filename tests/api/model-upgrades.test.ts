// The owner's automatic model upgrade (15 "Upgrades and version skew"): at
// its start, and after a device reports a new version, the owner upgrades a
// workspace's Issue v1 documents to v2 once every device reads v2; an admin
// can force it past a lagging device.
import { rmSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { versionOf } from "../harness/device/accounts.js";
import { addV1Issue } from "../harness/device/issues.js";
import { RenownDouble, type TestIdentity } from "../harness/renown/index.js";
import { freshDataDir } from "../harness/switchboard/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

const dataDir = freshDataDir("model-upgrades");
let renown: RenownDouble;
let owner: Tracker;
let alice: TestIdentity;
let bob: TestIdentity;
let laptop: TestIdentity;
let phone: TestIdentity;
let workspace: TrackerWorkspace;
let projectId: string;

const REGISTER = `mutation ($input: DeviceInput!) { registerDevice(input: $input) }`;
const PENDING = `query ($id: PHID!) { pendingUpgrades(workspaceId: $id) {
  documentType toVersion release documents failed
  blockingDevices { label accountAddress clientVersion }
} }`;
const FORCE = `mutation ($id: PHID!) { forceUpgrade(workspaceId: $id, documentType: "issueyard/issue") { upgraded failed } }`;

const start = () =>
  startTracker({ renown, dataDir, keepData: true, signInAs: "bot" });

const register = async (
  who: TestIdentity,
  device: TestIdentity,
  label: string,
  version: string,
) => {
  const result = await owner.call(
    REGISTER,
    {
      input: {
        id: `id-${device.appKey.slice(-6)}`,
        label,
        switchboardKey: device.appKey,
        clientVersion: version,
      },
    },
    who,
  );
  expect(result.errors).toEqual([]);
};

const pending = async () => {
  const result = await owner.call<{ pendingUpgrades: unknown[] }>(
    PENDING,
    { id: workspace.workspaceId },
    alice,
  );
  expect(result.errors).toEqual([]);
  return result.data?.pendingUpgrades;
};

const version = (id: string) => versionOf(owner.switchboard.client, id);
const upgraded = (id: string) =>
  until(
    () => version(id),
    (v) => v === 2,
    15_000,
  );

beforeAll(async () => {
  renown = await RenownDouble.start();
  owner = await start();
  alice = await owner.identity("alice");
  bob = await owner.identity("bob");
  laptop = await renown.identity("alice", "device");
  phone = await renown.identity("bob", "device");
  workspace = await owner.createWorkspace(alice, "upg");
  projectId = await owner.createProject(alice, workspace, "UP");
  await owner.addMember(workspace, bob);
}, 120_000);

afterAll(async () => {
  await owner?.stop();
  await renown?.stop();
  rmSync(dataDir, { recursive: true, force: true });
});

describe("the owner's issue upgrade", () => {
  // AC 15-10
  it("upgrades a v1 issue at the owner's start when every device reads v2, keeping its agent as a session", async () => {
    await register(alice, laptop, "alice's laptop", "1.0.12");
    // Answers after the pass in flight, and leaves the workspace up to date:
    // no later pass reads it, so the v1 issue waits for the restart.
    expect(await pending()).toEqual([]);
    const issue = await addV1Issue(owner, workspace, projectId, "agent-1");
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(await version(issue)).toBe(1);

    await owner.stop();
    owner = await start();
    expect(await upgraded(issue)).toBe(2);
    const document = await owner.switchboard.client.read.get(issue);
    const { agents } = (
      document.state as unknown as {
        global: { agents: { id: string; agentId: string; state: string }[] };
      }
    ).global;
    expect(agents).toMatchObject([
      { id: "agent-v1", agentId: "agent-1", state: "WORKING" },
    ]);
  }, 60_000);

  // AC 15-10
  it("waits for a device below 1.0.12, names it, and upgrades once it reports 1.0.12, without a restart", async () => {
    await register(bob, phone, "bob's phone", "1.0.11");
    const issue = await addV1Issue(owner, workspace, projectId, "agent-2");
    expect(await pending()).toEqual([
      {
        documentType: "issueyard/issue",
        toVersion: 2,
        release: "1.0.12",
        documents: 1,
        failed: 0,
        blockingDevices: [
          {
            label: "bob's phone",
            accountAddress: bob.address.toLowerCase(),
            clientVersion: "1.0.11",
          },
        ],
      },
    ]);
    expect(await version(issue)).toBe(1);

    await register(bob, phone, "bob's phone", "1.0.12");
    expect(await upgraded(issue)).toBe(2);
    expect(await pending()).toEqual([]);
  }, 30_000);

  // AC 15-10
  it("lets an admin force the upgrade past a lagging device, refuses a member, and a second pass upgrades nothing", async () => {
    await register(bob, phone, "bob's phone", "1.0.11");
    const issue = await addV1Issue(owner, workspace, projectId, "agent-3");

    const refused = await owner.call(FORCE, { id: workspace.workspaceId }, bob);
    expect(refused.errors[0]?.extensions?.code).toBe("FORBIDDEN");
    expect(await version(issue)).toBe(1);

    const forced = await owner.call<{ forceUpgrade: unknown }>(
      FORCE,
      { id: workspace.workspaceId },
      alice,
    );
    expect(forced.errors).toEqual([]);
    expect(forced.data?.forceUpgrade).toEqual({ upgraded: 1, failed: 0 });
    expect(await version(issue)).toBe(2);

    const again = await owner.call<{ forceUpgrade: unknown }>(
      FORCE,
      { id: workspace.workspaceId },
      alice,
    );
    expect(again.data?.forceUpgrade).toEqual({ upgraded: 0, failed: 0 });
    expect(await pending()).toEqual([]);
  }, 30_000);
});
