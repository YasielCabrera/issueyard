// 04 "Trusted-team mode" and 14 "Authorization invariants" on the trusted-team
// build: the four enforcement flags are off, roles are advisory in documents
// but still checked by the mutations, and the drive gate still decides who is
// in. The Switchboard is the project's own package with the hosted auth
// settings and the flags of `scripts/trusted-team.ts`.
import attachmentsPlugin from "@powerhousedao/switchboard/plugins/attachments";
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Issue } from "../../document-models/issue/index.js";
import attachmentGuard from "../../hosts/switchboard/plugins/attachment-guard.js";
import { trustedTeam } from "../../scripts/trusted-team.ts";
import {
  roleOf,
  rosterAddresses,
  type AdminContext,
  type WorkspaceState,
} from "../../subgraphs/issueyard/admin.js";
import { download, hashOf, uploadBytes } from "../harness/attachments.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  projectFeatureFlags,
  type TestSwitchboard,
} from "../harness/switchboard/index.js";
import {
  codeOf as code,
  expectOk,
  setRole,
  startTracker,
  until,
  type Tracker,
} from "../harness/tracker/index.js";
import { trackerPeer } from "../harness/tracker/peer.js";

const build = trustedTeam({
  featureFlags: projectFeatureFlags(),
  auth: {},
});

let tracker: Tracker;
let switchboard: TestSwitchboard;
let alice: TestIdentity;
let bob: TestIdentity;
let mallory: TestIdentity;
let bot: TestIdentity;
let workspaceId: string;
let driveId: string;

const CREATE_PROJECT = `mutation ($input: CreateProjectInput!) { createProject(input: $input) { projectId } }`;
const CLEAR = `mutation { clearDeadLetter(remoteName: "none", id: "none") }`;

/** An issue that records an attachment, with its bytes uploaded by alice. */
async function issueWithAttachment(bytes: Uint8Array) {
  const project = expectOk(
    await tracker.call<{ createProject: { projectId: string } }>(
      CREATE_PROJECT,
      { input: { workspaceId, key: "TT", name: "Team" } },
      alice,
    ),
  ).createProject.projectId;
  const client = switchboard.client;
  const issue = await client.read.newDocument("issueyard/issue");
  const added = await client.write.drives.addFile(driveId, issue);
  await added.readable;
  const projectState = (await client.read.get(project)).state as unknown as {
    global: { statuses: { id: string; category: string }[] };
  };
  const todo = projectState.global.statuses.find(
    (status) => status.category === "UNSTARTED",
  )!;
  const job = await client.write.execute(added.documentId, "main", [
    Issue.actions.initIssue({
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
    Issue.actions.addAttachment({
      id: randomUUID(),
      ref: `attachment://v1:${hashOf(bytes)}`,
      name: "numbers.txt",
      mimeType: "text/plain",
      sizeBytes: bytes.length,
      at: new Date().toISOString(),
    }),
  ]);
  await job.readable;
  await uploadBytes(switchboard.url, alice, bytes, {
    mimeType: "text/plain",
    fileName: "numbers.txt",
  });
  return added.documentId;
}

beforeAll(async () => {
  tracker = await startTracker({
    featureFlags: build.featureFlags,
    plugins: {
      "./hosts/switchboard/plugins/attachment-guard.js": attachmentGuard,
      "@powerhousedao/switchboard/plugins/attachments": attachmentsPlugin,
    },
  });
  ({ switchboard } = tracker);
  [alice, bob, mallory, bot] = await Promise.all(
    ["alice", "bob", "mallory", "bot"].map((name) => tracker.identity(name)),
  );
  ({ workspaceId, driveId } = await tracker.createWorkspace(alice, "crew"));
  expectOk(await setRole(tracker, alice, { workspaceId }, bob, "MEMBER"));
}, 180_000);

afterAll(async () => {
  await tracker?.stop();
});

describe("trusted-team build", () => {
  // AC 04-14, AC 12-14
  it("reports trusted-team mode, and refuses restricted projects and guests while an unrestricted project and the other roles work", async () => {
    const info = expectOk(
      await tracker.call<{ serverInfo: { trustedTeamMode: boolean } }>(
        `query { serverInfo { trustedTeamMode } }`,
        {},
        alice,
      ),
    );
    expect(info.serverInfo.trustedTeamMode).toBe(true);

    expect(
      code(
        await tracker.call(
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
    expect(
      code(await setRole(tracker, alice, { workspaceId }, mallory, "GUEST")),
    ).toBe("ROLE_UNAVAILABLE");
    expectOk(await setRole(tracker, alice, { workspaceId }, mallory, "MEMBER"));
    expectOk(await setRole(tracker, alice, { workspaceId }, mallory, "ADMIN"));
  }, 60_000);

  // AC 04-14
  it("refuses a guest invite from createInvite, and creates a member one", async () => {
    const create = (role: string) =>
      tracker.call(
        `mutation ($input: CreateInviteInput!) { createInvite(input: $input) { id } }`,
        { input: { workspaceId, role, expiresInDays: 7, maxUses: 1 } },
        alice,
      );
    expect(code(await create("GUEST"))).toBe("ROLE_UNAVAILABLE");
    expectOk(await create("MEMBER"));
  }, 60_000);

  // AC 04-14
  it("still refuses admin-only mutations to a member", async () => {
    const outsider = await tracker.identity("carol");
    expect(
      code(await setRole(tracker, bob, { workspaceId }, outsider, "MEMBER")),
    ).toBe("FORBIDDEN");
    expect(
      code(
        await tracker.call(
          `mutation ($workspaceId: PHID!, $address: EthereumAddress!) { removeMember(workspaceId: $workspaceId, address: $address) }`,
          { workspaceId, address: alice.address },
          bob,
        ),
      ),
    ).toBe("FORBIDDEN");
    expect(
      code(
        await tracker.call(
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
    expect(code(await tracker.call(CLEAR, {}, alice))).toBe(
      "DEAD_LETTER_NOT_FOUND",
    );
    for (const caller of [bot, bob, mallory])
      expect(code(await tracker.call(CLEAR, {}, caller))).toBe("FORBIDDEN");
  }, 30_000);

  // AC 14-6
  it("lets no non-member sync the workspace drive", async () => {
    const outsider = await tracker.identity("nobody");
    const peerFor = (identity: TestIdentity) =>
      trackerPeer(tracker, identity.name, identity, {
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
    };
    expect(await roleOf(asAlice, state.global)).toBe("OWNER");
  }, 30_000);

  // AC 14-6. Reactor drive/child edges must inherit protection on byte reads.
  it("lets no non-member read an attachment", async () => {
    const outsider = await tracker.identity("nobody");
    const bytes = new TextEncoder().encode("quarterly numbers");
    const issueId = await issueWithAttachment(bytes);
    expect(
      (
        await until(
          () => download(switchboard.url, bob, bytes, issueId),
          (r) => r.status === 200,
          10_000,
        )
      ).status,
    ).toBe(200);
    const refusedRead = await download(
      switchboard.url,
      outsider,
      bytes,
      issueId,
    );
    expect(refusedRead.status).toBe(404);
    expect(await refusedRead.text()).not.toContain("quarterly");
  }, 60_000);
});
