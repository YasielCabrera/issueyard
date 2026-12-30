// Roles and the membership lifecycle on a Switchboard with the enforcement
// flags on (04 "Role rules", "Leaving", "Removing a member", "Deleting a
// workspace"; 18 "Members (owner)"): the bot writes the rosters, and the
// permission tables follow before each mutation returns.
import type { DocumentPermissionService } from "@powerhousedao/reactor-api";
import { generateId } from "document-model";
import { beforeAll, describe, expect, it, vi } from "vitest";
import {
  readRosterOperations,
  rosterMembers,
} from "../../subgraphs/issueyard/roster-sync.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  startTracker,
  until,
  type GraphQLResult,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

let tracker: Tracker;
let tables: DocumentPermissionService;
let alice: TestIdentity;
let bob: TestIdentity;
let carol: TestIdentity;
let dave: TestIdentity;
let erin: TestIdentity;
let frank: TestIdentity;
let mallory: TestIdentity;
let team: TrackerWorkspace;
let restricted: { projectId: string; driveId: string; rosterId: string };

const SET_ROLE = `mutation ($input: SetRoleInput!) { setRole(input: $input) }`;
const REMOVE = `mutation ($workspaceId: PHID!, $address: EthereumAddress!) { removeMember(workspaceId: $workspaceId, address: $address) }`;
const LEAVE = `mutation ($workspaceId: PHID!) { leaveWorkspace(workspaceId: $workspaceId) }`;
const DELETE = `mutation ($workspaceId: PHID!, $confirmSlug: String!) { deleteWorkspace(workspaceId: $workspaceId, confirmSlug: $confirmSlug) }`;
const CREATE_INVITE = `mutation ($input: CreateInviteInput!) { createInvite(input: $input) { id url } }`;
const PREVIEW = `query ($token: String!) { invite(token: $token) { state } }`;
const ACCEPT = `mutation ($token: String!) { acceptInvite(token: $token) { workspaceId } }`;
const SLUG = `mutation ($workspaceId: PHID!, $slug: String!) { setWorkspaceSlug(workspaceId: $workspaceId, slug: $slug) }`;
const HANDLE = `mutation ($workspaceId: PHID!, $handle: String!) { setHandle(workspaceId: $workspaceId, handle: $handle) }`;
const STATUS = `query ($workspaceId: PHID!) { membershipStatus(workspaceId: $workspaceId) { state slug name } }`;
const MEMBERSHIPS = `query { myMemberships { workspaceId slug name role restrictedDriveIds } }`;
const ACCOUNT = `query { account { memberships { workspaceId leftAt } } }`;
const SERVER_INFO = `query { serverInfo { trustedTeamMode } }`;
const CREATE_RESTRICTED = `mutation ($workspaceId: PHID!, $key: String!) {
  createProject(input: { workspaceId: $workspaceId, key: $key, name: $key, restricted: true }) { projectId driveId }
}`;

const code = (result: GraphQLResult) =>
  result.errors[0]?.extensions?.code as string | undefined;

function expectOk<T>(result: GraphQLResult<T>): T {
  expect(result.errors).toEqual([]);
  return result.data!;
}

const setRole = (
  caller: TestIdentity,
  workspace: TrackerWorkspace,
  member: TestIdentity,
  role: string,
  projectIds?: string[],
) =>
  tracker.call(
    SET_ROLE,
    {
      input: {
        workspaceId: workspace.workspaceId,
        address: member.address,
        role,
        ...(projectIds ? { projectIds } : {}),
      },
    },
    caller,
  );

const lower = (identity: TestIdentity) => identity.address.toLowerCase();

async function rosterOf(rosterId: string) {
  const roster = await tracker.switchboard.client.read.get(rosterId);
  return (roster.state as unknown as { global: { members: string[] } }).global
    .members;
}

const permission = (driveId: string, identity: TestIdentity) =>
  tables.getUserPermission(driveId, lower(identity));

async function workspaceState(workspaceId: string) {
  const document = await tracker.switchboard.client.read.get(workspaceId);
  return (
    document.state as unknown as {
      global: {
        slug: string;
        members: { address: string; handle: string }[];
        projects: { projectId: string; key: string | null; rosterId: string }[];
        switchboard: { appKey: string };
      };
    }
  ).global;
}

async function setupMembers() {
  tracker = await startTracker();
  [alice, bob, carol, dave, erin, frank, mallory] = await Promise.all(
    ["alice", "bob", "carol", "dave", "erin", "frank", "mallory"].map((name) =>
      tracker.identity(name),
    ),
  );
  tables = (
    tracker.switchboard.handle as unknown as {
      api: { documentPermissionService: DocumentPermissionService };
    }
  ).api.documentPermissionService;
  return () => tracker.stop();
}

describe("roles", () => {
  beforeAll(setupMembers, 120_000);
  beforeAll(async () => {
    team = await tracker.createWorkspace(alice, "team");
    const created = expectOk(
      await tracker.call<{
        createProject: { projectId: string; driveId: string };
      }>(
        CREATE_RESTRICTED,
        { workspaceId: team.workspaceId, key: "SEC" },
        alice,
      ),
    ).createProject;
    const entry = (await workspaceState(team.workspaceId)).projects.find(
      (project) => project.projectId === created.projectId,
    )!;
    restricted = { ...created, rosterId: entry.rosterId };
  }, 120_000);

  it("gives a restricted project its own drive and roster, with its creator and the owners in it, and no key in the workspace entry", async () => {
    const entry = (await workspaceState(team.workspaceId)).projects.find(
      (project) => project.projectId === restricted.projectId,
    );
    expect(entry).toMatchObject({ key: null });
    expect(restricted.driveId).not.toBe(team.driveId);
    expect(await rosterOf(restricted.rosterId)).toEqual([lower(alice)]);
    expect(await permission(restricted.driveId, alice)).toBe("WRITE");
    expect(await permission(restricted.driveId, mallory)).toBeNull();
  });

  // AC 04-5
  it("follows a role change in the rosters and the permission tables, restricted drives included, and an admin demoted to member loses the drives they weren't invited to", async () => {
    expectOk(await setRole(alice, team, bob, "ADMIN"));
    expect(await rosterOf(team.rosters.admins)).toContain(lower(bob));
    expect(await rosterOf(restricted.rosterId)).toContain(lower(bob));
    expect(await permission(team.driveId, bob)).toBe("WRITE");
    expect(await permission(restricted.driveId, bob)).toBe("WRITE");

    expectOk(
      await setRole(alice, team, carol, "MEMBER", [restricted.projectId]),
    );
    expectOk(await setRole(alice, team, dave, "MEMBER"));
    expect(await rosterOf(restricted.rosterId)).toContain(lower(carol));
    expect(await rosterOf(restricted.rosterId)).not.toContain(lower(dave));
    expect(await permission(restricted.driveId, carol)).toBe("WRITE");
    expect(await permission(team.driveId, dave)).toBe("WRITE");
    expect(await permission(restricted.driveId, dave)).toBeNull();

    expectOk(await setRole(alice, team, bob, "MEMBER"));
    expect(await rosterOf(team.rosters.admins)).not.toContain(lower(bob));
    expect(await rosterOf(team.rosters.members)).toContain(lower(bob));
    expect(await rosterOf(restricted.rosterId)).not.toContain(lower(bob));
    expect(await permission(restricted.driveId, bob)).toBeNull();
    expect(await permission(team.driveId, bob)).toBe("WRITE");

    // Both roster changes are operations the bot signed and the sync folds.
    const operations = await readRosterOperations(
      tracker.switchboard.client.read,
      team.rosters.admins,
    );
    const { switchboard } = await workspaceState(team.workspaceId);
    expect(
      operations.map((operation) => [
        operation.action.type,
        operation.action.context?.signer?.app?.key,
      ]),
    ).toEqual([
      ["ADD_MEMBER", switchboard.appKey],
      ["REMOVE_MEMBER", switchboard.appKey],
    ]);
    expect([
      ...rosterMembers(operations, { current: switchboard.appKey, former: [] }),
    ]).toEqual([]);
  }, 60_000);

  // AC 04-6, AC 18-13
  it("refuses a change that leaves no owner, and an admin who changes or removes an owner", async () => {
    expect(code(await setRole(alice, team, alice, "ADMIN"))).toBe("LAST_OWNER");
    expect(
      code(
        await tracker.call(
          REMOVE,
          { workspaceId: team.workspaceId, address: alice.address },
          alice,
        ),
      ),
    ).toBe("LAST_OWNER");
    expect(
      code(await tracker.call(LEAVE, { workspaceId: team.workspaceId }, alice)),
    ).toBe("LAST_OWNER");

    expectOk(await setRole(alice, team, bob, "ADMIN"));
    expect(code(await setRole(bob, team, carol, "OWNER"))).toBe("FORBIDDEN");
    expect(code(await setRole(bob, team, alice, "MEMBER"))).toBe("FORBIDDEN");
    expect(
      code(
        await tracker.call(
          REMOVE,
          { workspaceId: team.workspaceId, address: alice.address },
          bob,
        ),
      ),
    ).toBe("FORBIDDEN");
    expect(await rosterOf(team.rosters.owners)).toEqual([lower(alice)]);

    // Only an owner creates an owner; with two, the first may step down.
    expectOk(await setRole(alice, team, erin, "OWNER"));
    expect(await rosterOf(team.rosters.owners)).toEqual([
      lower(alice),
      lower(erin),
    ]);
    expectOk(await setRole(alice, team, alice, "ADMIN"));
    expect(await rosterOf(team.rosters.owners)).toEqual([lower(erin)]);
    expect(await rosterOf(team.rosters.admins)).toContain(lower(alice));
    expectOk(await setRole(erin, team, alice, "OWNER"));
  }, 60_000);

  // AC 18-13
  it("adds an address that was in no roster with a profile and a handle no other member has", async () => {
    const base = lower(frank).slice(2, 8);
    expectOk(
      await tracker.call(
        HANDLE,
        { workspaceId: team.workspaceId, handle: base },
        bob,
      ),
    );
    expectOk(await setRole(alice, team, frank, "MEMBER"));
    const members = (await workspaceState(team.workspaceId)).members;
    expect(members.find((m) => m.address === lower(frank))?.handle).toBe(
      `${base}-2`,
    );
    expect(await rosterOf(team.rosters.members)).toContain(lower(frank));
  }, 30_000);

  it("refuses a project the workspace has no restricted project for, and puts a guest in a restricted project's roster", async () => {
    expect(
      code(await setRole(alice, team, dave, "MEMBER", [generateId()])),
    ).toBe("PROJECT_NOT_FOUND");
    const guest = await tracker.identity("gina");
    expectOk(
      await setRole(alice, team, guest, "GUEST", [restricted.projectId]),
    );
    expect(await rosterOf(team.rosters.guests)).toContain(lower(guest));
    expect(await permission(restricted.driveId, guest)).toBe("WRITE");
  }, 30_000);

  it("refuses a caller below the role each mutation needs, and a caller outside the workspace", async () => {
    const mutations = (caller: TestIdentity) =>
      Promise.all([
        setRole(caller, team, dave, "ADMIN"),
        tracker.call(
          REMOVE,
          { workspaceId: team.workspaceId, address: dave.address },
          caller,
        ),
        tracker.call(
          SLUG,
          { workspaceId: team.workspaceId, slug: "nope" },
          caller,
        ),
        tracker.call(
          DELETE,
          { workspaceId: team.workspaceId, confirmSlug: "team" },
          caller,
        ),
      ]);
    expect((await mutations(carol)).map(code)).toEqual([
      "FORBIDDEN",
      "FORBIDDEN",
      "FORBIDDEN",
      "FORBIDDEN",
    ]);
    // An admin may do the first three, and still can't delete.
    expect(
      code(
        await tracker.call(
          DELETE,
          { workspaceId: team.workspaceId, confirmSlug: "team" },
          bob,
        ),
      ),
    ).toBe("FORBIDDEN");
    expect((await mutations(mallory)).map(code)).toEqual([
      "NOT_FOUND",
      "NOT_FOUND",
      "NOT_FOUND",
      "NOT_FOUND",
    ]);
    expect(
      code(
        await tracker.call(LEAVE, { workspaceId: team.workspaceId }, mallory),
      ),
    ).toBe("NOT_FOUND");
    const anonymous = await tracker.call(SET_ROLE, {
      input: {
        workspaceId: team.workspaceId,
        address: dave.address,
        role: "ADMIN",
      },
    });
    expect(anonymous.data).toBeNull();
    expect(await rosterOf(team.rosters.admins)).not.toContain(lower(dave));
  }, 30_000);

  it("changes the slug for an admin, holds the old one, and refuses a taken or malformed one", async () => {
    expect(
      expectOk(
        await tracker.call<{ setWorkspaceSlug: string }>(
          SLUG,
          { workspaceId: team.workspaceId, slug: "team-two" },
          bob,
        ),
      ).setWorkspaceSlug,
    ).toBe("team-two");
    expect((await workspaceState(team.workspaceId)).slug).toBe("team-two");
    expect(
      code(
        await tracker.call(
          `mutation { createWorkspace(input: { name: "x", slug: "team" }) { slug } }`,
          {},
          mallory,
        ),
      ),
    ).toBe("SLUG_TAKEN");
    expect(
      code(
        await tracker.call(
          SLUG,
          { workspaceId: team.workspaceId, slug: "Bad Slug" },
          bob,
        ),
      ),
    ).toBe("SLUG_INVALID");
    expect(
      code(
        await tracker.call(
          SLUG,
          { workspaceId: team.workspaceId, slug: "team-two" },
          bob,
        ),
      ),
    ).toBeUndefined();
  }, 30_000);

  // AC 12-14
  it("reports trusted-team mode as off when the enforcement flags are on", async () => {
    const info = expectOk(
      await tracker.call<{ serverInfo: { trustedTeamMode: boolean } }>(
        SERVER_INFO,
        {},
        alice,
      ),
    );
    expect(info.serverInfo.trustedTeamMode).toBe(false);
  });
});

describe("membership lifecycle", () => {
  beforeAll(setupMembers, 120_000);

  // AC 18-15
  it("answers MEMBER, REMOVED, DELETED and UNKNOWN to members and non-members alike", async () => {
    const life = await tracker.createWorkspace(alice, "life");
    expectOk(await setRole(alice, life, bob, "MEMBER"));
    expectOk(await setRole(alice, life, carol, "ADMIN"));
    const status = async (caller: TestIdentity, workspaceId: string) =>
      expectOk(
        await tracker.call<{
          membershipStatus: { state: string; slug: string | null };
        }>(STATUS, { workspaceId }, caller),
      ).membershipStatus;

    expect(await status(bob, life.workspaceId)).toEqual({
      state: "MEMBER",
      slug: "life",
      name: "life",
    });
    expect(await status(alice, generateId())).toMatchObject({
      state: "UNKNOWN",
    });

    expectOk(
      await tracker.call(
        REMOVE,
        { workspaceId: life.workspaceId, address: bob.address },
        carol,
      ),
    );
    expect(await status(bob, life.workspaceId)).toEqual({
      state: "REMOVED",
      slug: null,
      name: null,
    });
    expect(await rosterOf(life.rosters.members)).not.toContain(lower(bob));
    expect(await permission(life.driveId, bob)).toBeNull();
    expect(
      (await workspaceState(life.workspaceId)).members.map((m) => m.address),
    ).not.toContain(lower(bob));
    expect(
      code(
        await tracker.call(
          REMOVE,
          { workspaceId: life.workspaceId, address: bob.address },
          carol,
        ),
      ),
    ).toBe("MEMBER_NOT_FOUND");

    const owned = await until(
      () =>
        tracker.call<{
          myMemberships: { workspaceId: string; role: string }[];
        }>(MEMBERSHIPS, {}, alice),
      (result) =>
        !!result.data?.myMemberships.some(
          (m) => m.workspaceId === life.workspaceId,
        ),
      5_000,
    );
    expect(
      owned.data?.myMemberships.find((m) => m.workspaceId === life.workspaceId),
    ).toMatchObject({ role: "OWNER", slug: "life", restrictedDriveIds: [] });
    const gone = expectOk(
      await tracker.call<{ myMemberships: { workspaceId: string }[] }>(
        MEMBERSHIPS,
        {},
        bob,
      ),
    );
    expect(gone.myMemberships.map((m) => m.workspaceId)).not.toContain(
      life.workspaceId,
    );

    expect(
      code(
        await tracker.call(
          DELETE,
          { workspaceId: life.workspaceId, confirmSlug: "lif" },
          alice,
        ),
      ),
    ).toBe("CONFIRMATION_MISMATCH");
    expectOk(
      await tracker.call(
        DELETE,
        { workspaceId: life.workspaceId, confirmSlug: "life" },
        alice,
      ),
    );
    expect(await status(alice, life.workspaceId)).toMatchObject({
      state: "DELETED",
    });
    expect(
      code(
        await tracker.call(
          SET_ROLE,
          {
            input: {
              workspaceId: life.workspaceId,
              address: dave.address,
              role: "MEMBER",
            },
          },
          alice,
        ),
      ),
    ).toBe("NOT_FOUND");
    expect(await tables.getDocumentPermissions(life.driveId)).toEqual([]);
    expect(
      code(
        await tracker.call(
          `mutation { createWorkspace(input: { name: "again", slug: "life" }) { slug } }`,
          {},
          mallory,
        ),
      ),
    ).toBe("SLUG_TAKEN");
  }, 90_000);

  it("revokes the workspace's invitations when it is deleted", async () => {
    const doomed = await tracker.createWorkspace(alice, "doomed");
    const invite = expectOk(
      await tracker.call<{ createInvite: { url: string } }>(
        CREATE_INVITE,
        {
          input: {
            workspaceId: doomed.workspaceId,
            role: "MEMBER",
            expiresInDays: 7,
            maxUses: 5,
          },
        },
        alice,
      ),
    ).createInvite;
    const token = invite.url.split("/invite/")[1];
    expectOk(
      await tracker.call(
        DELETE,
        { workspaceId: doomed.workspaceId, confirmSlug: "doomed" },
        alice,
      ),
    );
    expect(
      expectOk(
        await tracker.call<{ invite: { state: string } }>(
          PREVIEW,
          { token },
          mallory,
        ),
      ).invite.state,
    ).toBe("REVOKED");
    expect(code(await tracker.call(ACCEPT, { token }, mallory))).toBe(
      "INVITE_INVALID",
    );
  }, 90_000);

  // AC 04-13
  it("sets leftAt in the account of a member who leaves, and keeps the last owner", async () => {
    const shared = await tracker.createWorkspace(bob, "shared");
    expectOk(await setRole(bob, shared, alice, "OWNER"));
    expectOk(
      await tracker.call(LEAVE, { workspaceId: shared.workspaceId }, bob),
    );
    const account = expectOk(
      await tracker.call<{
        account: {
          memberships: { workspaceId: string; leftAt: string | null }[];
        };
      }>(ACCOUNT, {}, bob),
    ).account;
    expect(
      account.memberships.find((m) => m.workspaceId === shared.workspaceId)
        ?.leftAt,
    ).toEqual(expect.any(String));
    expect(await rosterOf(shared.rosters.owners)).toEqual([lower(alice)]);
    expect(
      code(
        await tracker.call(LEAVE, { workspaceId: shared.workspaceId }, alice),
      ),
    ).toBe("LAST_OWNER");
    expect(
      code(await tracker.call(LEAVE, { workspaceId: shared.workspaceId }, bob)),
    ).toBe("NOT_FOUND");
  }, 90_000);
});

describe("membership changes that overlap, repeat or leave invitations behind", () => {
  // Start fresh here. Sharing the other suites’ workspaces makes permission
  // sweeps visit every earlier workspace on each membership change.
  beforeAll(setupMembers, 120_000);

  const invite = async (
    workspace: TrackerWorkspace,
    caller: TestIdentity,
    role: string,
  ) =>
    expectOk(
      await tracker.call<{ createInvite: { url: string } }>(
        CREATE_INVITE,
        {
          input: {
            workspaceId: workspace.workspaceId,
            role,
            expiresInDays: 7,
            maxUses: 5,
          },
        },
        caller,
      ),
    ).createInvite.url.split("/invite/")[1];

  // AC 04-10
  it("revokes the invitations of a member who is removed or leaves, so nobody joins through them", async () => {
    const shop = await tracker.createWorkspace(alice, "shop");
    expectOk(await setRole(alice, shop, bob, "ADMIN"));
    expectOk(await setRole(alice, shop, carol, "ADMIN"));
    const fromBob = await invite(shop, bob, "MEMBER");
    const fromCarol = await invite(shop, carol, "MEMBER");

    expectOk(
      await tracker.call(
        REMOVE,
        { workspaceId: shop.workspaceId, address: bob.address },
        alice,
      ),
    );
    expect(code(await tracker.call(ACCEPT, { token: fromBob }, dave))).toBe(
      "INVITE_INVALID",
    );
    expect(await rosterOf(shop.rosters.members)).not.toContain(lower(dave));

    expectOk(
      await tracker.call(LEAVE, { workspaceId: shop.workspaceId }, carol),
    );
    expect(code(await tracker.call(ACCEPT, { token: fromCarol }, dave))).toBe(
      "INVITE_INVALID",
    );
    expect(await rosterOf(shop.rosters.members)).not.toContain(lower(dave));
  }, 90_000);

  // AC 04-10
  it("revokes the invitations a demoted member can no longer make, and keeps the ones their new role allows", async () => {
    const lab = await tracker.createWorkspace(alice, "lab");
    expectOk(await setRole(alice, lab, bob, "OWNER"));
    expectOk(await setRole(alice, lab, carol, "ADMIN"));
    const ownerInvite = await invite(lab, bob, "OWNER");
    const adminInvite = await invite(lab, bob, "ADMIN");
    const carolInvite = await invite(lab, carol, "MEMBER");

    expectOk(await setRole(alice, lab, bob, "ADMIN"));
    expect(code(await tracker.call(ACCEPT, { token: ownerInvite }, dave))).toBe(
      "INVITE_INVALID",
    );
    expect(await rosterOf(lab.rosters.owners)).not.toContain(lower(dave));
    expectOk(await tracker.call(ACCEPT, { token: adminInvite }, erin));
    expect(await rosterOf(lab.rosters.admins)).toContain(lower(erin));

    expectOk(await setRole(alice, lab, carol, "MEMBER"));
    expect(
      code(await tracker.call(ACCEPT, { token: carolInvite }, frank)),
    ).toBe("INVITE_INVALID");
  }, 90_000);

  // AC 04-6
  it("lets only one of two owners leave when they leave at the same time", async () => {
    const duo = await tracker.createWorkspace(alice, "duo");
    expectOk(await setRole(alice, duo, bob, "OWNER"));
    const results = await Promise.all(
      [alice, bob].map((owner) =>
        tracker.call(LEAVE, { workspaceId: duo.workspaceId }, owner),
      ),
    );
    expect(
      results.map((result) => result.errors.length).sort((a, b) => a - b),
    ).toEqual([0, 1]);
    expect(results.map(code).filter(Boolean)).toEqual(["LAST_OWNER"]);
    expect(await rosterOf(duo.rosters.owners)).toHaveLength(1);

    const demote = await tracker.createWorkspace(alice, "demote");
    expectOk(await setRole(alice, demote, bob, "OWNER"));
    const raced = await Promise.all([
      setRole(alice, demote, alice, "ADMIN"),
      setRole(bob, demote, bob, "ADMIN"),
    ]);
    expect(raced.map(code).filter(Boolean)).toEqual(["LAST_OWNER"]);
    expect(await rosterOf(demote.rosters.owners)).toHaveLength(1);
  }, 90_000);

  // AC 04-13
  it("finishes a removal that failed part-way when the admin repeats it, and refuses an address that is fully gone", async () => {
    const mill = await tracker.createWorkspace(alice, "mill");
    expectOk(await setRole(alice, mill, bob, "MEMBER"));
    const read = tracker.switchboard.client.read;
    // Background sweeps also read edges. Fail this drive throughout the
    // first removal so an unrelated read cannot consume the fault.
    const outgoing = read.getOutgoingRelationshipEdges.bind(read);
    const failing = vi
      .spyOn(read, "getOutgoingRelationshipEdges")
      .mockImplementation((...args) => {
        if (args[0] === mill.driveId) throw new Error("injected failure");
        return outgoing(...args);
      });
    try {
      const first = await tracker.call(
        REMOVE,
        { workspaceId: mill.workspaceId, address: bob.address },
        alice,
      );
      expect(first.errors).not.toEqual([]);
    } finally {
      failing.mockRestore();
    }
    expect(await rosterOf(mill.rosters.members)).not.toContain(lower(bob));
    expect(
      (await workspaceState(mill.workspaceId)).members.map((m) => m.address),
    ).toContain(lower(bob));

    expectOk(
      await tracker.call(
        REMOVE,
        { workspaceId: mill.workspaceId, address: bob.address },
        alice,
      ),
    );
    expect(
      (await workspaceState(mill.workspaceId)).members.map((m) => m.address),
    ).not.toContain(lower(bob));
    expect(
      code(
        await tracker.call(
          REMOVE,
          { workspaceId: mill.workspaceId, address: bob.address },
          alice,
        ),
      ),
    ).toBe("MEMBER_NOT_FOUND");
  }, 90_000);
});
