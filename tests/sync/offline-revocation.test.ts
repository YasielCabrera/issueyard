/** @module-tag slow */
// 04 "Enforcement per shape": an offline change by someone whose access was
// revoked turns into a denied operation once the revocation arrives, if the
// owner's table still admits them. 04 wants it refused into their dead letter
// once their table row is gone. A
// denied operation is stored with `deniedReason` on the owner and on the
// author's machine (Q2, Q38), and every processor skips it:
// the index row keeps its fields and the notifier tells nobody (Q6). A role
// change reaches a member who is online before their next edit, and their own
// reactor refuses what the new role doesn't allow (Q38).
import { generateId, type Action } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountV1,
  ProjectV1,
  IssueV1,
  IssueV2,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import { Issue } from "../../document-models/issue/index.js";
import { journal, matchFailures } from "../../ui/screens/issue/journal.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import {
  observe,
  startClientPeer,
  type ClientPeer,
} from "../harness/two-reactors/index.js";

type IssueState = {
  title: string;
  assignees: { address: string }[];
  comments: { body: string }[];
};

type Row = {
  id: string;
  title: string;
  assignees: { address: string }[];
  commentCount: number;
};

const DENIED = "no grant permits this operation";

const SET_ROLE = `mutation ($input: SetRoleInput!) { setRole(input: $input) }`;
const REMOVE_MEMBER = `mutation ($w: PHID!, $address: EthereumAddress!) { removeMember(workspaceId: $w, address: $address) }`;
const INBOX = `query ($w: PHID!) { inbox(workspaceId: $w, first: 20) { rows { type issueId } } }`;
const LIST = `query ($w: PHID!, $p: PHID!) {
  listIssues(query: { workspaceId: $w, projectId: $p, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) {
    rows { id title assignees { address } commentCount }
  }
}`;

let tracker: Tracker;
let alice: TestIdentity;
let workspace: TrackerWorkspace;
let projectId: string;
const peers: ClientPeer[] = [];
const at = () => new Date().toISOString();

const stateOf = async (client: ClientPeer["client"], issueId: string) =>
  (
    (await client.read.get(issueId)).state as unknown as {
      global: IssueState;
    }
  ).global;

const operationsOf = async (client: ClientPeer["client"], issueId: string) =>
  (await client.read.getOperations(issueId, { scopes: ["global"] })).results;

const lastRecord = async (
  client: ClientPeer["client"],
  issueId: string,
  actionId: string,
) =>
  (await operationsOf(client, issueId))
    .filter((operation) => operation.action.id === actionId)
    .at(-1);

const rowOf = async (issueId: string) => {
  const result = await tracker.call<{ listIssues: { rows: Row[] } }>(
    LIST,
    { w: workspace.workspaceId, p: projectId },
    alice,
  );
  return result.data?.listIssues.rows.find((row) => row.id === issueId);
};

/** A member's machine with the drive attached and the issue pulled. */
async function machineOf(identity: TestIdentity, issueId: string) {
  const [group, drive] = await Promise.all(
    ["powerhouse/reactor-group", "powerhouse/reactor-drive"].map((type) =>
      tracker.switchboard.client.read.getDocumentModelModule(type),
    ),
  );
  const peer = await startClientPeer({
    name: identity.name,
    identity,
    renown: tracker.renown,
    switchboard: tracker.switchboard,
    documentModels: [
      group,
      drive,
      AccountV1,
      ProjectV1,
      IssueV1,
      IssueV2,
      ViewV1,
      WorkspaceV1,
    ],
  });
  peers.push(peer);
  const remote = await peer.attachDrive(workspace.driveId);
  const pull = () => peer.syncManager.triggerPull(remote);
  // The issue can precede the grant which was added later. Only disconnect
  // a machine that has actually received the member's editing permissions.
  const ready = await until(
    async () => {
      pull();
      const issue = await peer.client.read.get(issueId).catch(() => null);
      const roster = await peer.client.read
        .get(workspace.rosters.members)
        .catch(() => null);
      const members = (
        roster?.state as unknown as
          | { global?: { members?: string[] } }
          | undefined
      )?.global?.members;
      return !!issue && !!members?.includes(identity.address.toLowerCase());
    },
    Boolean,
    30_000,
  );
  expect(ready).toBe(true);
  return { peer, pull };
}

const run = async (peer: ClientPeer, issueId: string, actions: Action[]) => {
  const job = await peer.client.write.execute(issueId, "main", actions);
  await job.readable;
};

const setRole = async (member: TestIdentity, role: string) => {
  const result = await tracker.call(
    SET_ROLE,
    {
      input: {
        workspaceId: workspace.workspaceId,
        address: member.address,
        role,
      },
    },
    alice,
  );
  expect(result.errors).toEqual([]);
};

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "revocations");
  projectId = await tracker.createProject(alice, workspace, "RV");
}, 120_000);

afterAll(async () => {
  journal.reset();
  for (const peer of peers) await peer.stop();
  await tracker?.stop();
});

describe("a member whose access changes while their machine is offline", () => {
  it("has a member edit made after a demotion to guest stored denied on the owner and on their machine, with no row change and no notification", async () => {
    const issueId = await tracker.createIssue(
      workspace,
      projectId,
      "Plan the offsite",
    );
    const bob = await tracker.identity("bob");
    await tracker.addMember(workspace, bob);
    const { peer, pull } = await machineOf(bob, issueId);

    peer.link.online = false;
    await setRole(bob, "GUEST");
    const assign = Issue.actions.addAssignee({
      address: alice.address.toLowerCase(),
      at: at(),
    });
    const comment = Issue.actions.addComment({
      id: generateId(),
      body: `Can you take this? [@Alice](mention:${alice.address.toLowerCase()})`,
      parentId: null,
      internal: false,
      at: at(),
    });
    journal.record(issueId, [assign, comment]);
    await run(peer, issueId, [assign]);
    await run(peer, issueId, [comment]);
    expect((await stateOf(peer.client, issueId)).assignees).toHaveLength(1);

    peer.link.online = true;
    await until(
      async () => {
        pull();
        return stateOf(tracker.switchboard.client, issueId);
      },
      (state) => state.comments.length === 1,
      30_000,
    );
    const onOwner = await lastRecord(
      tracker.switchboard.client,
      issueId,
      assign.id,
    );
    expect(onOwner?.deniedReason).toBe(DENIED);
    expect(onOwner?.error ?? null).toBeNull();
    expect(
      (await lastRecord(tracker.switchboard.client, issueId, comment.id))
        ?.deniedReason ?? null,
    ).toBeNull();
    expect(
      (await stateOf(tracker.switchboard.client, issueId)).assignees,
    ).toEqual([]);

    const row = await until(
      () => rowOf(issueId),
      (found) => found?.commentCount === 1,
      30_000,
    );
    expect(row).toMatchObject({ title: "Plan the offsite", assignees: [] });

    const inbox = await until(
      () =>
        tracker.call<{ inbox: { rows: { type: string; issueId: string }[] } }>(
          INBOX,
          { w: workspace.workspaceId },
          alice,
        ),
      (result) =>
        !!result.data?.inbox.rows.some(
          (item) => item.issueId === issueId && item.type === "MENTIONED",
        ),
      30_000,
    );
    expect(
      inbox.data?.inbox.rows
        .filter((item) => item.issueId === issueId)
        .map((item) => item.type),
    ).toEqual(["MENTIONED"]);

    const onMachine = await until(
      async () => {
        pull();
        return lastRecord(peer.client, issueId, assign.id);
      },
      (record) => !!record?.deniedReason,
      30_000,
    );
    expect(onMachine?.deniedReason).toBe(DENIED);
    expect((await stateOf(peer.client, issueId)).assignees).toEqual([]);
    expect(matchFailures(await operationsOf(peer.client, issueId))).toEqual([
      { actionId: assign.id, code: "DENIED" },
    ]);
    expect(
      (await observe(peer.client, peer.syncManager, issueId)).deadLetters,
    ).toEqual([]);
  }, 180_000);

  it("keeps the removed member's edit on their machine without recording it on the owner", async () => {
    const issueId = await tracker.createIssue(
      workspace,
      projectId,
      "Book the venue",
    );
    const carol = await tracker.identity("carol");
    await tracker.addMember(workspace, carol);
    const { peer, pull } = await machineOf(carol, issueId);

    peer.link.online = false;
    const removed = await tracker.call(
      REMOVE_MEMBER,
      { w: workspace.workspaceId, address: carol.address },
      alice,
    );
    expect(removed.errors).toEqual([]);
    const rename = Issue.actions.setTitle({ title: "Venue booked", at: at() });
    await run(peer, issueId, [rename]);
    expect((await stateOf(peer.client, issueId)).title).toBe("Venue booked");

    peer.link.online = true;
    // The owner refuses the connection itself, so the edit is never sent.
    const failure = await until(
      () => {
        pull();
        const state = peer.syncManager
          .list()
          .map((remote) => remote.channel.getConnectionState().state)
          .find((value) => value === "error");
        return Promise.resolve(state);
      },
      (state) => state === "error",
      30_000,
    );
    expect(failure).toBe("error");
    expect(
      await lastRecord(tracker.switchboard.client, issueId, rename.id),
    ).toBeFalsy();
    expect(await lastRecord(peer.client, issueId, rename.id)).toBeTruthy();
    expect((await stateOf(tracker.switchboard.client, issueId)).title).toBe(
      "Book the venue",
    );
    expect(await rowOf(issueId)).toMatchObject({ title: "Book the venue" });
  }, 180_000);
});

describe("a member demoted to guest while online", () => {
  it("is refused a member edit by their own reactor and keeps the guest operations", async () => {
    const issueId = await tracker.createIssue(
      workspace,
      projectId,
      "Order the badges",
    );
    const dave = await tracker.identity("dave");
    await tracker.addMember(workspace, dave);
    const { peer, pull } = await machineOf(dave, issueId);

    await setRole(dave, "GUEST");
    await until(
      async () => {
        pull();
        const roster = await peer.client.read
          .get(workspace.rosters.guests)
          .catch(() => null);
        return roster
          ? (roster.state as unknown as { global: { members: string[] } })
              .global.members
          : [];
      },
      (members) => members.includes(dave.address.toLowerCase()),
      30_000,
    );

    const job = await peer.client.write.execute(issueId, "main", [
      Issue.actions.setTitle({ title: "Badges ordered", at: at() }),
    ]);
    await expect(job.readable).rejects.toThrow(/Authorization denied/);
    await run(peer, issueId, [
      Issue.actions.addComment({
        id: generateId(),
        body: "I can still comment",
        parentId: null,
        internal: false,
        at: at(),
      }),
    ]);
    const stored = await until(
      async () => {
        pull();
        return stateOf(tracker.switchboard.client, issueId);
      },
      (state) => state.comments.length === 1,
      30_000,
    );
    expect(stored.title).toBe("Order the badges");
    expect(stored.comments.map((c) => c.body)).toEqual(["I can still comment"]);
  }, 120_000);
});
