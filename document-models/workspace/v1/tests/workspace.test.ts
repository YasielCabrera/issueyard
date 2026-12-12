import { describe, expect, it } from "vitest";
import {
  ALICE,
  AT,
  BOB,
  BOT,
  LATER,
  expectRejected,
  lastOperation,
} from "../../../shared/testing.js";
import { WorkspaceV1 } from "../../index.js";

const { actions, reducer, utils } = WorkspaceV1;
const at = AT;
const rosters = {
  owners: "roster-owners",
  admins: "roster-admins",
  members: "roster-members",
  guests: "roster-guests",
  bots: "roster-bots",
};
const switchboard = {
  address: BOT,
  appKey: "did:key:bot",
  url: "http://127.0.0.1:4001",
};
const initInput = {
  name: "Acme",
  slug: "acme",
  switchboard,
  rosters,
  settings: { autoWatch: true },
  at,
};
const initialized = () =>
  reducer(utils.createDocument(), actions.initWorkspace(initInput));

describe("INIT_WORKSPACE", () => {
  it("records the name, slug, owning Switchboard, rosters and settings", () => {
    const document = reducer(
      utils.createDocument(),
      actions.initWorkspace({
        ...initInput,
        name: " Acme ",
        switchboard: { appKey: "did:key:bot" },
      }),
    );
    expect(lastOperation(document).error).toBeUndefined();
    expect(document.state.global).toMatchObject({
      name: "Acme",
      slug: "acme",
      switchboard: { address: null, appKey: "did:key:bot", url: null },
      rosters,
      settings: { defaultProjectId: null, autoWatch: true },
    });
  });

  // AC 03-6
  it("refuses a second INIT_WORKSPACE and changes nothing", () => {
    expectRejected(
      reducer,
      initialized(),
      actions.initWorkspace({ ...initInput, name: "Other" }),
      "AlreadyInitialized",
    );
  });

  // AC 03-2
  it.each([
    ["NameInvalid", { name: " " }],
    ["NameInvalid", { name: "x".repeat(81) }],
    ["SlugInvalid", { slug: "Acme" }],
    ["SlugInvalid", { slug: "a" }],
    ["SlugInvalid", { slug: "1acme" }],
    ["SlugInvalid", { slug: "a".repeat(41) }],
    ["SlugInvalid", { slug: "settings" }],
  ] as const)("fails with %s", (name, override) => {
    expectRejected(
      reducer,
      utils.createDocument(),
      actions.initWorkspace({ ...initInput, ...override }),
      name,
    );
  });
});

describe("workspace details", () => {
  it("renames and changes the slug", () => {
    const document = [
      actions.setWorkspaceName({ name: " Acme Inc ", at }),
      actions.setWorkspaceSlug({ slug: "acme-inc", at }),
    ].reduce((d, a) => reducer(d, a), initialized());
    expect(document.state.global).toMatchObject({
      name: "Acme Inc",
      slug: "acme-inc",
    });
  });

  // AC 03-2
  it("fails SET_WORKSPACE_NAME with NameInvalid and SET_WORKSPACE_SLUG with SlugInvalid", () => {
    expectRejected(
      reducer,
      initialized(),
      actions.setWorkspaceName({ name: "", at }),
      "NameInvalid",
    );
    expectRejected(
      reducer,
      initialized(),
      actions.setWorkspaceSlug({ slug: "api", at }),
      "SlugInvalid",
    );
  });

  it("sets, keeps and clears the appearance", () => {
    let document = reducer(
      initialized(),
      actions.setWorkspaceAppearance({ icon: "rocket", color: "#AbCdEf", at }),
    );
    expect(document.state.global).toMatchObject({
      icon: "rocket",
      color: "#AbCdEf",
    });
    document = reducer(
      document,
      actions.setWorkspaceAppearance({ color: null, at }),
    );
    expect(document.state.global).toMatchObject({
      icon: "rocket",
      color: null,
    });
    document = reducer(
      document,
      actions.setWorkspaceAppearance({ icon: "star", at }),
    );
    expect(document.state.global).toMatchObject({ icon: "star", color: null });
  });

  // AC 03-2
  it("fails SET_WORKSPACE_APPEARANCE with ColorInvalid", () => {
    expectRejected(
      reducer,
      initialized(),
      actions.setWorkspaceAppearance({ color: "#12345", at }),
      "ColorInvalid",
    );
  });

  it("keeps an uploaded logo as the icon", () => {
    const logo = "data:image/png;base64,iVBORw0KGgo=";
    const document = reducer(
      initialized(),
      actions.setWorkspaceAppearance({ icon: logo, at }),
    );
    expect(document.state.global.icon).toBe(logo);
  });

  // AC 03-2
  it.each([
    ["an SVG data URL", "data:image/svg+xml;base64,PHN2Zz4="],
    ["a non-image data URL", "data:text/html;base64,PGI+"],
    ["an icon over 32 KiB", `data:image/png;base64,${"A".repeat(32_768)}`],
  ])("fails SET_WORKSPACE_APPEARANCE with IconInvalid for %s", (_, icon) => {
    expectRejected(
      reducer,
      initialized(),
      actions.setWorkspaceAppearance({ icon, at }),
      "IconInvalid",
    );
  });

  it("changes the settings it is given", () => {
    let document = reducer(
      initialized(),
      actions.setWorkspaceSettings({ defaultProjectId: "project-1", at }),
    );
    expect(document.state.global.settings).toStrictEqual({
      defaultProjectId: "project-1",
      autoWatch: true,
    });
    document = reducer(
      document,
      actions.setWorkspaceSettings({
        defaultProjectId: null,
        autoWatch: false,
        at,
      }),
    );
    expect(document.state.global.settings).toStrictEqual({
      defaultProjectId: null,
      autoWatch: false,
    });
    document = reducer(
      document,
      actions.setWorkspaceSettings({ autoWatch: true, at }),
    );
    expect(document.state.global.settings).toStrictEqual({
      defaultProjectId: null,
      autoWatch: true,
    });
  });
});

describe("SET_SWITCHBOARD", () => {
  it("keeps the previous identity in formerSwitchboards when the app key changes", () => {
    const next = {
      address: ALICE,
      appKey: "did:key:cloud",
      url: "https://iy.example.com",
    };
    const document = reducer(
      initialized(),
      actions.setSwitchboard({ switchboard: next, at: LATER }),
    );
    expect(document.state.global.switchboard).toStrictEqual(next);
    expect(document.state.global.formerSwitchboards).toStrictEqual([
      { ...switchboard, replacedAt: LATER },
    ]);
  });

  it("changes the URL without recording a former identity", () => {
    const document = reducer(
      initialized(),
      actions.setSwitchboard({
        switchboard: { ...switchboard, url: "http://127.0.0.1:4002" },
        at,
      }),
    );
    expect(document.state.global.switchboard.url).toBe("http://127.0.0.1:4002");
    expect(document.state.global.formerSwitchboards).toStrictEqual([]);
  });

  // AC 03-2
  it("fails with SwitchboardUnchanged", () => {
    expectRejected(
      reducer,
      initialized(),
      actions.setSwitchboard({
        switchboard: {
          ...switchboard,
          address: BOT.toUpperCase().replace("0X", "0x"),
        },
        at,
      }),
      "SwitchboardUnchanged",
    );
  });
});

describe("project registry", () => {
  const entry = (id: string, key: string | null, restricted = false) => ({
    id,
    projectId: `project-${id}`,
    key,
    driveId: restricted ? `drive-${id}` : "drive-ws",
    restricted,
    rosterId: restricted ? `roster-${id}` : null,
    archived: false,
  });
  const registered = () =>
    [
      actions.registerProject({ entry: entry("e1", "IY"), at }),
      actions.registerProject({ entry: entry("e2", null, true), at }),
    ].reduce((d, a) => reducer(d, a), initialized());

  it("registers projects, keeping no key for a restricted one", () => {
    const document = reducer(
      registered(),
      actions.registerProject({ entry: { ...entry("e3", "SEC", true) }, at }),
    );
    expect(document.state.global.projects.map((p) => p.key)).toStrictEqual([
      "IY",
      null,
      null,
    ]);
    expect(document.state.global.projects[2].rosterId).toBe("roster-e3");
  });

  // AC 03-2
  it("fails REGISTER_PROJECT with DuplicateProject and DuplicateKey", () => {
    expectRejected(
      reducer,
      registered(),
      actions.registerProject({ entry: entry("e1", "OPS"), at }),
      "DuplicateProject",
    );
    expectRejected(
      reducer,
      registered(),
      actions.registerProject({
        entry: { ...entry("e9", "OPS"), projectId: "project-e1" },
        at,
      }),
      "DuplicateProject",
    );
    expectRejected(
      reducer,
      registered(),
      actions.registerProject({ entry: entry("e3", "iy"), at }),
      "DuplicateKey",
    );
  });

  it("updates an entry's key and archived flag", () => {
    let document = reducer(
      registered(),
      actions.updateProjectEntry({ id: "e1", key: "OPS", archived: true, at }),
    );
    expect(document.state.global.projects[0]).toMatchObject({
      key: "OPS",
      archived: true,
    });
    document = reducer(
      document,
      actions.updateProjectEntry({ id: "e2", key: "SEC", at }),
    );
    expect(document.state.global.projects[1].key).toBeNull();
  });

  // AC 03-2
  it("fails UPDATE_PROJECT_ENTRY with EntryNotFound and DuplicateKey", () => {
    const document = reducer(
      registered(),
      actions.registerProject({ entry: entry("e3", "OPS"), at }),
    );
    expectRejected(
      reducer,
      document,
      actions.updateProjectEntry({ id: "missing", archived: true, at }),
      "EntryNotFound",
    );
    expectRejected(
      reducer,
      document,
      actions.updateProjectEntry({ id: "e3", key: "IY", at }),
      "DuplicateKey",
    );
  });
});

describe("member profiles", () => {
  const profile = (address: string, handle: string, extra = {}) => ({
    id: `member-${handle}`,
    address,
    handle,
    joinedAt: AT,
    ...extra,
  });
  const withAlice = () =>
    reducer(
      initialized(),
      actions.upsertMemberProfile({ profile: profile(ALICE, "alice"), at }),
    );

  it("adds a profile, then replaces it for the same address", () => {
    let document = withAlice();
    expect(document.state.global.members).toStrictEqual([
      {
        id: "member-alice",
        address: ALICE,
        handle: "alice",
        displayName: null,
        avatarUrl: null,
        githubLogin: null,
        githubUserId: null,
        autoWatch: null,
        joinedAt: AT,
      },
    ]);
    document = reducer(
      document,
      actions.upsertMemberProfile({
        profile: profile(ALICE.toUpperCase().replace("0X", "0x"), "alice", {
          id: "member-alice",
          displayName: "Alice",
          autoWatch: false,
        }),
        at,
      }),
    );
    expect(document.state.global.members).toHaveLength(1);
    expect(document.state.global.members[0]).toMatchObject({
      address: ALICE,
      displayName: "Alice",
      autoWatch: false,
    });
  });

  // AC 03-2
  it("fails UPSERT_MEMBER_PROFILE with HandleInvalid and DuplicateHandle", () => {
    for (const handle of ["Alice", "-alice", "a".repeat(40), ""]) {
      expectRejected(
        reducer,
        withAlice(),
        actions.upsertMemberProfile({ profile: profile(BOB, handle), at }),
        "HandleInvalid",
      );
    }
    expectRejected(
      reducer,
      withAlice(),
      actions.upsertMemberProfile({ profile: profile(BOB, "alice"), at }),
      "DuplicateHandle",
    );
  });

  it("removes a profile", () => {
    const document = reducer(
      withAlice(),
      actions.removeMemberProfile({ address: ALICE, at }),
    );
    expect(document.state.global.members).toStrictEqual([]);
  });

  // AC 03-2
  it("fails REMOVE_MEMBER_PROFILE with MemberNotFound", () => {
    expectRejected(
      reducer,
      withAlice(),
      actions.removeMemberProfile({ address: BOB, at }),
      "MemberNotFound",
    );
  });
});
