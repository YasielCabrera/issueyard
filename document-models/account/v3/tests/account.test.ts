import { describe, expect, it } from "vitest";
import {
  ALICE,
  AT,
  LATER,
  expectRejected,
  lastOperation,
} from "../../../shared/testing.js";
import { AccountV3 } from "../../index.js";

const { actions, reducer, utils } = AccountV3;
const at = AT;
const HOME = "http://127.0.0.1:4001";
const initialized = () =>
  reducer(
    utils.createDocument(),
    actions.initAccount({
      address: ALICE.toUpperCase().replace("0X", "0x"),
      homeUrl: HOME,
      at,
    }),
  );
const join = (workspaceId: string, id = `m-${workspaceId}`, when = at) =>
  actions.addMembership({
    id,
    workspaceId,
    driveId: `drive-${workspaceId}`,
    ownerUrl: HOME,
    slug: workspaceId,
    name: workspaceId.toUpperCase(),
    at: when,
  });

describe("INIT_ACCOUNT and SET_HOME", () => {
  it("records the address, the home and the creation time", () => {
    const document = initialized();
    expect(document.state.global).toMatchObject({
      address: ALICE,
      homeUrl: HOME,
      createdAt: AT,
      preferences: "{}",
    });
  });

  // AC 03-6
  it("refuses a second INIT_ACCOUNT and changes nothing", () => {
    expectRejected(
      reducer,
      initialized(),
      actions.initAccount({ address: ALICE, homeUrl: "https://other", at }),
      "AlreadyInitialized",
    );
  });

  it("changes the home", () => {
    const document = reducer(
      initialized(),
      actions.setHome({ homeUrl: "https://iy.example.com", at }),
    );
    expect(document.state.global.homeUrl).toBe("https://iy.example.com");
  });
});

describe("memberships", () => {
  it("adds a membership with the operation time as joinedAt", () => {
    const document = reducer(initialized(), join("acme"));
    expect(document.state.global.memberships).toStrictEqual([
      {
        id: "m-acme",
        workspaceId: "acme",
        driveId: "drive-acme",
        ownerUrl: HOME,
        slug: "acme",
        name: "ACME",
        joinedAt: AT,
        leftAt: null,
      },
    ]);
  });

  it("refreshes, leaves and rejoins a workspace", () => {
    let document = [
      join("acme"),
      actions.updateMembership({
        workspaceId: "acme",
        slug: "acme-inc",
        name: "Acme Inc",
        ownerUrl: "https://iy.example.com",
        at,
      }),
      actions.updateMembership({ workspaceId: "acme", at }),
    ].reduce((d, a) => reducer(d, a), initialized());
    expect(document.state.global.memberships[0]).toMatchObject({
      slug: "acme-inc",
      name: "Acme Inc",
      ownerUrl: "https://iy.example.com",
    });
    document = reducer(
      document,
      actions.removeMembership({ workspaceId: "acme", at: LATER }),
    );
    expect(document.state.global.memberships[0].leftAt).toBe(LATER);
    document = reducer(document, join("acme", "m-again", LATER));
    expect(document.state.global.memberships).toStrictEqual([
      expect.objectContaining({ id: "m-again", joinedAt: LATER, leftAt: null }),
    ]);
  });

  // AC 03-2
  it("fails ADD_MEMBERSHIP with DuplicateMembership", () => {
    expectRejected(
      reducer,
      reducer(initialized(), join("acme")),
      join("acme", "m-2"),
      "DuplicateMembership",
    );
  });

  // AC 03-2
  it("fails UPDATE_MEMBERSHIP and REMOVE_MEMBERSHIP with MembershipNotFound", () => {
    const left = [
      join("acme"),
      actions.removeMembership({ workspaceId: "acme", at }),
    ].reduce((d, a) => reducer(d, a), initialized());
    expectRejected(
      reducer,
      left,
      actions.updateMembership({ workspaceId: "acme", name: "x", at }),
      "MembershipNotFound",
    );
    expectRejected(
      reducer,
      left,
      actions.removeMembership({ workspaceId: "acme", at }),
      "MembershipNotFound",
    );
  });
});

describe("SET_PREFERENCE", () => {
  type Input = Omit<Parameters<typeof actions.setPreference>[0], "at">;
  const set = (input: Input, when = at) =>
    actions.setPreference({ ...input, at: when });
  const json = (value: unknown) => JSON.stringify(value);
  const prefs = (document: ReturnType<typeof initialized>) =>
    JSON.parse(document.state.global.preferences as string) as Record<
      string,
      unknown
    >;
  const apply = (...list: ReturnType<typeof set>[]) =>
    list.reduce((d, a) => reducer(d, a), initialized());
  const favorite = (id: string, position = 1) =>
    set({
      key: "favorites",
      scope: "ws-1",
      itemId: id,
      value: json({ id, kind: "view", position }),
    });

  it("sets and removes an account-wide value", () => {
    let document = apply(
      set({ key: "issue.openMode", value: json("page") }),
      set({ key: "confirmGitHubStateChange", value: json(false) }),
      set({
        key: "issue.statusHistory",
        value: json({ open: true, view: "timeline" }),
      }),
    );
    expect(prefs(document)).toStrictEqual({
      "issue.openMode": "page",
      confirmGitHubStateChange: false,
      "issue.statusHistory": { open: true, view: "timeline" },
    });
    document = reducer(document, set({ key: "issue.openMode", value: null }));
    expect(prefs(document)).not.toHaveProperty(["issue.openMode"]);
  });

  it("sets and removes a value nested under a workspace or project", () => {
    let document = apply(
      set({ key: "lastProject", scope: "ws-1", value: json("project-1") }),
      set({ key: "lastProject", scope: "ws-2", value: json("project-9") }),
      set({
        key: "viewTabs:workspace",
        scope: "ws-1",
        value: json({ order: ["v1", "v2"], hidden: ["v2"] }),
      }),
      set({
        key: "cycles.layout",
        scope: "project-1",
        value: json("timeline"),
      }),
    );
    expect(prefs(document)).toStrictEqual({
      lastProject: { "ws-1": "project-1", "ws-2": "project-9" },
      "viewTabs:workspace": { "ws-1": { order: ["v1", "v2"], hidden: ["v2"] } },
      "cycles.layout": { "project-1": "timeline" },
    });
    document = reducer(
      document,
      set({ key: "lastProject", scope: "ws-1", value: null }),
    );
    expect(prefs(document).lastProject).toStrictEqual({ "ws-2": "project-9" });
  });

  it("keeps both of two favorites written on different devices, in either order", () => {
    const deviceA = favorite("view-a", 1);
    const deviceB = favorite("view-b", 2);
    for (const document of [apply(deviceA, deviceB), apply(deviceB, deviceA)]) {
      expect(
        (prefs(document).favorites as Record<string, { id: string }[]>)["ws-1"]
          .map((f) => f.id)
          .sort(),
      ).toStrictEqual(["view-a", "view-b"]);
    }
  });

  it("replaces and removes one item of a list", () => {
    let document = apply(favorite("view-a", 1), favorite("view-a", 5));
    expect(prefs(document).favorites).toStrictEqual({
      "ws-1": [{ id: "view-a", kind: "view", position: 5 }],
    });
    document = reducer(
      document,
      set({ key: "favorites", scope: "ws-1", itemId: "view-a", value: null }),
    );
    expect(prefs(document).favorites).toStrictEqual({ "ws-1": [] });
  });

  it("drops the oldest recent issue when the list is full", () => {
    const recent = (id: string, minute: number) =>
      set({
        key: "recentIssues",
        scope: "ws-1",
        itemId: id,
        value: json({
          id,
          at: `2026-12-01T10:${String(minute).padStart(2, "0")}:00.000Z`,
        }),
      });
    const document = apply(
      ...[3, 1, 2, 4, 5, 6, 7, 8, 9, 10].map((m) => recent(`t${m}`, m)),
      recent("t11", 11),
      recent("t5", 12),
    );
    const ids = (
      prefs(document).recentIssues as Record<string, { id: string }[]>
    )["ws-1"].map((t) => t.id);
    expect(ids).toHaveLength(10);
    expect(ids).not.toContain("t1");
    expect(ids).toContain("t11");
    expect(ids.at(-1)).toBe("t5");
  });

  // AC 03-2
  it("refuses a new item in a full list with PreferenceInvalid, and accepts a replacement", () => {
    const hide = (id: string) =>
      set({
        key: "starredProjects",
        scope: "ws-1",
        itemId: id,
        value: json({ id, position: 0 }),
      });
    const full = apply(...Array.from({ length: 50 }, (_, i) => hide(`p${i}`)));
    expect(lastOperation(full).error).toBeUndefined();
    expect(lastOperation(reducer(full, hide("p0"))).error).toBeUndefined();
    expectRejected(reducer, full, hide("p50"), "PreferenceInvalid");
  });

  // AC 03-2
  it.each([
    ["an unknown key", { key: "theme", value: json("dark") }],
    ["a malformed value", { key: "issue.openMode", value: "{" }],
    [
      "a value of the wrong shape",
      { key: "issue.openMode", value: json("tab") },
    ],
    [
      "a value over 16 KB",
      { key: "lastProject", scope: "ws", value: json("x".repeat(16 * 1024)) },
    ],
    [
      "a scope on an account-wide key",
      { key: "issue.openMode", scope: "ws", value: json("page") },
    ],
    ["no scope on a nested key", { key: "lastProject", value: json("p") }],
    [
      "an itemId on a whole value",
      { key: "lastProject", scope: "ws", itemId: "p", value: json("p") },
    ],
    [
      "no itemId on a list item",
      { key: "hiddenProjects", scope: "ws", value: json({ id: "p" }) },
    ],
    [
      "an item whose id isn't itemId",
      {
        key: "hiddenProjects",
        scope: "ws",
        itemId: "p",
        value: json({ id: "q" }),
      },
    ],
    [
      "an item with an extra field",
      {
        key: "hiddenProjects",
        scope: "ws",
        itemId: "p",
        value: json({ id: "p", x: 1 }),
      },
    ],
    [
      "an item missing a field",
      {
        key: "starredProjects",
        scope: "ws",
        itemId: "p",
        value: json({ id: "p", rank: 1 }),
      },
    ],
    [
      "a list instead of an item",
      {
        key: "hiddenProjects",
        scope: "ws",
        itemId: "p",
        value: json([{ id: "p" }]),
      },
    ],
    [
      "a recent item with a bad time",
      {
        key: "recentProjects",
        scope: "ws",
        itemId: "p",
        value: json({ id: "p", at: "yesterday" }),
      },
    ],
    [
      "a tab order with a repeat",
      { key: "initiatives.tabOrder", scope: "ws", value: json(["a", "a"]) },
    ],
    [
      "a tab order that is not a list",
      { key: "initiatives.tabOrder", scope: "ws", value: json("a") },
    ],
    [
      "a project order with a repeat",
      { key: "projectOrder", scope: "ws", value: json(["p-1", "p-1"]) },
    ],
    [
      "a project order of more than 200 projects",
      {
        key: "projectOrder",
        scope: "ws",
        value: json(Array.from({ length: 201 }, (_, i) => `p-${i}`)),
      },
    ],
    [
      "a project order without its workspace",
      { key: "projectOrder", value: json(["p-1"]) },
    ],
    [
      "a malformed view tabs key",
      { key: "viewTabs:", scope: "ws", value: json({ order: [], hidden: [] }) },
    ],
  ])("fails with PreferenceInvalid for %s", (_, input) => {
    expectRejected(reducer, initialized(), set(input), "PreferenceInvalid");
  });

  it("accepts every other key of 03 with a value of its shape", () => {
    const document = apply(
      set({
        key: "hiddenProjects",
        scope: "ws",
        itemId: "p",
        value: json({ id: "p" }),
      }),
      set({
        key: "recentProjects",
        scope: "ws",
        itemId: "p",
        value: json({ id: "p", at: AT }),
      }),
      set({ key: "issue.activityOrder", value: json("newest") }),
      set({
        key: "initiatives.tabOrder",
        scope: "ws",
        value: json(["active", "planned"]),
      }),
      set({ key: "initiatives.lastTab", scope: "ws", value: json("active") }),
      set({
        key: "dashboards.lastTab",
        scope: "project-1",
        value: json("dash-1"),
      }),
      set({
        key: "notifications.desktop.types",
        value: json(["assigned", "mentioned"]),
      }),
      set({ key: "notifications.desktopPrompt", value: json("dismissed") }),
      set({
        key: "projectOrder",
        scope: "ws",
        value: json(Array.from({ length: 200 }, (_, i) => `p-${i}`)),
      }),
    );
    expect(
      document.operations.global.filter((o) => o.error !== undefined),
    ).toStrictEqual([]);
    expect(Object.keys(prefs(document))).toHaveLength(9);
  });
});

describe("devices", () => {
  const register = (id: string, key = `did:key:${id}`, when = at) =>
    actions.registerDevice({
      id,
      label: `Laptop ${id}`,
      switchboardKey: key,
      at: when,
    });
  const withDevice = () => reducer(initialized(), register("d1"));

  it("registers a device with its registration time and no last seen or revocation", () => {
    expect(withDevice().state.global.devices).toStrictEqual([
      {
        id: "d1",
        label: "Laptop d1",
        switchboardKey: "did:key:d1",
        registeredAt: AT,
        lastSeenAt: null,
        revokedAt: null,
      },
    ]);
  });

  // AC 03-2
  it("fails REGISTER_DEVICE with DuplicateDevice for a known id or key, revoked or not", () => {
    const revoked = reducer(
      withDevice(),
      actions.revokeDevice({ id: "d1", at }),
    );
    for (const document of [withDevice(), revoked]) {
      expectRejected(
        reducer,
        document,
        register("d1", "did:key:other"),
        "DuplicateDevice",
      );
      expectRejected(
        reducer,
        document,
        register("d2", "did:key:d1"),
        "DuplicateDevice",
      );
    }
  });

  it("records the last time a device was seen", () => {
    const document = reducer(
      withDevice(),
      actions.touchDevice({ id: "d1", at: LATER }),
    );
    expect(document.state.global.devices[0].lastSeenAt).toBe(LATER);
  });

  it("revokes a device once and keeps the first revocation time", () => {
    const once = reducer(withDevice(), actions.revokeDevice({ id: "d1", at }));
    const twice = reducer(once, actions.revokeDevice({ id: "d1", at: LATER }));
    expect(twice.state.global.devices[0].revokedAt).toBe(AT);
  });

  it("does not move the last seen time of a revoked device", () => {
    const revoked = reducer(
      withDevice(),
      actions.revokeDevice({ id: "d1", at }),
    );
    const touched = reducer(
      revoked,
      actions.touchDevice({ id: "d1", at: LATER }),
    );
    expect(touched.state.global.devices[0].lastSeenAt).toBeNull();
  });

  // AC 03-2
  it("fails TOUCH_DEVICE and REVOKE_DEVICE with DeviceNotFound", () => {
    expectRejected(
      reducer,
      initialized(),
      actions.touchDevice({ id: "nope", at }),
      "DeviceNotFound",
    );
    expectRejected(
      reducer,
      initialized(),
      actions.revokeDevice({ id: "nope", at }),
      "DeviceNotFound",
    );
  });
});

describe("SET_DISPLAY_NAME", () => {
  it("sets the trimmed name and replaces it", () => {
    const named = reducer(
      initialized(),
      actions.setDisplayName({ displayName: "  Maya Okafor ", at }),
    );
    expect(named.state.global.displayName).toBe("Maya Okafor");
    const renamed = reducer(
      named,
      actions.setDisplayName({ displayName: "Maya O.", at: LATER }),
    );
    expect(renamed.state.global.displayName).toBe("Maya O.");
  });

  it("accepts 60 characters and refuses an empty name or 61 characters", () => {
    expect(
      reducer(
        initialized(),
        actions.setDisplayName({ displayName: "x".repeat(60), at }),
      ).state.global.displayName,
    ).toHaveLength(60);
    for (const displayName of ["", "   ", "x".repeat(61)])
      expectRejected(
        reducer,
        initialized(),
        actions.setDisplayName({ displayName, at }),
        "DisplayNameInvalid",
      );
  });
});
