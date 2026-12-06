// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { FakeIndexApi } from "../../screens/testing/fake-index-api.js";
import type { AccountDevice, AccountMembership } from "../account.js";
import { CLIENT_VERSION } from "../client-gate.js";
import type { StartContext } from "./context.js";
import { registerThisDevice } from "./devices.js";

const LOCAL = "http://127.0.0.1:7879";
const HOME = "https://home.example.com";
const OWNER = "https://team.example.com";
const KEY = "did:key:this-desktop";

const membership = (n: number, ownerUrl: string): AccountMembership => ({
  id: `m${n}`,
  workspaceId: `ws-${n}`,
  driveId: `drive-${n}`,
  ownerUrl,
  slug: `team-${n}`,
  name: `Team ${n}`,
  joinedAt: "2026-12-01T10:00:00.000Z",
});
const device = (
  key: string,
  change: Partial<AccountDevice> = {},
): AccountDevice => ({
  id: `id-${key}`,
  label: key,
  switchboardKey: key,
  registeredAt: "2026-12-01T10:00:00.000Z",
  ...change,
});

let fakes: Map<string, FakeIndexApi>;
let local: FakeIndexApi;

beforeEach(() => {
  localStorage.clear();
  fakes = new Map(
    [LOCAL, HOME, OWNER].map((origin) => [origin, new FakeIndexApi()]),
  );
  local = fakes.get(LOCAL)!;
  local.serverInfo = () =>
    Promise.resolve({
      version: "1.0.0",
      minimumClientVersion: "1.0.0",
      appKey: KEY,
      trustedTeamMode: false,
    });
});

function context(change: Partial<StartContext> = {}): StartContext {
  return {
    api: local,
    memberships: [membership(1, OWNER)],
    devices: [],
    homeUrl: HOME,
    local,
    localOrigin: LOCAL,
    apiFor: (url) => fakes.get(new URL(url).origin)!,
    ...change,
  };
}

describe("registering this device at start", () => {
  it("registers the desktop's own key with the client version on the home and every owner", async () => {
    await registerThisDevice(context());
    for (const origin of [HOME, OWNER]) {
      expect(fakes.get(origin)!.devicesFake.devices.get(KEY)).toMatchObject({
        clientVersion: CLIENT_VERSION,
        revokedAt: null,
      });
    }
  });

  it("registers with the id the account document already holds, and again at the next start", async () => {
    const mine = device(KEY, { id: "known-id", label: "Alice's laptop" });
    await registerThisDevice(context({ devices: [mine] }));
    await registerThisDevice(context({ devices: [mine] }));
    const calls = fakes
      .get(HOME)!
      .calls.filter((c) => c.method === "registerDevice");
    expect(calls).toHaveLength(2);
    expect(calls[0]!.input).toEqual({
      id: "known-id",
      label: "Alice's laptop",
      switchboardKey: KEY,
      clientVersion: CLIENT_VERSION,
    });
  });

  it("registers on the local Switchboard when it is the home of a solo account", async () => {
    await registerThisDevice(
      context({ homeUrl: LOCAL, memberships: [membership(1, LOCAL)] }),
    );
    expect(local.devicesFake.devices.has(KEY)).toBe(true);
  });

  it("registers nothing on a browser-only Connect, which is no device", async () => {
    await registerThisDevice(
      context({ local: undefined, localOrigin: undefined }),
    );
    for (const fake of fakes.values())
      expect(fake.calls.filter((c) => c.method === "registerDevice")).toEqual(
        [],
      );
  });

  it("registers nothing for a device the account signed out", async () => {
    await registerThisDevice(
      context({
        devices: [device(KEY, { revokedAt: "2026-12-02T10:00:00.000Z" })],
      }),
    );
    for (const origin of [HOME, OWNER])
      expect(
        fakes.get(origin)!.calls.filter((c) => c.method === "registerDevice"),
      ).toEqual([]);
  });

  it("moves on when a Switchboard doesn't answer, and registers on the others", async () => {
    fakes.get(HOME)!.failNext("registerDevice", "NETWORK");
    await registerThisDevice(context());
    expect(fakes.get(HOME)!.devicesFake.devices.has(KEY)).toBe(false);
    expect(fakes.get(OWNER)!.devicesFake.devices.has(KEY)).toBe(true);
  });
});

describe("replaying a sign-out at start", () => {
  // AC 04-12
  it("signs a device out on an owner that was offline when the user did, and that owner then refuses the device", async () => {
    const stolen = "did:key:stolen-laptop";
    const owner = fakes.get(OWNER)!;
    owner.devicesFake.registerDevice({
      id: "x",
      label: "Stolen laptop",
      switchboardKey: stolen,
      clientVersion: CLIENT_VERSION,
    });
    // The account document says revoked, the owner never heard.
    expect(owner.devicesFake.devices.get(stolen)?.revokedAt).toBeNull();
    await registerThisDevice(
      context({
        devices: [device(stolen, { revokedAt: "2026-12-02T10:00:00.000Z" })],
        local: undefined,
        localOrigin: undefined,
      }),
    );
    expect(owner.devicesFake.devices.get(stolen)?.revokedAt).not.toBeNull();
    expect(() =>
      owner.devicesFake.registerDevice({
        id: "x",
        label: "Stolen laptop",
        switchboardKey: stolen,
        clientVersion: CLIENT_VERSION,
      }),
    ).toThrow(/signed out/);
  });

  it("replays on every Switchboard of the registry, once each", async () => {
    await registerThisDevice(
      context({
        devices: [
          device("did:key:old", { revokedAt: "2026-12-02T10:00:00.000Z" }),
        ],
      }),
    );
    for (const origin of [HOME, OWNER])
      expect(
        fakes.get(origin)!.calls.filter((c) => c.method === "revokeDevice"),
      ).toHaveLength(1);
    expect(local.calls.filter((c) => c.method === "revokeDevice")).toEqual([]);
  });
});
