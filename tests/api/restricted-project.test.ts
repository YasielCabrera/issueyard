/** @module-tag slow */
// 04 "Restricted projects" through the real path: `createProject` with
// `restricted: true`, the roster the owner fills with `setRole`, and the
// roster sync that turns it into permission rows. A member outside the
// roster gets no row and reads nothing; one added to it does; and a guest in
// the roster reads the drive but can't add a document to it.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountV1,
  ProjectV1,
  IssueV1,
  IssueV2,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import { permissionTables } from "../harness/restricted/index.js";
import {
  startTracker,
  until,
  type GraphQLResult,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import {
  startClientPeer,
  type ClientPeer,
} from "../harness/two-reactors/index.js";

const SET_ROLE = `mutation ($input: SetRoleInput!) { setRole(input: $input) }`;
const CREATE_RESTRICTED = `mutation ($workspaceId: PHID!) {
  createProject(input: { workspaceId: $workspaceId, key: "VAULT", name: "Vault", restricted: true }) { projectId driveId }
}`;
const LIST = `query ($workspaceId: PHID!) {
  listIssues(query: { workspaceId: $workspaceId, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) {
    rows { id title }
  }
}`;

let tracker: Tracker;
let alice: TestIdentity;
let bob: TestIdentity;
let carol: TestIdentity;
let gina: TestIdentity;
let workspace: TrackerWorkspace;
let projectId: string;
let driveId: string;
let hiddenId: string;
const peers: ClientPeer[] = [];

const expectOk = <T>(result: GraphQLResult<T>): T => {
  expect(result.errors).toEqual([]);
  return result.data!;
};

const setRole = (member: TestIdentity, role: string, projectIds: string[]) =>
  tracker.call(
    SET_ROLE,
    {
      input: {
        workspaceId: workspace.workspaceId,
        address: member.address,
        role,
        projectIds,
      },
    },
    alice,
  );

const row = (member: TestIdentity) =>
  permissionTables(tracker).getUserPermission(
    driveId,
    member.address.toLowerCase(),
  );

const titles = async (caller: TestIdentity) =>
  (
    await tracker.call<{ listIssues: { rows: { title: string }[] } }>(
      LIST,
      { workspaceId: workspace.workspaceId },
      caller,
    )
  ).data?.listIssues.rows.map((entry) => entry.title);

async function peerOf(identity: TestIdentity) {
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
  return peer;
}

/** Attaches the restricted drive and pulls until the project document is held. */
async function attached(peer: ClientPeer) {
  const remote = await peer.attachDrive(driveId);
  await until(
    async () => {
      peer.syncManager.triggerPull(remote);
      return peer.client.read.get(projectId).catch(() => null);
    },
    Boolean,
    30_000,
  );
}

beforeAll(async () => {
  tracker = await startTracker();
  [alice, bob, carol, gina] = await Promise.all(
    ["alice", "bob", "carol", "gina"].map((name) => tracker.identity(name)),
  );
  workspace = await tracker.createWorkspace(alice, "vaults");
  await tracker.addMember(workspace, bob, "members");
  await tracker.addMember(workspace, carol, "members");
  await tracker.addMember(workspace, gina, "guests");
  ({ projectId, driveId } = expectOk(
    await tracker.call<{
      createProject: { projectId: string; driveId: string };
    }>(CREATE_RESTRICTED, { workspaceId: workspace.workspaceId }, alice),
  ).createProject);
  expectOk(await setRole(bob, "MEMBER", [projectId]));
  expectOk(await setRole(gina, "GUEST", [projectId]));
  hiddenId = await tracker.createIssue(
    { ...workspace, driveId },
    projectId,
    "Rotate the signing key",
  );
}, 240_000);

afterAll(async () => {
  for (const peer of peers) await peer.stop();
  await tracker?.stop();
});

describe("a restricted project made by createProject", () => {
  // AC 04-9
  it("gives a member outside its roster no permission row, no read and no sync until the roster adds them", async () => {
    expect(await row(alice)).toBe("WRITE");
    expect(await row(bob)).toBe("WRITE");
    expect(await row(carol)).toBeNull();

    await until(
      () => titles(alice),
      (rows) => rows?.length === 1,
      20_000,
    );
    expect(await titles(bob)).toEqual(["Rotate the signing key"]);
    const selected = await tracker.call(
      LIST,
      { workspaceId: workspace.workspaceId },
      bob,
      { "x-issueyard-drive-id": workspace.driveId },
    );
    expect(expectOk(selected)).toEqual({ listIssues: { rows: [] } });
    const mismatched = await tracker.call(
      LIST,
      { workspaceId: workspace.workspaceId },
      bob,
      { "x-issueyard-drive-id": driveId },
    );
    expect(mismatched.errors[0]?.extensions?.code).toBe("NOT_FOUND");
    expect(await titles(carol)).toEqual([]);

    const outsider = await peerOf(carol);
    await expect(outsider.attachDrive(driveId)).rejects.toThrow(/Forbidden/);
    expect(
      await outsider.client.read.get(hiddenId).catch(() => null),
    ).toBeNull();

    expectOk(await setRole(carol, "MEMBER", [projectId]));
    expect(await row(carol)).toBe("WRITE");
    await attached(await peerOf(carol));
    expect(await titles(carol)).toEqual(["Rotate the signing key"]);
  }, 120_000);

  // AC 04-8
  it("lets a member's client add a document to the drive, and denies a guest's", async () => {
    const adding = async (identity: TestIdentity) => {
      const peer = await peerOf(identity);
      await attached(peer);
      const issue = await peer.client.read.newDocument("issueyard/issue");
      const job = await peer.client.write.drives.addFile(driveId, issue);
      await job.readable;
    };
    await expect(adding(gina)).rejects.toThrow(/Authorization denied/);
    await expect(adding(bob)).resolves.toBeUndefined();
  }, 120_000);
});
