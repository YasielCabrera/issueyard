// The account registry on a home (04 "Changing home", 18 "Account registry
// (home)"): `createAccount` with `import`, `changeHome`, `addMembership`,
// `removeMembership`, and the NOT_HOME answers of a home the account left.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addV1Home, versionOf } from "../harness/device/accounts.js";
import { post } from "../harness/device/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import { startTracker, type Tracker } from "../harness/tracker/index.js";

let oldHome: Tracker;
let newHome: Tracker;
let aliceOld: TestIdentity;
let aliceNew: TestIdentity;
let bobNew: TestIdentity;
const ALLOWED = "ISSUEYARD_ALLOWED_ACCOUNTS";

const ACCOUNT = `{ account { documentId homeUrl memberships { workspaceId slug name ownerUrl leftAt } } }`;
const ADD = `mutation ($input: MembershipInput!) { addMembership(input: $input) { memberships { workspaceId slug name ownerUrl leftAt } } }`;
const REMOVE = `mutation ($id: PHID!) { removeMembership(workspaceId: $id) { memberships { workspaceId leftAt } } }`;
const IMPORT = `mutation ($import: AccountImport) { createAccount(import: $import) { homeUrl memberships { workspaceId slug name } } }`;
const CHANGE = `mutation ($url: URL!) { changeHome(homeUrl: $url) { homeUrl } }`;
const REGISTER = `mutation ($input: DeviceInput!) { registerDevice(input: $input) }`;

const membership = (n: number, ownerUrl = "https://owner.example.com") => ({
  workspaceId: `ws-${n}`,
  driveId: `drive-${n}`,
  ownerUrl,
  slug: `team-${n}`,
  name: `Team ${n}`,
});

const codeOf = (result: {
  errors: { extensions?: Record<string, unknown> }[];
}) => result.errors[0]?.extensions?.code;

beforeAll(async () => {
  oldHome = await startTracker();
  newHome = await startTracker();
  aliceOld = await oldHome.identity("alice");
  aliceNew = await newHome.identity("alice");
  bobNew = await newHome.identity("bob");
  await oldHome.call(`mutation { createAccount { address } }`, {}, aliceOld);
}, 300_000);

afterAll(async () => {
  delete process.env[ALLOWED];
  await Promise.all([oldHome?.stop(), newHome?.stop()]);
});

describe("the account registry on its home", () => {
  it("adds a membership once, refreshes it on a retry and records leaving", async () => {
    const first = await oldHome.call(ADD, { input: membership(1) }, aliceOld);
    expect(first.errors).toEqual([]);
    const retry = await oldHome.call<{
      addMembership: { memberships: { name: string }[] };
    }>(
      ADD,
      { input: { ...membership(1), name: "Team One", slug: "team-one" } },
      aliceOld,
    );
    expect(retry.data!.addMembership.memberships).toEqual([
      expect.objectContaining({
        name: "Team One",
        slug: "team-one",
        leftAt: null,
      }),
    ]);
    await oldHome.call(ADD, { input: membership(2) }, aliceOld);
    const removed = await oldHome.call<{
      removeMembership: {
        memberships: { workspaceId: string; leftAt: string | null }[];
      };
    }>(REMOVE, { id: "ws-2" }, aliceOld);
    const left = removed.data!.removeMembership.memberships.find(
      (m) => m.workspaceId === "ws-2",
    );
    expect(left?.leftAt).not.toBeNull();
  });

  it("refuses a membership that isn't there and an insecure owner URL", async () => {
    expect(codeOf(await oldHome.call(REMOVE, { id: "ws-404" }, aliceOld))).toBe(
      "MEMBERSHIP_NOT_FOUND",
    );
    expect(
      codeOf(
        await oldHome.call(
          ADD,
          { input: membership(3, "http://owner.example.com") },
          aliceOld,
        ),
      ),
    ).toBe("INVALID_INPUT");
  });

  it("answers ACCOUNT_NOT_FOUND to an account the home doesn't hold", async () => {
    const stranger = await oldHome.identity("dave");
    expect(
      codeOf(await oldHome.call(ADD, { input: membership(4) }, stranger)),
    ).toBe("ACCOUNT_NOT_FOUND");
    expect(codeOf(await oldHome.call(REMOVE, { id: "ws-1" }, stranger))).toBe(
      "ACCOUNT_NOT_FOUND",
    );
    expect(
      codeOf(
        await oldHome.call(CHANGE, { url: newHome.switchboard.url }, stranger),
      ),
    ).toBe("ACCOUNT_NOT_FOUND");
  });
});

describe("the account's name (03 Account, 18 setAccountName)", () => {
  const NAME = `mutation ($name: String!) { setAccountName(displayName: $name) { displayName } }`;

  it("sets the account's trimmed name and refuses an empty one", async () => {
    const maya = await oldHome.identity("maya");
    await oldHome.call(`mutation { createAccount { address } }`, {}, maya);
    const named = await oldHome.call<{
      setAccountName: { displayName: string };
    }>(NAME, { name: "  Maya Okafor " }, maya);
    expect(named.data!.setAccountName.displayName).toBe("Maya Okafor");
    expect(codeOf(await oldHome.call(NAME, { name: "   " }, maya))).toBe(
      "DISPLAY_NAME_INVALID",
    );
    const account = await oldHome.call<{ account: { displayName: string } }>(
      `{ account { displayName } }`,
      {},
      maya,
    );
    expect(account.data!.account.displayName).toBe("Maya Okafor");
  });

  it("upgrades an account born at v1 before its first name", async () => {
    const erin = await oldHome.identity("erin");
    const { documentId } = await addV1Home(oldHome, erin.address);
    const named = await oldHome.call(NAME, { name: "Erin" }, erin);
    expect(named.errors).toEqual([]);
    expect(await versionOf(oldHome.switchboard.client, documentId)).toBe(3);
  }, 30_000);
});

describe("the account registry without a token", () => {
  it.each([
    ["createAccount", IMPORT, { import: null }],
    ["changeHome", CHANGE, { url: "https://home.example.com" }],
    ["addMembership", ADD, { input: membership(1) }],
    ["removeMembership", REMOVE, { id: "ws-1" }],
  ])("answers %s with 401", async (_, query, variables) => {
    const result = await post(
      `${oldHome.switchboard.url}/graphql/issueyard`,
      null,
      query,
      variables,
    );
    expect(result.status).toBe(401);
  });
});

describe("changing home", () => {
  // AC 04-15
  it("refuses an address the new home's allowlist doesn't list, and changes nothing", async () => {
    process.env[ALLOWED] = bobNew.address;
    try {
      const refused = await newHome.call(IMPORT, { import: null }, aliceNew);
      expect(codeOf(refused)).toBe("ACCOUNT_NOT_ALLOWED");
      const imported = await newHome.call(
        IMPORT,
        { import: { memberships: [membership(1)] } },
        aliceNew,
      );
      expect(codeOf(imported)).toBe("ACCOUNT_NOT_ALLOWED");
    } finally {
      delete process.env[ALLOWED];
    }
    const none = await newHome.call<{ account: unknown }>(
      ACCOUNT,
      {},
      aliceNew,
    );
    expect(none.data!.account).toBeNull();
    const old = await oldHome.call<{ account: { homeUrl: string } }>(
      ACCOUNT,
      {},
      aliceOld,
    );
    expect(old.data!.account.homeUrl).toBe(oldHome.switchboard.url);
  });

  // AC 04-15
  it("creates the account with the imported memberships and preferences, and returns an existing one unchanged", async () => {
    const preferences = {
      "issue.openMode": "page",
      lastProject: { "ws-1": "project-1" },
      favorites: { "ws-1": [{ id: "v1", kind: "view", position: 1 }] },
      "not a key": true,
      hiddenProjects: { "ws-1": [{ id: "p", extra: 1 }] },
    };
    const imported = await newHome.call<{
      createAccount: {
        homeUrl: string;
        memberships: { workspaceId: string }[];
      };
    }>(
      IMPORT,
      {
        import: {
          preferences,
          memberships: [membership(1), membership(1), membership(5)],
        },
      },
      aliceNew,
    );
    expect(imported.errors).toEqual([]);
    expect(imported.data!.createAccount.homeUrl).toBe(newHome.switchboard.url);
    expect(
      imported.data!.createAccount.memberships.map((m) => m.workspaceId).sort(),
    ).toEqual(["ws-1", "ws-5"]);

    const account = (
      await newHome.call<{ account: { documentId: string } }>(
        ACCOUNT,
        {},
        aliceNew,
      )
    ).data!.account;
    const document = await newHome.switchboard.client.read.get(
      account.documentId,
    );
    const stored: unknown = JSON.parse(
      (document.state as unknown as { global: { preferences: string } }).global
        .preferences,
    );
    expect(stored).toEqual({
      "issue.openMode": "page",
      lastProject: { "ws-1": "project-1" },
      favorites: { "ws-1": [{ id: "v1", kind: "view", position: 1 }] },
    });

    const again = await newHome.call<{
      createAccount: { memberships: unknown[] };
    }>(IMPORT, { import: { memberships: [membership(9)] } }, aliceNew);
    expect(again.data!.createAccount.memberships).toHaveLength(2);
  });

  it("imports no more than 500 memberships", async () => {
    const result = await newHome.call(
      IMPORT,
      {
        import: {
          memberships: Array.from({ length: 501 }, (_, n) =>
            membership(n + 100),
          ),
        },
      },
      bobNew,
    );
    expect(codeOf(result)).toBe("LIMIT_EXCEEDED");
  });

  // AC 04-15, AC 18-12
  it("makes the old home answer NOT_HOME with the new home's URL, and lets another device follow homeUrl", async () => {
    const changed = await oldHome.call<{ changeHome: { homeUrl: string } }>(
      CHANGE,
      { url: newHome.switchboard.url },
      aliceOld,
    );
    expect(changed.errors).toEqual([]);
    expect(changed.data!.changeHome.homeUrl).toBe(newHome.switchboard.url);

    const added = await oldHome.call(ADD, { input: membership(6) }, aliceOld);
    expect(codeOf(added)).toBe("NOT_HOME");
    expect(added.errors[0]?.extensions?.homeUrl).toBe(newHome.switchboard.url);
    expect(codeOf(await oldHome.call(REMOVE, { id: "ws-1" }, aliceOld))).toBe(
      "NOT_HOME",
    );
    expect(
      codeOf(
        await oldHome.call(
          REGISTER,
          {
            input: {
              id: "d1",
              label: "Laptop",
              switchboardKey: aliceOld.appKey,
              clientVersion: "1.0.0",
            },
          },
          aliceOld,
        ),
      ),
    ).toBe("NOT_HOME");

    // A second device that still points at the old home reads the account
    // there and finds the new URL.
    const followed = await oldHome.call<{ account: { homeUrl: string } }>(
      ACCOUNT,
      {},
      aliceOld,
    );
    expect(followed.data!.account.homeUrl).toBe(newHome.switchboard.url);
    // The new home takes the registry.
    expect(
      codeOf(await newHome.call(ADD, { input: membership(7) }, aliceNew)),
    ).toBeUndefined();
  });

  it("repeats changeHome harmlessly and refuses a move to another home from the old one", async () => {
    const repeat = await oldHome.call(
      CHANGE,
      { url: newHome.switchboard.url },
      aliceOld,
    );
    expect(repeat.errors).toEqual([]);
    const other = await oldHome.call(
      CHANGE,
      { url: "https://third.example.com" },
      aliceOld,
    );
    expect(codeOf(other)).toBe("NOT_HOME");
  });

  it("refuses a home that is neither https nor loopback, and the home it already is", async () => {
    expect(
      codeOf(
        await newHome.call(
          CHANGE,
          { url: "http://home.example.com" },
          aliceNew,
        ),
      ),
    ).toBe("INVALID_INPUT");
    expect(
      codeOf(
        await newHome.call(CHANGE, { url: newHome.switchboard.url }, aliceNew),
      ),
    ).toBeUndefined();
  });
});
