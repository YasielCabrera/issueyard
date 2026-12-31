// The owner's version gate (15 "Upgrades and version skew"): a model upgrade
// applies to a workspace's documents only when every device of its members
// that isn't signed out reports a client that reads the new version.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addV1Account, versionOf } from "../harness/device/accounts.js";
import {
  registerDevice,
  REVOKE_DEVICE,
  startOwner,
} from "../harness/device/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  expectOk,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

let owner: Tracker;
let alice: TestIdentity;
let bob: TestIdentity;
let laptop: TestIdentity;
let phone: TestIdentity;
let workspace: TrackerWorkspace;
let documentId: string;

const PENDING = `query ($id: PHID!) { pendingUpgrades(workspaceId: $id) {
  documentType toVersion blockingDevices { label clientVersion }
} }`;

const register = (who: TestIdentity, device: TestIdentity, version: string) =>
  registerDevice(owner, who, {
    id: `id-${device.appKey.slice(-6)}`,
    label: `${device.name}'s ${device === laptop ? "laptop" : "phone"}`,
    key: device.appKey,
    version,
  });

const pending = async () =>
  expectOk(
    await owner.call<{ pendingUpgrades: unknown[] }>(
      PENDING,
      { id: workspace.workspaceId },
      alice,
    ),
  ).pendingUpgrades;

/** The account document's upgrade, waiting for Bob's phone at `clientVersion`. */
const waitingFor = (clientVersion: string) => [
  {
    documentType: "issueyard/account",
    toVersion: 2,
    blockingDevices: [{ label: "bob's phone", clientVersion }],
  },
];

const upgraded = (id: string) =>
  until(
    () => versionOf(owner.switchboard.client, id),
    (version) => version === 2,
    15_000,
  );

beforeAll(async () => {
  owner = await startOwner();
  alice = await owner.identity("alice");
  bob = await owner.identity("bob");
  laptop = await owner.renown.identity("alice", "device");
  phone = await owner.renown.identity("bob", "device");
  workspace = await owner.createWorkspace(alice, "gate");
  await owner.addMember(workspace, bob);
  documentId = await addV1Account(
    owner,
    workspace.driveId,
    alice.address.toLowerCase(),
  );
}, 120_000);

afterAll(async () => {
  await owner?.stop();
});

describe("upgrading a workspace's documents", () => {
  // AC 15-10
  it("refuses while a registered device reports an older client, naming it, and applies by itself once it reports the new one", async () => {
    expect((await register(bob, phone, "0.9.0")).errors).toEqual([]);
    expect((await register(alice, laptop, "1.0.0")).errors).toEqual([]);
    expect(await versionOf(owner.switchboard.client, documentId)).toBe(1);

    expect(await pending()).toEqual(waitingFor("0.9.0"));
    expect(await versionOf(owner.switchboard.client, documentId)).toBe(1);

    // registerDevice runs the owner's pass: no restart, no other call.
    expect((await register(bob, phone, "1.0.0")).errors).toEqual([]);
    expect(await upgraded(documentId)).toBe(2);
    expect(await pending()).toEqual([]);
  }, 30_000);

  // AC 15-10
  it("doesn't wait for a device that was signed out", async () => {
    const other = await addV1Account(
      owner,
      workspace.driveId,
      bob.address.toLowerCase(),
    );
    expect((await register(bob, phone, "0.8.0")).errors).toEqual([]);
    expect(await pending()).toEqual(waitingFor("0.8.0"));
    expect(await versionOf(owner.switchboard.client, other)).toBe(1);
    expect(
      (await owner.call(REVOKE_DEVICE, { key: phone.appKey }, bob)).errors,
    ).toEqual([]);
    expect(await upgraded(other)).toBe(2);
  }, 30_000);
});
