// 04 "Trusted-team mode" and 14 "Authorization invariants" on the trusted-team
// build: the four enforcement flags are off, roles are advisory in documents
// but still checked by the mutations, and the drive gate still decides who is
// in. The Switchboard is the project's own package with the hosted auth
// settings and the flags of `scripts/trusted-team.ts`.
import attachmentsPlugin from "@powerhousedao/switchboard/plugins/attachments";
import { createHash, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Ticket } from "../../document-models/ticket/index.js";
import {
  AccountV1,
  ProjectV1,
  TicketV1,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import attachmentGuard from "../../hosts/switchboard/plugins/attachment-guard.js";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";
import { trustedTeam } from "../../scripts/trusted-team.ts";
import {
  requireAssignableRole,
  roleOf,
  rosterAddresses,
  type AdminContext,
  type WorkspaceState,
} from "../../subgraphs/ticket-landia/admin.js";
import {
  RenownDouble,
  testWallet,
  type TestIdentity,
} from "../harness/renown/index.js";
import {
  projectFeatureFlags,
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../harness/switchboard/index.js";
import { until } from "../harness/tracker/index.js";
import { startClientPeer } from "../harness/two-reactors/index.js";

type Result<T> = {
  data: T | null;
  errors: { extensions?: { code?: string } }[];
};

const build = trustedTeam({
  featureFlags: projectFeatureFlags(),
  auth: {},
});

let renown: RenownDouble;
let switchboard: TestSwitchboard;
let alice: TestIdentity;
let bob: TestIdentity;
let mallory: TestIdentity;
let bot: TestIdentity;
let workspaceId: string;
let driveId: string;

async function call<T = Record<string, unknown>>(
  query: string,
  variables: Record<string, unknown>,
  caller: TestIdentity,
): Promise<Result<T>> {
  const response = await fetch(`${switchboard.url}/graphql/ticket-landia`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
      authorization: `Bearer ${await caller.bearerToken()}`,
    },
    body: JSON.stringify({ query, variables }),
  });
  const body = (await response.json()) as Partial<Result<T>>;
  return { data: body.data ?? null, errors: body.errors ?? [] };
}

const code = (result: Result<unknown>) => result.errors[0]?.extensions?.code;

const SET_ROLE = `mutation ($input: SetRoleInput!) { setRole(input: $input) }`;
const CREATE_PROJECT = `mutation ($input: CreateProjectInput!) { createProject(input: $input) { projectId } }`;
const CLEAR = `mutation { clearDeadLetter(remoteName: "none", id: "none") }`;

const setRole = (caller: TestIdentity, member: TestIdentity, role: string) =>
  call(
    SET_ROLE,
    { input: { workspaceId, address: member.address, role } },
    caller,
  );

const hashOf = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

/** A ticket that records an attachment, with its bytes uploaded by alice. */
async function ticketWithAttachment(bytes: Uint8Array) {
  const project = expectData(
    await call<{ createProject: { projectId: string } }>(
      CREATE_PROJECT,
      { input: { workspaceId, key: "TT", name: "Team" } },
      alice,
    ),
  ).createProject.projectId;
  const client = switchboard.client;
  const ticket = await client.read.newDocument("ticket-landia/ticket");
  const added = await client.write.drives.addFile(driveId, ticket);
  await added.readable;
  const projectState = (await client.read.get(project)).state as unknown as {
    global: { statuses: { id: string; category: string }[] };
  };
  const todo = projectState.global.statuses.find(
    (status) => status.category === "UNSTARTED",
  )!;
  const job = await client.write.execute(added.documentId, "main", [
    Ticket.actions.initTicket({
      projectId: project,
      title: "Numbers",
      description: "",
      revisionId: randomUUID(),
      statusId: todo.id,
      sortKey: "a0",
      priority: "NONE",
      source: "NATIVE",
      at: new Date().toISOString(),
    } as never),
    Ticket.actions.addAttachment({
      id: randomUUID(),
      ref: `attachment://v1:${hashOf(bytes)}`,
      name: "numbers.txt",
      mimeType: "text/plain",
      sizeBytes: bytes.length,
      at: new Date().toISOString(),
    }),
  ]);
  await job.readable;
  const headers = { authorization: `Bearer ${await alice.bearerToken()}` };
  const reserved = await fetch(`${switchboard.url}/attachments/reservations`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({
      mimeType: "text/plain",
      fileName: "numbers.txt",
      clientHash: hashOf(bytes),
      sizeBytes: bytes.length,
    }),
  });
  const { reservationId } = (await reserved.json()) as {
    reservationId: string;
  };
  await fetch(`${switchboard.url}/attachments/reservations/${reservationId}`, {
    method: "PUT",
    headers: { "content-type": "application/octet-stream", ...headers },
    body: bytes as Uint8Array<ArrayBuffer>,
  });
  return added.documentId;
}

function expectData<T>(result: Result<T>): T {
  expect(result.errors).toEqual([]);
  return result.data!;
}

async function download(ticketId: string, bytes: Uint8Array, as: TestIdentity) {
  return fetch(
    `${switchboard.url}/attachments/${hashOf(bytes)}?documentId=${ticketId}`,
    { headers: { authorization: `Bearer ${await as.bearerToken()}` } },
  );
}

beforeAll(async () => {
  renown = await RenownDouble.start();
  [alice, bob, mallory, bot] = await Promise.all(
    ["alice", "bob", "mallory", "bot"].map((name) =>
      renown.identity(name, "user"),
    ),
  );
  switchboard = await startTestSwitchboard({
    renown,
    signInAs: "bot",
    featureFlags: build.featureFlags,
    auth: {
      enabled: true,
      resolveIdentity: true,
      requireAuthenticatedCaller: true,
      requireAuthenticatedCallerExemptPaths: [
        "/health",
        "/ready",
        "/graphql/ticket-landia-public",
      ],
      documentPermissions: { enabled: true },
      defaultProtection: false,
      admins: [testWallet("alice").address],
    },
    package: {
      documentModels: `${REPO_ROOT}/document-models/index.ts`,
      processors: `${REPO_ROOT}/processors/index.ts`,
      subgraphs: `${REPO_ROOT}/subgraphs/index.ts`,
    },
    plugins: {
      "./hosts/switchboard/plugins/attachment-guard.js": attachmentGuard,
      "@powerhousedao/switchboard/plugins/attachments": attachmentsPlugin,
    },
  });
  await call(`mutation { createAccount { address } }`, {}, alice);
  const created = expectData(
    await call<{ createWorkspace: { workspaceId: string; driveId: string } }>(
      `mutation { createWorkspace(input: { name: "crew", slug: "crew" }) { workspaceId driveId } }`,
      {},
      alice,
    ),
  ).createWorkspace;
  ({ workspaceId, driveId } = created);
  expectData(await setRole(alice, bob, "MEMBER"));
}, 180_000);

afterAll(async () => {
  await switchboard?.stop();
  await renown?.stop();
});

describe("trusted-team build", () => {
  // AC 04-14, AC 12-14
  it("reports trusted-team mode, and refuses restricted projects and guests while an unrestricted project and the other roles work", async () => {
    const info = expectData(
      await call<{ serverInfo: { trustedTeamMode: boolean } }>(
        `query { serverInfo { trustedTeamMode } }`,
        {},
        alice,
      ),
    );
    expect(info.serverInfo.trustedTeamMode).toBe(true);

    expect(
      code(
        await call(
          CREATE_PROJECT,
          {
            input: {
              workspaceId,
              key: "SEC",
              name: "Security",
              restricted: true,
            },
          },
          alice,
        ),
      ),
    ).toBe("RESTRICTED_UNAVAILABLE");
    expect(code(await setRole(alice, mallory, "GUEST"))).toBe(
      "ROLE_UNAVAILABLE",
    );
    expectData(await setRole(alice, mallory, "MEMBER"));
    expectData(await setRole(alice, mallory, "ADMIN"));
  }, 60_000);

  // AC 04-14
  it("refuses a guest invite from createInvite, and creates a member one", async () => {
    const create = (role: string) =>
      call(
        `mutation ($input: CreateInviteInput!) { createInvite(input: $input) { id } }`,
        { input: { workspaceId, role, expiresInDays: 7, maxUses: 1 } },
        alice,
      );
    expect(code(await create("GUEST"))).toBe("ROLE_UNAVAILABLE");
    expectData(await create("MEMBER"));
  }, 60_000);

  // AC 04-14
  it("gives no guest role to the invite flow either", async () => {
    const context = (disabled: boolean) =>
      ({
        host: { key: `probe-${disabled}` },
        clients: {
          write: {
            evaluateActions: () =>
              disabled
                ? Promise.reject(
                    Object.assign(new Error("off"), {
                      name: "AuthEnforcementDisabledError",
                    }),
                  )
                : Promise.reject(new Error("no such document")),
          },
        },
      }) as unknown as AdminContext;
    await expect(
      requireAssignableRole(context(true), "GUEST"),
    ).rejects.toMatchObject({
      extensions: { code: "ROLE_UNAVAILABLE" },
    });
    await expect(
      requireAssignableRole(context(true), "MEMBER"),
    ).resolves.toBeUndefined();
    await expect(
      requireAssignableRole(context(false), "GUEST"),
    ).resolves.toBeUndefined();
  });

  // AC 04-14
  it("still refuses admin-only mutations to a member", async () => {
    const outsider = await renown.identity("carol", "user");
    expect(code(await setRole(bob, outsider, "MEMBER"))).toBe("FORBIDDEN");
    expect(
      code(
        await call(
          `mutation ($workspaceId: PHID!, $address: EthereumAddress!) { removeMember(workspaceId: $workspaceId, address: $address) }`,
          { workspaceId, address: alice.address },
          bob,
        ),
      ),
    ).toBe("FORBIDDEN");
    expect(
      code(
        await call(
          CREATE_PROJECT,
          { input: { workspaceId, key: "BOB", name: "Bob" } },
          bob,
        ),
      ),
    ).toBe("FORBIDDEN");
  }, 30_000);

  // AC 04-14, AC 14-6
  it("keeps the bot and every member out of ADMINS", async () => {
    expect(bot.address.toLowerCase()).toBe(
      switchboard.identity.address?.toLowerCase(),
    );
    expect(code(await call(CLEAR, {}, alice))).toBe("DEAD_LETTER_NOT_FOUND");
    for (const caller of [bot, bob, mallory])
      expect(code(await call(CLEAR, {}, caller))).toBe("FORBIDDEN");
  }, 30_000);

  // AC 14-6
  it("lets no non-member sync the workspace drive", async () => {
    const outsider = await renown.identity("nobody", "user");
    const group = await switchboard.client.read.getDocumentModelModule(
      "powerhouse/reactor-group",
    );
    const peerFor = (identity: TestIdentity) =>
      startClientPeer({
        name: identity.name,
        identity,
        renown,
        switchboard,
        documentModels: [
          group,
          AccountV1,
          ProjectV1,
          TicketV1,
          ViewV1,
          WorkspaceV1,
        ],
        featureFlags: build.featureFlags,
      });
    const member = await peerFor(bob);
    const stranger = await peerFor(outsider);
    try {
      const memberRemote = await member.attachDrive(driveId);
      const held = await until(
        async () => {
          member.syncManager.triggerPull(memberRemote);
          return member.client.read.get(workspaceId).catch(() => null);
        },
        Boolean,
        30_000,
      );
      expect(held).toBeTruthy();
      await expect(stranger.attachDrive(driveId)).rejects.toThrow(/Forbidden/);
      expect(
        await stranger.client.read.get(workspaceId).catch(() => null),
      ).toBeNull();
    } finally {
      await member.stop();
      await stranger.stop();
    }
  }, 180_000);

  // AC 14-6
  it("ignores a roster entry any signer but the bot made, so a member who adds themselves to the owners roster stays a member", async () => {
    const state = (await switchboard.client.read.get(workspaceId))
      .state as unknown as {
      global: WorkspaceState;
    };
    const { owners } = state.global.rosters;
    const read = switchboard.client.read;
    const forged = {
      action: {
        type: "ADD_MEMBER",
        input: { address: bob.address },
        context: {
          signer: { user: { address: bob.address }, app: { key: bob.appKey } },
        },
      },
      timestampUtcMs: String(Date.now()),
    };
    const asBob = {
      caller: bob.address.toLowerCase(),
      botRead: {
        get: async (id: string) => {
          const document = await read.get(id);
          if (id !== owners) return document;
          const global = (
            document.state as unknown as { global: { members: string[] } }
          ).global;
          return {
            ...document,
            state: {
              ...document.state,
              global: { ...global, members: [...global.members, bob.address] },
            },
          };
        },
        getOperations: async (id: string, ...rest: unknown[]) => {
          const page = await (
            read.getOperations as (
              ...args: unknown[]
            ) => Promise<{ results: unknown[] }>
          )(id, ...rest);
          return id === owners
            ? { ...page, results: [...page.results, forged] }
            : page;
        },
      },
    } as unknown as AdminContext;

    expect(await roleOf(asBob, state.global)).toBe("MEMBER");
    expect(await rosterAddresses(asBob, owners, state.global)).not.toContain(
      bob.address.toLowerCase(),
    );
    const asAlice = {
      ...asBob,
      caller: alice.address.toLowerCase(),
    } as AdminContext;
    expect(await roleOf(asAlice, state.global)).toBe("OWNER");
  }, 30_000);

  // Known gap, so no AC tag: the host resolves a document's parents through
  // incoming `child` relationships, and a reactor drive links its documents as
  // `drive/child`, so no document inherits its drive's protection and the
  // attachment route admits any signed-in caller. 14-6 holds for sync only.
  it.fails("lets no non-member read an attachment", async () => {
    const outsider = await renown.identity("nobody", "user");
    const bytes = new TextEncoder().encode("quarterly numbers");
    const ticketId = await ticketWithAttachment(bytes);
    expect(
      (
        await until(
          () => download(ticketId, bytes, bob),
          (r) => r.status === 200,
          10_000,
        )
      ).status,
    ).toBe(200);
    const refusedRead = await download(ticketId, bytes, outsider);
    expect(refusedRead.status).toBe(404);
    expect(await refusedRead.text()).not.toContain("quarterly");
  }, 60_000);
});
