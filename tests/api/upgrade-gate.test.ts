// The owner's version gate (15 "Upgrades and version skew"): a model upgrade
// applies to a workspace's documents only when every device of its members
// that isn't signed out reports a client that reads the new version.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addV1Account, versionOf } from "../harness/device/accounts.js";
import { post, startOwner } from "../harness/device/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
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

const REGISTER = `mutation ($input: DeviceInput!) { registerDevice(input: $input) }`;
const REVOKE = `mutation ($key: String!) { revokeDevice(switchboardKey: $key) }`;
const UPGRADE = `mutation ($id: PHID!) { harnessUpgradeWorkspaceDocuments(workspaceId: $id, documentType: "issueyard/account", toVersion: 2) }`;

const register = (who: TestIdentity, device: TestIdentity, version: string) =>
  owner.call(
    REGISTER,
    {
      input: {
        id: `id-${device.appKey.slice(-6)}`,
        label: `${device.name}'s ${device === laptop ? "laptop" : "phone"}`,
        switchboardKey: device.appKey,
        clientVersion: version,
      },
    },
    who,
  );

/** The gate through the harness mutation; the admin is Alice. */
const upgrade = () =>
  post(owner.switchboard.graphqlUrl, alice, UPGRADE, {
    id: workspace.workspaceId,
  });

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

    const refused = await upgrade();
    const error = refused.body.errors?.[0];
    expect(error?.extensions?.code).toBe("UPGRADE_BLOCKED");
    expect(error?.extensions?.devices).toEqual(["bob's phone"]);
    expect(error?.message).toContain("0.9.0");
    expect(await versionOf(owner.switchboard.client, documentId)).toBe(1);

    // registerDevice runs the owner's pass: no restart, no other call.
    expect((await register(bob, phone, "1.0.0")).errors).toEqual([]);
    expect(
      await until(
        () => versionOf(owner.switchboard.client, documentId),
        (version) => version === 2,
        15_000,
      ),
    ).toBe(2);
    const again = await upgrade();
    expect(again.body.errors).toBeUndefined();
    expect(again.body.data?.harnessUpgradeWorkspaceDocuments).toEqual([]);
  }, 30_000);

  // AC 15-10
  it("doesn't wait for a device that was signed out", async () => {
    const other = await addV1Account(
      owner,
      workspace.driveId,
      bob.address.toLowerCase(),
    );
    expect((await register(bob, phone, "0.8.0")).errors).toEqual([]);
    expect((await upgrade()).body.errors?.[0]?.extensions?.code).toBe(
      "UPGRADE_BLOCKED",
    );
    expect(
      (await owner.call(REVOKE, { key: phone.appKey }, bob)).errors,
    ).toEqual([]);
    const applied = await upgrade();
    expect(applied.body.errors).toBeUndefined();
    expect(await versionOf(owner.switchboard.client, other)).toBe(2);
  }, 30_000);
});
