// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  authorizeOwner,
  ownerToken,
} from "../../ui/lib/owner-authorization.js";
import {
  pairOwner,
  pinOrganization,
  reviewOwner,
  rememberServer,
  serverPin,
} from "../../ui/lib/organization-owner.js";
import { chooseHome, sameHome } from "../../ui/lib/home-store.js";
import { readHostedSettings } from "../../ui/lib/hosted-home.js";
import {
  pendingOwners,
  rememberPendingOwner,
  forgetPendingOwner,
} from "../../ui/lib/start/memberships.js";
import { driveText } from "../../ui/strings/drive.js";

const { user, token, desktop } = vi.hoisted(() => ({
  // A desktop Connect: its synced workspaces, read through its Switchboard.
  desktop: { on: false, workspaces: [] as unknown[] },
  user: { address: "alice", credential: { expirationDate: "" } },
  token: vi.fn(() => Promise.resolve("alice-token")),
}));
vi.mock("@powerhousedao/reactor-browser", () => ({
  getPHStore: () => ({
    renown: { user },
    reactorClientModule: { kind: desktop.on ? "inline" : "worker" },
    defaultDrivesUrl: desktop.on ? "http://localhost:4001/d/x" : undefined,
  }),
  ambientRenownTokenProvider: token,
}));
vi.mock("../../ui/lib/reactor.js", () => ({
  getFullReactorClient: () =>
    desktop.on
      ? { find: () => Promise.resolve({ results: desktop.workspaces }) }
      : undefined,
}));

const origin = "https://owner.test";
const home = { homeUrl: origin, appKey: "owner-key" };
const identity = {
  appKey: home.appKey,
  trustedTeamMode: false,
  primaryDriveScope: true,
  minimumClientVersion: "1.0.12",
  version: "1.0.17",
};
const session = { address: "alice", current: () => true };
const response = (info: Partial<typeof identity> = {}) =>
  Response.json({ data: { publicServerInfo: { ...identity, ...info } } });
beforeEach(() => {
  user.address = "alice";
  user.credential.expirationDate = "";
  localStorage.clear();
  sessionStorage.clear();
  token.mockClear();
  desktop.on = false;
  desktop.workspaces = [];
});
afterEach(() => {
  vi.unstubAllGlobals();
});

it("requires approval before first use and rechecks the identity the user saw", async () => {
  const lookup = vi.fn(() => Promise.resolve(response()));
  const review = await reviewOwner(
    session,
    {
      url: origin + "/",
      configured: { origin: "https://other.test", appKey: identity.appKey },
      previous: { origin: "https://old.test", appKey: identity.appKey },
    },
    lookup,
  );
  expect(review).toEqual({
    kind: "approval",
    owner: { origin, appKey: home.appKey },
  });
  expect(lookup).toHaveBeenCalledExactlyOnceWith(
    origin + "/graphql/issueyard-public",
    expect.objectContaining({ credentials: "omit", redirect: "error" }),
  );
  expect(localStorage.getItem(serverPin("alice", origin))).toBeNull();
  await expect(
    pairOwner(review.owner, session, token, () =>
      Promise.resolve(response({ appKey: "different" })),
    ),
  ).rejects.toThrow(driveText("drive.pairing.wrongKey"));
  expect(token).not.toHaveBeenCalled();
  expect(localStorage.getItem(serverPin("alice", origin))).toBeNull();
});

it("says so when the address is not an Issueyard server", async () => {
  for (const answer of [
    new Response("<!doctype html>"),
    new Response("", { status: 404 }),
  ])
    await expect(
      reviewOwner(session, { url: origin }, () => Promise.resolve(answer)),
    ).rejects.toThrow(/^No Issueyard server was found/);
  expect(token).not.toHaveBeenCalled();
});

it("recognizes configured, manually verified and previously paired servers only for the right account", async () => {
  const lookup = () => Promise.resolve(response());
  const owner = { origin, appKey: home.appKey };
  for (const options of [
    { configured: owner },
    { previous: owner },
    { expectedKey: home.appKey },
  ]) {
    expect(
      (await reviewOwner(session, { url: origin, ...options }, lookup)).kind,
    ).toBe("known");
  }
  rememberServer("alice", owner);
  expect((await reviewOwner(session, { url: origin }, lookup)).kind).toBe(
    "known",
  );
  user.address = "bob";
  expect(
    (await reviewOwner({ ...session, address: "bob" }, { url: origin }, lookup))
      .kind,
  ).toBe("approval");
  expect(token).not.toHaveBeenCalled();
});

it("never replaces a configured or saved server key via first-use approval or manual entry", async () => {
  const input = { url: origin, expectedKey: "replacement" };
  const lookup = () => Promise.resolve(response({ appKey: "replacement" }));
  const owner = { origin, appKey: home.appKey };
  await expect(
    reviewOwner(session, { ...input, configured: owner }, lookup),
  ).rejects.toThrow(driveText("drive.pairing.wrongKey"));
  rememberServer(session.address, owner);
  await expect(reviewOwner(session, input, lookup)).rejects.toThrow(
    driveText("drive.pairing.changed"),
  );
  await expect(reviewOwner(session, { url: origin }, lookup)).rejects.toThrow(
    driveText("drive.pairing.changed"),
  );
  expect(localStorage.getItem(serverPin("alice", origin))).toBe(home.appKey);
  expect(token).not.toHaveBeenCalled();
});

it("reports an offline preflight to the local list and keeps identity mismatches separate", async () => {
  await expect(
    authorizeOwner("alice", origin, home, false, () =>
      Promise.reject(new TypeError("offline")),
    ),
  ).rejects.toMatchObject({ code: "NETWORK" });
  await expect(
    authorizeOwner("alice", origin, home, false, () =>
      Promise.resolve(new Response("", { status: 503 })),
    ),
  ).rejects.toMatchObject({ code: "NETWORK" });
  await expect(
    authorizeOwner("alice", origin, home, false, () =>
      Promise.resolve(response({ appKey: "changed" })),
    ),
  ).rejects.toThrow(driveText("drive.authorization.verify"));
  expect(token).not.toHaveBeenCalled();
});

it("uses exactly the configured origin and public key before credentials", async () => {
  const read = vi.fn(() => Promise.resolve(response()));
  await expect(
    authorizeOwner("alice", "https://a-link.test", home, false, read),
  ).rejects.toThrow(driveText("drive.authorization.join"));
  expect(read).not.toHaveBeenCalled();
  await expect(
    authorizeOwner(
      "alice",
      origin,
      { ...home, appKey: "replaced" },
      false,
      read,
    ),
  ).rejects.toThrow(driveText("drive.authorization.verify"));
  const other = vi.fn(() =>
    Promise.resolve(response({ trustedTeamMode: true })),
  );
  await expect(
    authorizeOwner("alice", origin, home, false, other),
  ).rejects.toThrow(driveText("drive.authorization.verify"));
  expect(
    await authorizeOwner("alice", origin, home, false, read),
  ).toMatchObject({ origin, appKey: identity.appKey });
  expect(token).not.toHaveBeenCalled();
  expect(read).toHaveBeenCalledWith(
    origin + "/graphql/issueyard-public",
    expect.objectContaining({
      redirect: "error",
      credentials: "omit",
      headers: { "content-type": "application/json" },
    }),
  );
});
it("rechecks the account after the public lookup and rejects an expired session before signing", async () => {
  const fetcher = vi.fn((url: string) => {
    if (url === "/home.json") return Promise.resolve(Response.json(home));
    user.address = "bob";
    return Promise.resolve(response());
  });
  vi.stubGlobal("fetch", fetcher);
  const provide = ownerToken(origin);
  await expect(provide()).rejects.toThrow(/account changed/);
  expect(localStorage.getItem(serverPin("alice", origin))).toBeNull();
  user.address = "alice";
  user.credential.expirationDate = new Date(0).toISOString();
  await expect(provide()).rejects.toThrow(/Sign in/);
  await expect(
    pairOwner({ origin, appKey: home.appKey }, session, token),
  ).rejects.toThrow(/account changed/);
  expect(token).not.toHaveBeenCalled();
});
it("preserves the first binding, rejects an owner key change on a second drive and keeps accounts distinct", async () => {
  const organization = {
    origin,
    appKey: home.appKey,
    driveId: "drive",
    workspaceId: "ws",
    name: "Org",
    slug: "org",
  };
  pinOrganization(session, organization);
  expect(() =>
    pinOrganization(session, {
      ...organization,
      driveId: "other",
      appKey: "different",
    }),
  ).toThrow(driveText("drive.pairing.changed"));
  expect(() =>
    pinOrganization(session, { ...organization, workspaceId: "other" }),
  ).toThrow(/already linked/);
  await expect(
    authorizeOwner("alice", origin, undefined, false, () =>
      Promise.resolve(response({ appKey: "changed" })),
    ),
  ).rejects.toThrow(driveText("drive.authorization.verify"));
  expect(localStorage.getItem(serverPin("alice", origin))).toBe(home.appKey);
  expect(localStorage.getItem(serverPin("bob", origin))).toBeNull();
});
it("on a desktop, trusts the key that a synced workspace names for its server", async () => {
  desktop.on = true;
  const synced = (appKey: string, url = "http://owner.test") => ({
    state: { global: { switchboard: { appKey, url } } },
  });
  vi.stubGlobal("fetch", () => Promise.resolve(response()));
  const provide = ownerToken(origin);
  // No synced workspace names this server.
  desktop.workspaces = [synced(home.appKey, "https://other.test")];
  await expect(provide()).rejects.toThrow(
    driveText("drive.authorization.join"),
  );
  // Two workspaces disagree about its key.
  desktop.workspaces = [synced(home.appKey), synced("another")];
  await expect(provide()).rejects.toThrow(
    driveText("drive.authorization.join"),
  );
  desktop.workspaces = [synced("another")];
  await expect(provide()).rejects.toThrow(
    driveText("drive.authorization.verify"),
  );
  expect(token).not.toHaveBeenCalled();
  desktop.workspaces = [synced(home.appKey), synced(home.appKey, origin)];
  expect(await provide()).toBe("alice-token");
});
it("isolates pending registration and home choices even on loopback", async () => {
  expect(sameHome("http://127.0.0.1:4001", "http://127.0.0.1:4002")).toBe(
    false,
  );
  chooseHome(origin);
  await rememberPendingOwner(origin);
  user.address = "bob";
  expect(await pendingOwners()).toEqual([]);
  await expect(
    authorizeOwner("bob", origin, undefined, false, () =>
      Promise.resolve(response()),
    ),
  ).rejects.toThrow(driveText("drive.authorization.join"));
  user.address = "alice";
  expect(await pendingOwners()).toEqual([origin]);
  await forgetPendingOwner(origin);
});
it("rejects malformed production settings and an unsupported owner scope", async () => {
  for (const value of [
    { homeUrl: "https://home.test/path" },
    { ...home, appKey: 1 },
    { ...home, appKey: "" },
  ]) {
    await expect(
      readHostedSettings(() => Promise.resolve(Response.json(value))),
    ).rejects.toThrow();
  }
  // The phone app has no home of its own (deploy/phone/assets.ts).
  await expect(
    readHostedSettings(() => Promise.resolve(Response.json(null))),
  ).resolves.toBeUndefined();
  const read = () => Promise.resolve(response({ primaryDriveScope: false }));
  await expect(
    pairOwner({ origin, appKey: home.appKey }, session, token, read, "drive"),
  ).rejects.toThrow(driveText("drive.pairing.upgrade"));
  expect(token).not.toHaveBeenCalled();
});
