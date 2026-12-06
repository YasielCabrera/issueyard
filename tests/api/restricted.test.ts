// 04 "Restricted projects": a member outside a restricted project reads
// nothing of it. Its tickets live in a protected drive the member has no
// permission-table row for, so the index scope drops them from every read
// (lists, search, `resolveRef`), and a client that syncs the drive is
// refused until a row exists.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountV1,
  ProjectV1,
  TicketV1,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  grantRestricted,
  permissionTables,
  restrictedProject,
  restrictedTicket,
  type RestrictedProject,
} from "../harness/restricted/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import { startClientPeer } from "../harness/two-reactors/index.js";

const LIST = `query ($workspaceId: PHID!, $projectId: PHID) {
  listTickets(query: { workspaceId: $workspaceId, projectId: $projectId, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) {
    rows { id key title }
  }
}`;
const SEARCH = `query ($workspaceId: PHID!, $text: String!) {
  searchTickets(workspaceId: $workspaceId, text: $text, includeArchived: false, first: 10) { row { id } }
}`;
const BY_IDS = `query ($workspaceId: PHID!, $ids: [PHID!]!) {
  ticketsByIds(workspaceId: $workspaceId, ids: $ids) { id }
}`;
const RESOLVE = `query ($workspaceId: PHID!, $ref: String!) {
  resolveRef(workspaceId: $workspaceId, ref: $ref) { kind ticketId }
}`;

type Row = { id: string; key: string | null; title: string };

let tracker: Tracker;
let alice: TestIdentity;
let bob: TestIdentity;
let workspace: TrackerWorkspace;
let restricted: RestrictedProject;
let openId: string;
let hiddenId: string;
let hiddenKey: string;

const list = (caller: TestIdentity, projectId?: string) =>
  tracker.call<{ listTickets: { rows: Row[] } }>(
    LIST,
    { workspaceId: workspace.workspaceId, projectId: projectId ?? null },
    caller,
  );

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  bob = await tracker.identity("bob");
  workspace = await tracker.createWorkspace(alice, "scoped");
  const open = await tracker.createProject(alice, workspace, "OPN");
  openId = await tracker.createTicket(workspace, open, "Fix the login page");
  await tracker.addMember(workspace, bob);
  restricted = await restrictedProject(tracker, workspace);
  hiddenId = await restrictedTicket(
    tracker,
    workspace,
    restricted,
    "Rotate the signing key",
  );
  const numbered = await until(
    () => list(alice),
    (result) =>
      (result.data?.listTickets.rows.length ?? 0) === 2 &&
      result.data!.listTickets.rows.every((row) => row.key !== null),
    20_000,
  );
  hiddenKey = numbered.data!.listTickets.rows.find(
    (row) => row.id === hiddenId,
  )!.key!;
  await until(
    () => list(bob),
    (result) => result.errors.length === 0,
    10_000,
  );
}, 240_000);

afterAll(async () => {
  await tracker?.stop();
});

describe("a member outside a restricted project", () => {
  // AC 04-9, AC 06-22
  it("gets none of its tickets from the lists, the search and the id and key lookups", async () => {
    const own = await list(bob);
    expect(own.data?.listTickets.rows.map((row) => row.id)).toEqual([openId]);
    const admin = await list(alice);
    expect(admin.data?.listTickets.rows.map((row) => row.id).sort()).toEqual(
      [openId, hiddenId].sort(),
    );

    const scoped = await list(bob, restricted.projectId);
    expect(scoped.data?.listTickets.rows ?? []).toEqual([]);

    const found = (caller: TestIdentity) =>
      tracker.call<{ searchTickets: { row: { id: string } }[] }>(
        SEARCH,
        { workspaceId: workspace.workspaceId, text: "signing" },
        caller,
      );
    const hit = await until(
      () => found(alice),
      (result) => (result.data?.searchTickets.length ?? 0) > 0,
      10_000,
    );
    expect(hit.data?.searchTickets.map((entry) => entry.row.id)).toEqual([
      hiddenId,
    ]);
    expect((await found(bob)).data?.searchTickets).toEqual([]);

    const byIds = await tracker.call<{ ticketsByIds: { id: string }[] }>(
      BY_IDS,
      { workspaceId: workspace.workspaceId, ids: [hiddenId, openId] },
      bob,
    );
    expect(byIds.data?.ticketsByIds.map((row) => row.id)).toEqual([openId]);

    const resolve = (caller: TestIdentity, ref: string) =>
      tracker.call<{ resolveRef: { kind: string; ticketId: string | null } }>(
        RESOLVE,
        { workspaceId: workspace.workspaceId, ref },
        caller,
      );
    expect((await resolve(alice, hiddenKey)).data?.resolveRef).toMatchObject({
      kind: "TICKET",
      ticketId: hiddenId,
    });
    for (const ref of [hiddenKey, hiddenKey.toLowerCase(), hiddenId])
      expect((await resolve(bob, ref)).data?.resolveRef.kind).toBe("NOT_FOUND");
  }, 60_000);

  // AC 04-9
  it("is refused the drive's sync until a permission row exists", async () => {
    const tables = permissionTables(tracker);
    expect(
      await tables.getUserPermission(
        restricted.driveId,
        bob.address.toLowerCase(),
      ),
    ).toBeNull();
    const group = await tracker.switchboard.client.read.getDocumentModelModule(
      "powerhouse/reactor-group",
    );
    const peer = await startClientPeer({
      name: "bob",
      identity: bob,
      renown: tracker.renown,
      switchboard: tracker.switchboard,
      documentModels: [
        group,
        AccountV1,
        ProjectV1,
        TicketV1,
        ViewV1,
        WorkspaceV1,
      ],
    });
    try {
      await expect(peer.attachDrive(restricted.driveId)).rejects.toThrow(
        /Forbidden: insufficient permissions to read this document/,
      );
      expect(
        await peer.client.read.get(restricted.driveId).catch(() => null),
      ).toBeNull();

      await grantRestricted(tracker, workspace, restricted, bob);
      const remote = await peer.attachDrive(restricted.driveId);
      const pulled = await until(
        async () => {
          peer.syncManager.triggerPull(remote);
          return peer.client.read.get(restricted.projectId).catch(() => null);
        },
        Boolean,
        20_000,
      );
      expect(pulled).not.toBeNull();
    } finally {
      await peer.stop();
    }
  }, 90_000);
});
