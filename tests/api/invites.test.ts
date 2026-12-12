// Invitations on a real in-process Switchboard (04 "Invitations", 18
// `createInvite` to `acceptInvite`): the link, its one use, its expiry and
// revocation, and who may create, list and revoke it.
import type { DocumentPermissionService } from "@powerhousedao/reactor-api";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { generateId } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { shortAddress } from "../../document-models/shared/handles.js";
import { Workspace } from "../../document-models/workspace/index.js";
import { rosterPolicy } from "../../processors/shared/index.js";
import type { DB } from "../../processors/sharing/schema.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

const INVITE = `fragment I on Invite { id role projectIds expiresAt maxUses uses createdBy state url }`;
const CREATE = `${INVITE} mutation ($input: CreateInviteInput!) { createInvite(input: $input) { ...I } }`;
const LIST = `${INVITE} query ($workspaceId: PHID!) { invites(workspaceId: $workspaceId) { ...I } }`;
const REVOKE = `mutation ($workspaceId: PHID!, $id: ID!) { revokeInvite(workspaceId: $workspaceId, id: $id) }`;
const ACCEPT = `mutation ($token: String!) { acceptInvite(token: $token) { workspaceId driveId slug name role joinedAt restrictedDriveIds } }`;
const ACCEPT_NAMED = `mutation ($token: String!, $displayName: String) { acceptInvite(token: $token, displayName: $displayName) { workspaceId } }`;
const PREVIEW = `query ($token: String!) { invite(token: $token) { state workspaceName role inviterName } }`;

type Invite = {
  id: string;
  role: string;
  projectIds: string[];
  expiresAt: string;
  maxUses: number;
  uses: number;
  createdBy: string;
  state: string;
  url: string | null;
};
type Membership = {
  workspaceId: string;
  driveId: string;
  slug: string;
  name: string;
  role: string;
  joinedAt: string;
  restrictedDriveIds: string[];
};

let tracker: Tracker;
let alice: TestIdentity;
let admin: TestIdentity;
let member: TestIdentity;
let outsider: TestIdentity;
let workspace: TrackerWorkspace;
let tables: DocumentPermissionService;
let secretDrive: { driveId: string; rosterId: string };
let secretProjectId: string;

const code = (errors: { extensions?: Record<string, unknown> }[]) =>
  errors[0]?.extensions?.code;

async function create(
  caller: TestIdentity,
  input: Record<string, unknown> = {},
) {
  return tracker.call<{ createInvite: Invite }>(
    CREATE,
    {
      input: {
        workspaceId: workspace.workspaceId,
        role: "MEMBER",
        expiresInDays: 7,
        maxUses: 1,
        ...input,
      },
    },
    caller,
  );
}

const tokenOf = (invite: Invite) => invite.url!.split("/invite/")[1];

async function created(input: Record<string, unknown> = {}) {
  const result = await create(alice, input);
  expect(result.errors).toEqual([]);
  return result.data!.createInvite;
}

const accept = (caller: TestIdentity, token: string) =>
  tracker.call<{ acceptInvite: Membership }>(ACCEPT, { token }, caller);

const rosterHolds = async (rosterId: string, who: TestIdentity) => {
  const roster = await tracker.switchboard.client.read.get(rosterId);
  return (
    roster.state as unknown as { global: { members: string[] } }
  ).global.members.includes(who.address.toLowerCase());
};

const stored = async (): Promise<Invite[]> =>
  (
    await tracker.call<{ invites: Invite[] }>(
      LIST,
      { workspaceId: workspace.workspaceId },
      alice,
    )
  ).data!.invites;

/** Registers a restricted project entry with a roster of its own, as `createProject` does from M8. */
async function registerRestricted() {
  const client = tracker.switchboard.client;
  const policy = rosterPolicy([workspace.botAddress]);
  const roster = await client.read.newDocument("powerhouse/reactor-group", {
    initialState: { auth: policy },
  });
  (roster.state as { auth?: unknown }).auth = policy;
  const added = await client.write.drives.addFile(workspace.driveId, roster);
  await added.readable;
  secretDrive = { driveId: generateId(), rosterId: added.documentId };
  secretProjectId = generateId();
  const job = await client.write.execute(workspace.workspaceId, "main", [
    Workspace.actions.registerProject({
      entry: {
        id: generateId(),
        projectId: secretProjectId,
        key: null,
        driveId: secretDrive.driveId,
        restricted: true,
        rosterId: secretDrive.rosterId,
        archived: false,
      },
      at: new Date().toISOString(),
    }),
  ]);
  await job.readable;
}

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  admin = await tracker.identity("admin");
  member = await tracker.identity("member");
  outsider = await tracker.identity("outsider");
  workspace = await tracker.createWorkspace(alice, "invites");
  await tracker.createProject(alice, workspace, "INV");
  await tracker.addMember(workspace, admin, "admins");
  await tracker.addMember(workspace, member, "members");
  await registerRestricted();
  tables = (
    tracker.switchboard.handle as unknown as {
      api: { documentPermissionService: DocumentPermissionService };
    }
  ).api.documentPermissionService;
}, 120_000);

afterAll(async () => {
  delete process.env.ISSUEYARD_ALLOWED_ACCOUNTS;
  await tracker.stop();
});

describe("creating and listing invites", () => {
  // AC 04-10
  it("returns the link once, lists the invite without it, and keeps only a hash of the token", async () => {
    const invite = await created();
    const token = tokenOf(invite);
    expect(invite.url).toMatch(/\/invite\/[A-Za-z0-9_-]{22}$/);
    expect(invite).toMatchObject({
      role: "MEMBER",
      maxUses: 1,
      uses: 0,
      state: "VALID",
      createdBy: alice.address.toLowerCase(),
    });
    const days = (Date.parse(invite.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(6.99);
    expect(days).toBeLessThan(7.01);

    const listed = (await stored()).find((row) => row.id === invite.id)!;
    expect(listed.url).toBeNull();
    expect(JSON.stringify(listed)).not.toContain(token);
  });

  // AC 04-10
  it("lets an admin create invites, but an owner invite only an owner", async () => {
    const byAdmin = await create(admin, { role: "GUEST" });
    expect(byAdmin.errors).toEqual([]);
    const ownerInvite = await create(admin, { role: "OWNER" });
    expect(code(ownerInvite.errors)).toBe("FORBIDDEN");
    expect((await create(alice, { role: "OWNER" })).errors).toEqual([]);
  });

  // AC 04-10
  it("refuses a member, a non-member and unsupported limits", async () => {
    expect(code((await create(member)).errors)).toBe("FORBIDDEN");
    expect(code((await create(outsider)).errors)).toBe("NOT_FOUND");
    expect(code((await create(alice, { expiresInDays: 31 })).errors)).toBe(
      "LIMIT_EXCEEDED",
    );
    expect(code((await create(alice, { maxUses: 101 })).errors)).toBe(
      "LIMIT_EXCEEDED",
    );
    expect(code((await create(alice, { expiresInDays: 0 })).errors)).toBe(
      "INVALID_INPUT",
    );
    expect(
      code((await create(alice, { projectIds: [generateId()] })).errors),
    ).toBe("PROJECT_NOT_FOUND");
  });

  // AC 04-10
  it("lists invites for admins only", async () => {
    const asAdmin = await tracker.call<{ invites: Invite[] }>(
      LIST,
      { workspaceId: workspace.workspaceId },
      admin,
    );
    expect(asAdmin.errors).toEqual([]);
    const asMember = await tracker.call(
      LIST,
      { workspaceId: workspace.workspaceId },
      member,
    );
    expect(code(asMember.errors)).toBe("FORBIDDEN");
    const asOutsider = await tracker.call(
      LIST,
      { workspaceId: workspace.workspaceId },
      outsider,
    );
    expect(code(asOutsider.errors)).toBe("NOT_FOUND");
  });
});

describe("accepting an invite", () => {
  // AC 04-10, AC 18-14
  it("admits the caller to the role's roster with a profile, and a second accept by them counts no use", async () => {
    const guest = await tracker.identity("guest-one");
    const invite = await created({ role: "GUEST" });
    const token = tokenOf(invite);
    expect(
      await tables.getUserPermission(workspace.driveId, guest.address),
    ).toBe(null);

    const first = await accept(guest, token);
    expect(first.errors).toEqual([]);
    expect(first.data!.acceptInvite).toMatchObject({
      workspaceId: workspace.workspaceId,
      driveId: workspace.driveId,
      slug: "invites",
      role: "GUEST",
      restrictedDriveIds: [],
    });
    expect(await rosterHolds(workspace.rosters.guests, guest)).toBe(true);
    expect(await rosterHolds(workspace.rosters.members, guest)).toBe(false);
    const profile = (
      (await tracker.switchboard.client.read.get(workspace.workspaceId))
        .state as unknown as {
        global: { members: { address: string; handle: string }[] };
      }
    ).global.members.find((m) => m.address === guest.address.toLowerCase());
    expect(profile?.handle).toBe(guest.address.slice(2, 8).toLowerCase());
    expect(
      await until(
        () => tables.getUserPermission(workspace.driveId, guest.address),
        Boolean,
        5_000,
      ),
    ).toBe("WRITE");

    const second = await accept(guest, token);
    expect(second.errors).toEqual([]);
    expect(second.data!.acceptInvite).toEqual(first.data!.acceptInvite);
    const row = (await stored()).find((r) => r.id === invite.id)!;
    expect(row.uses).toBe(1);
    expect(row.state).toBe("SPENT");
  });

  // AC 04-10, AC 18-14
  it("refuses another account once a one-use invite is spent, and adds nobody", async () => {
    const first = await tracker.identity("spent-first");
    const late = await tracker.identity("spent-late");
    const token = tokenOf(await created());
    expect((await accept(first, token)).errors).toEqual([]);
    const refused = await accept(late, token);
    expect(code(refused.errors)).toBe("INVITE_SPENT");
    expect(await rosterHolds(workspace.rosters.members, late)).toBe(false);
  });

  // AC 04-10, AC 18-14
  it("counts each account against a multi-use invite up to its maximum", async () => {
    const [a, b, c] = await Promise.all(
      ["multi-a", "multi-b", "multi-c"].map((name) => tracker.identity(name)),
    );
    const invite = await created({ maxUses: 2 });
    const token = tokenOf(invite);
    expect((await accept(a, token)).errors).toEqual([]);
    expect((await accept(b, token)).errors).toEqual([]);
    expect(code((await accept(c, token)).errors)).toBe("INVITE_SPENT");
    expect((await stored()).find((row) => row.id === invite.id)!.uses).toBe(2);
  });

  // AC 04-10, AC 18-14
  it("lets only one of two simultaneous accepts of a one-use invite in", async () => {
    const [a, b] = await Promise.all(
      ["race-a", "race-b"].map((name) => tracker.identity(name)),
    );
    const token = tokenOf(await created());
    const results = await Promise.all([accept(a, token), accept(b, token)]);
    expect(results.filter((r) => r.errors.length === 0)).toHaveLength(1);
    expect(
      results.flatMap((r) => r.errors.map((e) => e.extensions?.code)),
    ).toEqual(["INVITE_SPENT"]);
  });

  // AC 04-10, AC 18-14
  it("refuses a revoked or unknown token as invalid, and adds nobody", async () => {
    const who = await tracker.identity("revoked-one");
    const invite = await created();
    const token = tokenOf(invite);
    const revoked = await tracker.call<{ revokeInvite: boolean }>(
      REVOKE,
      { workspaceId: workspace.workspaceId, id: invite.id },
      alice,
    );
    expect(revoked.data?.revokeInvite).toBe(true);
    expect(code((await accept(who, token)).errors)).toBe("INVITE_INVALID");
    expect(code((await accept(who, "not-a-token")).errors)).toBe(
      "INVITE_INVALID",
    );
    expect(await rosterHolds(workspace.rosters.members, who)).toBe(false);
    expect((await stored()).find((r) => r.id === invite.id)!.state).toBe(
      "REVOKED",
    );
  });

  // AC 04-10, AC 18-14
  it("refuses an expired invite with INVITE_EXPIRED and adds nobody", async () => {
    const who = await tracker.identity("expired-one");
    const invite = await created({ expiresInDays: 1 });
    const token = tokenOf(invite);
    await expireInvite(invite.id);
    const refused = await accept(who, token);
    expect(code(refused.errors)).toBe("INVITE_EXPIRED");
    expect(await rosterHolds(workspace.rosters.members, who)).toBe(false);
    expect((await stored()).find((r) => r.id === invite.id)!.state).toBe(
      "EXPIRED",
    );
  });

  // AC 04-10
  it("admits an account the home's allowlist doesn't list", async () => {
    const stranger = await tracker.identity("stranger");
    process.env.ISSUEYARD_ALLOWED_ACCOUNTS = alice.address.toLowerCase();
    try {
      const account = await tracker.call(
        `mutation { createAccount { address } }`,
        {},
        stranger,
      );
      expect(code(account.errors)).toBe("ACCOUNT_NOT_ALLOWED");
      const joined = await accept(stranger, tokenOf(await created()));
      expect(joined.errors).toEqual([]);
      expect(await rosterHolds(workspace.rosters.members, stranger)).toBe(true);
    } finally {
      delete process.env.ISSUEYARD_ALLOWED_ACCOUNTS;
    }
  });

  // AC 04-10
  it("suffixes the handle when the first choice is taken", async () => {
    const twin = await tracker.identity("handle-twin");
    const taken = twin.address.slice(2, 8).toLowerCase();
    await tracker.switchboard.client.write
      .execute(workspace.workspaceId, "main", [
        Workspace.actions.upsertMemberProfile({
          profile: {
            id: generateId(),
            address: outsider.address.toLowerCase(),
            handle: taken,
            displayName: null,
            avatarUrl: null,
            githubLogin: null,
            githubUserId: null,
            autoWatch: null,
            joinedAt: new Date().toISOString(),
          },
          at: new Date().toISOString(),
        }),
      ])
      .then((job) => job.readable);
    expect((await accept(twin, tokenOf(await created()))).errors).toEqual([]);
    const handles = (
      (await tracker.switchboard.client.read.get(workspace.workspaceId))
        .state as unknown as {
        global: { members: { address: string; handle: string }[] };
      }
    ).global.members.filter((m) => m.handle.startsWith(taken));
    expect(handles.map((m) => m.handle).sort()).toEqual([taken, `${taken}-2`]);
  });

  // AC 04-23
  it("writes the name the invitee passed, with a handle from it, and refuses an empty name", async () => {
    const named = await tracker.identity("named-one");
    const token = tokenOf(await created());
    const blank = await tracker.call(
      ACCEPT_NAMED,
      { token, displayName: "  " },
      named,
    );
    expect(code(blank.errors)).toBe("DISPLAY_NAME_INVALID");
    const joined = await tracker.call(
      ACCEPT_NAMED,
      { token, displayName: " Zoë Brien " },
      named,
    );
    expect(joined.errors).toEqual([]);
    const profile = (
      (await tracker.switchboard.client.read.get(workspace.workspaceId))
        .state as unknown as {
        global: {
          members: { address: string; handle: string; displayName: string }[];
        };
      }
    ).global.members.find((m) => m.address === named.address.toLowerCase());
    expect(profile).toMatchObject({
      displayName: "Zoë Brien",
      handle: "zoe-brien",
    });
  });

  // AC 04-10
  it("puts an invitee on the listed restricted projects and returns their drives", async () => {
    const who = await tracker.identity("restricted-one");
    const invite = await created({ projectIds: [secretProjectId] });
    expect(invite.projectIds).toEqual([secretProjectId]);
    const joined = await accept(who, tokenOf(invite));
    expect(joined.data!.acceptInvite.restrictedDriveIds).toEqual([
      secretDrive.driveId,
    ]);
    expect(await rosterHolds(secretDrive.rosterId, who)).toBe(true);
  });

  // AC 04-10
  it("leaves a plain invitee off every restricted project, and puts an admin on all of them", async () => {
    const plain = await tracker.identity("plain-one");
    const boss = await tracker.identity("boss-one");
    const plainJoined = await accept(plain, tokenOf(await created()));
    expect(plainJoined.data!.acceptInvite.restrictedDriveIds).toEqual([]);
    expect(await rosterHolds(secretDrive.rosterId, plain)).toBe(false);
    const adminJoined = await accept(
      boss,
      tokenOf(await created({ role: "ADMIN" })),
    );
    expect(adminJoined.data!.acceptInvite.restrictedDriveIds).toEqual([
      secretDrive.driveId,
    ]);
    expect(await rosterHolds(secretDrive.rosterId, boss)).toBe(true);
  });

  // AC 04-10
  it("returns an existing member's own membership without spending a use", async () => {
    const invite = await created();
    const joined = await accept(member, tokenOf(invite));
    expect(joined.errors).toEqual([]);
    expect(joined.data!.acceptInvite.role).toBe("MEMBER");
    expect((await stored()).find((r) => r.id === invite.id)!.uses).toBe(0);
  });
});

describe("revoking an invite", () => {
  // AC 04-10
  it("is for admins, and an unknown id is INVITE_NOT_FOUND", async () => {
    const invite = await created();
    const args = { workspaceId: workspace.workspaceId, id: invite.id };
    const byMember = await tracker.call(REVOKE, args, member);
    expect(code(byMember.errors)).toBe("FORBIDDEN");
    const byOutsider = await tracker.call(REVOKE, args, outsider);
    expect(code(byOutsider.errors)).toBe("NOT_FOUND");
    expect((await stored()).find((r) => r.id === invite.id)!.state).toBe(
      "VALID",
    );
    const unknown = await tracker.call(
      REVOKE,
      { ...args, id: generateId() },
      admin,
    );
    expect(code(unknown.errors)).toBe("INVITE_NOT_FOUND");
    const byAdmin = await tracker.call<{ revokeInvite: boolean }>(
      REVOKE,
      args,
      admin,
    );
    expect(byAdmin.data?.revokeInvite).toBe(true);
  });
});

describe("the invite preview", () => {
  const publicPreview = async (token: string) => {
    const response = await fetch(
      `${tracker.switchboard.url}/graphql/issueyard-public`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          query: `query ($token: String!) { publicInvite(token: $token) { state workspaceName role inviterName } }`,
          variables: { token },
        }),
      },
    );
    return (await response.json()) as {
      data?: { publicInvite: Record<string, unknown> };
    };
  };

  // AC 04-10
  it("shows the workspace, role and inviter without a sign-in, and REVOKED for a revoked or unknown token", async () => {
    const invite = await created({ role: "ADMIN" });
    const token = tokenOf(invite);
    expect((await publicPreview(token)).data?.publicInvite).toEqual({
      state: "VALID",
      workspaceName: "invites",
      role: "ADMIN",
      inviterName: shortAddress(alice.address.toLowerCase()),
    });
    const signedIn = await tracker.call<{ invite: { state: string } }>(
      PREVIEW,
      { token },
      outsider,
    );
    expect(signedIn.data?.invite.state).toBe("VALID");

    await tracker.call(
      REVOKE,
      { workspaceId: workspace.workspaceId, id: invite.id },
      alice,
    );
    expect((await publicPreview(token)).data?.publicInvite).toEqual({
      state: "REVOKED",
      workspaceName: null,
      role: null,
      inviterName: null,
    });
    expect((await publicPreview("no-such-token")).data?.publicInvite).toEqual({
      state: "REVOKED",
      workspaceName: null,
      role: null,
      inviterName: null,
    });
  });
});

/** Moves an invite's expiry into the past: the clock the Switchboard reads is the system's. */
async function expireInvite(id: string) {
  const { api } = tracker.switchboard.handle as unknown as {
    api: { relationalDb: IRelationalDb };
  };
  const db = await api.relationalDb.createNamespace<DB>("Sharing");
  await db
    .updateTable("invites")
    .set({ expires_at: new Date(Date.now() - 1000) })
    .where("id", "=", id)
    .execute();
}

describe("names (18 setMemberName, 02 createWorkspace)", () => {
  const NAME = `mutation ($name: String!) { setAccountName(displayName: $name) { displayName } }`;
  const MEMBER_NAME = `mutation ($id: PHID!, $name: String!) { setMemberName(workspaceId: $id, displayName: $name) }`;
  const membersOf = async (workspaceId: string) =>
    (
      (await tracker.switchboard.client.read.get(workspaceId))
        .state as unknown as {
        global: {
          members: {
            address: string;
            handle: string;
            displayName: string | null;
          }[];
        };
      }
    ).global.members;
  const renamed = (caller: TestIdentity, name: string) =>
    tracker.call<{ setMemberName: string }>(
      MEMBER_NAME,
      { id: workspace.workspaceId, name },
      caller,
    );

  // AC 04-22
  it("gives the creator of a workspace the account's name and a handle from it", async () => {
    const named = await tracker.call(NAME, { name: "Alice Liddell" }, alice);
    expect(named.errors).toEqual([]);
    const created = await tracker.createWorkspace(alice, "named-team");
    const [creator] = await membersOf(created.workspaceId);
    expect(creator).toMatchObject({
      displayName: "Alice Liddell",
      handle: "alice-liddell",
    });
  });

  // AC 04-22
  it("replaces only a handle that is the address stand-in, unique in the workspace", async () => {
    const first = await renamed(alice, "Alice Liddell");
    expect(first.errors).toEqual([]);
    expect(first.data!.setMemberName).toBe("alice-liddell");
    expect((await renamed(member, "Alice Liddell")).data!.setMemberName).toBe(
      "alice-liddell-2",
    );
    expect((await renamed(alice, "Alice L.")).data!.setMemberName).toBe(
      "alice-liddell",
    );
    expect(code((await renamed(alice, " ")).errors)).toBe(
      "DISPLAY_NAME_INVALID",
    );
    const members = await membersOf(workspace.workspaceId);
    const of = (who: TestIdentity) =>
      members.find((m) => m.address === who.address.toLowerCase());
    expect(of(alice)).toMatchObject({
      displayName: "Alice L.",
      handle: "alice-liddell",
    });
    expect(of(member)).toMatchObject({
      displayName: "Alice Liddell",
      handle: "alice-liddell-2",
    });
  });

  it("writes nothing when the profile already has the name and the handle stays", async () => {
    const revision = async () =>
      (await tracker.switchboard.client.read.get(workspace.workspaceId)).header
        .revision.global;
    await renamed(alice, "Alice Again");
    const before = await revision();
    const again = await renamed(alice, "  Alice Again ");
    expect(again.errors).toEqual([]);
    expect(again.data!.setMemberName).toBe("alice-liddell");
    expect(await revision()).toBe(before);
  });

  it("refuses a name with a control character", async () => {
    expect(code((await renamed(alice, "Alice\nLiddell")).errors)).toBe(
      "DISPLAY_NAME_INVALID",
    );
  });
});
