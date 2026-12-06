// Devices (04 "Devices", 18 `registerDevice`, `revokeDevice`, `myDevices`)
// on a hosted Switchboard that runs the revocation plugin.
import type { DocumentPermissionService } from "@powerhousedao/reactor-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addV1Home, versionOf } from "../harness/device/accounts.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  ownerStatusForToken,
  post,
  startOwner,
} from "../harness/device/index.js";
import type { Tracker, TrackerWorkspace } from "../harness/tracker/index.js";

let owner: Tracker;
let alice: TestIdentity;
let bob: TestIdentity;
let carol: TestIdentity;
let laptop: TestIdentity;
let phone: TestIdentity;
let workspace: TrackerWorkspace;
let tables: DocumentPermissionService;

const REGISTER = `mutation ($input: DeviceInput!) { registerDevice(input: $input) }`;
const REVOKE = `mutation ($key: String!) { revokeDevice(switchboardKey: $key) }`;
const MINE = `{ myDevices { switchboardKey label clientVersion registeredAt revokedAt } }`;
const ACCOUNT = `{ account { documentId homeUrl devices { id label switchboardKey registeredAt lastSeenAt revokedAt } } }`;

const input = (id: string, who: TestIdentity, version = "1.0.0") => ({
  input: {
    id,
    label: `Device ${id}`,
    switchboardKey: who.appKey,
    clientVersion: version,
  },
});

const codeOf = (result: {
  errors: { extensions?: Record<string, unknown> }[];
}) => result.errors[0]?.extensions?.code;

type Row = {
  switchboardKey: string;
  clientVersion: string | null;
  revokedAt: string | null;
};
const rowsFor = async (caller: TestIdentity) =>
  (await owner.call<{ myDevices: Row[] }>(MINE, {}, caller)).data!.myDevices;

beforeAll(async () => {
  owner = await startOwner();
  alice = await owner.identity("alice");
  bob = await owner.identity("bob");
  carol = await owner.identity("carol");
  laptop = await owner.renown.identity("alice", "device");
  phone = await owner.renown.identity("alice", "device");
  workspace = await owner.createWorkspace(alice, "team");
  tables = (
    owner.switchboard.handle as unknown as {
      api: { documentPermissionService: DocumentPermissionService };
    }
  ).api.documentPermissionService;
  await owner.addMember(workspace, bob);
}, 120_000);

afterAll(async () => {
  await owner?.stop();
});

describe("registering a device", () => {
  it("lists it on the home and the owner, and refreshes the version of a known key", async () => {
    const first = await owner.call(
      REGISTER,
      input("d-laptop", laptop, "0.9.0"),
      alice,
    );
    expect(first.errors).toEqual([]);
    const home = (
      await owner.call<{
        account: { devices: { switchboardKey: string; label: string }[] };
      }>(ACCOUNT, {}, alice)
    ).data!.account;
    expect(home.devices).toEqual([
      expect.objectContaining({
        switchboardKey: laptop.appKey,
        label: "Device d-laptop",
      }),
    ]);
    expect(await rowsFor(alice)).toEqual([
      expect.objectContaining({
        switchboardKey: laptop.appKey,
        clientVersion: "0.9.0",
        revokedAt: null,
      }),
    ]);

    const again = await owner.call(
      REGISTER,
      input("d-laptop", laptop, "1.0.0"),
      alice,
    );
    expect(again.errors).toEqual([]);
    const rows = await rowsFor(alice);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.clientVersion).toBe("1.0.0");
    const after = (
      await owner.call<{ account: { devices: unknown[] } }>(ACCOUNT, {}, alice)
    ).data!.account;
    expect(after.devices).toHaveLength(1);
  });

  it("keeps each account's devices to itself", async () => {
    expect(await rowsFor(bob)).toEqual([]);
    const registered = await owner.call(REGISTER, input("d-bob", laptop), bob);
    // A member registers on the owner, but the key is theirs alone: the
    // same app key under bob's address is a separate row.
    expect(registered.errors).toEqual([]);
    expect((await rowsFor(alice)).map((r) => r.revokedAt)).toEqual([null]);
    expect(await rowsFor(bob)).toHaveLength(1);
  });

  it.each([
    ["an empty label", { label: " " }],
    ["a label over 60 characters", { label: "x".repeat(61) }],
    ["a key that isn't a did:key", { switchboardKey: "not-a-key" }],
    ["a version that isn't semver", { clientVersion: "latest" }],
  ])("refuses %s with INVALID_INPUT", async (_, change) => {
    const result = await owner.call(
      REGISTER,
      { input: { ...input("d-bad", phone).input, ...change } },
      alice,
    );
    expect(codeOf(result)).toBe("INVALID_INPUT");
    expect((await rowsFor(alice)).map((r) => r.switchboardKey)).toEqual([
      laptop.appKey,
    ]);
  });

  it("refuses a device id that another key holds with DUPLICATE_DEVICE", async () => {
    const result = await owner.call(
      REGISTER,
      { input: { ...input("d-laptop", phone).input } },
      alice,
    );
    expect(codeOf(result)).toBe("DUPLICATE_DEVICE");
  });

  it("refuses an account with no standing here with ACCOUNT_NOT_FOUND", async () => {
    const result = await owner.call(REGISTER, input("d-carol", laptop), carol);
    expect(codeOf(result)).toBe("ACCOUNT_NOT_FOUND");
    expect(await rowsFor(carol)).toEqual([]);
  });

  it.each([
    ["registerDevice", REGISTER, () => input("d-anon", phone)],
    ["revokeDevice", REVOKE, () => ({ key: phone.appKey })],
    ["myDevices", MINE, () => ({})],
  ])("answers %s without a token with 401", async (_, query, variables) => {
    const result = await post(
      `${owner.switchboard.url}/graphql/ticket-landia`,
      null,
      query,
      variables(),
    );
    expect(result.status).toBe(401);
  });
});

describe("an account document born as v1", () => {
  it("is upgraded to v2 before its first device operation", async () => {
    const dave = await owner.identity("dave");
    const { documentId } = await addV1Home(owner, dave.address);
    expect(await versionOf(owner.switchboard.client, documentId)).toBe(1);
    const key = await owner.renown.identity("dave", "device");
    const registered = await owner.call(REGISTER, input("d-dave", key), dave);
    expect(registered.errors).toEqual([]);
    expect(await versionOf(owner.switchboard.client, documentId)).toBe(2);
    const home = (
      await owner.call<{ account: { devices: { switchboardKey: string }[] } }>(
        ACCOUNT,
        {},
        dave,
      )
    ).data!.account;
    expect(home.devices.map((d) => d.switchboardKey)).toEqual([key.appKey]);
  }, 30_000);
});

describe("signing out a device", () => {
  // AC 04-12, AC 14-21
  it("refuses the device's token at once and keeps the account's other keys", async () => {
    await owner.call(REGISTER, input("d-phone", phone), alice);
    const status = (who: TestIdentity) =>
      ownerStatusForToken(owner, who.bearerToken());
    expect(await status(laptop)).toBe(200);
    expect(await status(phone)).toBe(200);

    const revoked = await owner.call(REVOKE, { key: laptop.appKey }, alice);
    expect(revoked.errors).toEqual([]);

    expect(await status(laptop)).toBe(401);
    expect(await status(phone)).toBe(200);
    expect(await status(alice)).toBe(200);
    expect(await status(bob)).toBe(200);
    const mine = await rowsFor(alice);
    expect(
      mine.find((r) => r.switchboardKey === laptop.appKey)?.revokedAt,
    ).not.toBeNull();
    expect(
      mine.find((r) => r.switchboardKey === phone.appKey)?.revokedAt,
    ).toBeNull();
    const home = (
      await owner.call<{
        account: {
          devices: { switchboardKey: string; revokedAt: string | null }[];
        };
      }>(ACCOUNT, {}, alice)
    ).data!.account;
    expect(
      home.devices.find((d) => d.switchboardKey === laptop.appKey)?.revokedAt,
    ).not.toBeNull();
  });

  it("can be replayed, and a signed-out device can't register again", async () => {
    const replay = await owner.call(REVOKE, { key: laptop.appKey }, alice);
    expect(replay.errors).toEqual([]);
    const again = await owner.call(
      REGISTER,
      input("d-laptop-2", laptop),
      alice,
    );
    expect(codeOf(again)).toBe("DEVICE_REVOKED");
    expect(await rowsFor(alice)).toHaveLength(2);
  });

  it("refuses a key the account never registered with DEVICE_NOT_FOUND", async () => {
    const stranger = await owner.renown.identity("carol", "device");
    expect(
      codeOf(await owner.call(REVOKE, { key: stranger.appKey }, carol)),
    ).toBe("DEVICE_NOT_FOUND");
  });

  it("lets nobody sign out another account's device", async () => {
    const result = await owner.call(REVOKE, { key: phone.appKey }, carol);
    expect(codeOf(result)).toBe("DEVICE_NOT_FOUND");
    expect(await ownerStatusForToken(owner, phone.bearerToken())).toBe(200);
  });

  it("can't be used to cut off another account's key by registering it", async () => {
    // bob registers phone's key (public: it signs alice's operations), then
    // signs it out. Only bob's own pair of address and key is refused.
    await owner.call(REGISTER, input("d-bob-phone", phone), bob);
    const result = await owner.call(REVOKE, { key: phone.appKey }, bob);
    expect(result.errors).toEqual([]);
    expect(await ownerStatusForToken(owner, phone.bearerToken())).toBe(200);
  });

  // AC 04-12
  it("leaves another account's permission rows alone, whether the caller registered the key or passes it bare", async () => {
    const tablet = await owner.renown.identity("alice", "device");
    await owner.call(REGISTER, input("d-tablet", tablet), alice);
    await owner.addMember(workspace, await owner.identity("dave"));
    const row = () =>
      tables.getUserPermission(workspace.driveId, tablet.appKey.toLowerCase());
    expect(await row()).not.toBeNull();

    expect(
      (await owner.call(REVOKE, { key: tablet.appKey }, bob)).errors,
    ).toEqual([]);
    expect(await row()).not.toBeNull();

    await owner.call(REGISTER, input("d-bob-tablet", tablet), bob);
    expect(
      (await owner.call(REVOKE, { key: tablet.appKey }, bob)).errors,
    ).toEqual([]);
    expect(await row()).not.toBeNull();

    await owner.call(REVOKE, { key: tablet.appKey }, alice);
    expect(await row()).toBeNull();
  });
});
