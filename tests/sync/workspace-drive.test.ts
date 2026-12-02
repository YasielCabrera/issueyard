// What a Connect-shaped peer receives of a workspace drive that
// createWorkspace and createProject made on the Switchboard: every document
// arrives, and the drive's relationships list them, which is how
// ui/lib/workspace.ts finds them (02 "createWorkspace", step 5).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountV1,
  ProjectV1,
  TicketV1,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import { filesFromEdges, type DriveEdge } from "../../ui/lib/workspace.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import {
  startClientPeer,
  type ClientPeer,
} from "../harness/two-reactors/index.js";

let tracker: Tracker;
let alice: TestIdentity;
let workspace: TrackerWorkspace;
let projectIds: string[];
let peer: ClientPeer;
let pull: () => void;

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "drive");
  projectIds = [
    await tracker.createProject(alice, workspace, "TL"),
    await tracker.createProject(alice, workspace, "OPS"),
  ];
  // The models Connect registers: the drive and group models with the
  // project's own (tests/sync/connect-models checks Connect ships the group).
  const modules = await Promise.all(
    ["powerhouse/reactor-drive", "powerhouse/reactor-group"].map((type) =>
      tracker.switchboard.client.read.getDocumentModelModule(type),
    ),
  );
  peer = await startClientPeer({
    name: "connect",
    identity: alice,
    renown: tracker.renown,
    switchboard: tracker.switchboard,
    documentModels: [
      ...modules,
      AccountV1,
      ProjectV1,
      TicketV1,
      ViewV1,
      WorkspaceV1,
    ],
  });
  const remote = await peer.attachDrive(workspace.driveId);
  pull = () => peer.syncManager.triggerPull(remote);
}, 120_000);

afterAll(async () => {
  await peer?.stop();
  await tracker?.stop();
});

async function edges() {
  const found: DriveEdge[] = [];
  let page = await peer.client.read.getOutgoingRelationshipEdges(
    workspace.driveId,
  );
  for (;;) {
    found.push(...page.results);
    if (!page.next) break;
    page = await page.next();
  }
  return found;
}

const typeOf = async (ids: string[]) => {
  const types = new Map<string, string>();
  for (const id of ids) {
    const document = await peer.client.read.get(id).catch(() => undefined);
    if (document) types.set(id, document.header.documentType);
  }
  return types;
};

describe("a workspace drive on a Connect-shaped peer", () => {
  it("receives the workspace, its rosters and its projects, and lists them from the drive's relationships", async () => {
    const files = await until(
      async () => {
        pull();
        // Until the drive itself has arrived, it has no edges to read.
        const found = await edges().catch(() => []);
        return filesFromEdges(found, typeOf);
      },
      (list) =>
        list.some((f) => f.id === workspace.workspaceId) &&
        projectIds.every((id) => list.some((f) => f.id === id)),
      30_000,
    );
    const types = new Map(files.map((f) => [f.id, f.documentType]));
    expect(types.get(workspace.workspaceId)).toBe("ticket-landia/workspace");
    for (const name of ["owners", "admins", "members", "guests"] as const)
      expect(types.get(workspace.rosters[name])).toBe(
        "powerhouse/reactor-group",
      );
    for (const projectId of projectIds)
      expect(types.get(projectId)).toBe("ticket-landia/project");
  }, 60_000);

  it("finds none of them through find({ parentId }), which follows only document-drive child edges", async () => {
    // A canary for the Powerhouse defect the UI works around: when this
    // starts returning the drive's documents, ui/lib/workspace.ts can list
    // them with find again.
    const found = await peer.client.find({ parentId: workspace.driveId });
    expect(found.results).toEqual([]);
  });
});
