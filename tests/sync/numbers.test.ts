// The allocator and the index across two reactors: the owner's Switchboard
// with the project package, and Connect-shaped client peers of the owner's
// account. A ticket created on a device cut off from the owner gets its
// number when it syncs; a device that receives a ticket only after a move
// opens it from its old key with what it holds.
import { generateId } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountV1,
  ProjectV1,
  TicketV1,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import { Ticket } from "../../document-models/ticket/index.js";
import { ticketPolicy } from "../../document-models/ticket/policy.js";
import {
  resolveKeyLocally,
  type LocalTicket,
} from "../../packages/filters/src/index.js";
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
let tl: string;
let ops: string;
const peers: ClientPeer[] = [];

type TicketState = LocalTicket & { title: string };

async function device(name: string) {
  const [group, drive] = await Promise.all(
    ["powerhouse/reactor-group", "powerhouse/reactor-drive"].map((type) =>
      tracker.switchboard.client.read.getDocumentModelModule(type),
    ),
  );
  const peer = await startClientPeer({
    name,
    identity: alice,
    renown: tracker.renown,
    switchboard: tracker.switchboard,
    documentModels: [
      group,
      drive,
      AccountV1,
      ProjectV1,
      TicketV1,
      ViewV1,
      WorkspaceV1,
    ],
  });
  peers.push(peer);
  const remote = await peer.attachDrive(workspace.driveId);
  const pull = () => peer.syncManager.triggerPull(remote);
  return { peer, pull };
}

async function stateOn(peer: ClientPeer, id: string) {
  const document = await peer.client.read.get(id).catch(() => null);
  return document
    ? ((document.state as unknown as { global: TicketState }).global ?? null)
    : null;
}

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "devices");
  tl = await tracker.createProject(alice, workspace, "TL");
  ops = await tracker.createProject(alice, workspace, "OPS");
}, 120_000);

afterAll(async () => {
  for (const peer of peers) await peer.stop();
  await tracker?.stop();
});

describe("numbers across devices", () => {
  let ticketId = "";

  it("numbers a ticket created on a device offline from the owner once it syncs", async () => {
    const { peer, pull } = await device("laptop");
    type Statuses = { statuses: { id: string; category: string }[] };
    const statuses = await until(
      async () => {
        pull();
        const project = await peer.client.read.get(tl).catch(() => null);
        return (
          (project?.state as unknown as { global?: Statuses } | undefined)
            ?.global?.statuses ?? []
        );
      },
      (list) => list.length > 0,
      20_000,
    );
    const todo = statuses.find((status) => status.category === "UNSTARTED")!;

    peer.link.online = false;
    const policy = ticketPolicy(workspace.rosters, workspace.botAddress);
    const draft = await peer.client.read.newDocument("ticket-landia/ticket", {
      initialState: { auth: policy },
    });
    (draft.state as { auth?: unknown }).auth = policy;
    const added = await peer.client.write.drives.addFile(
      workspace.driveId,
      draft,
    );
    await added.readable;
    ticketId = added.documentId;
    const created = await peer.client.write.execute(ticketId, "main", [
      Ticket.actions.initTicket({
        projectId: tl,
        title: "Written on a plane",
        description: "",
        revisionId: generateId(),
        statusId: todo.id,
        sortKey: "a0",
        priority: "NONE",
        source: "NATIVE",
        at: new Date().toISOString(),
      } as never),
    ]);
    await created.readable;
    expect((await stateOn(peer, ticketId))?.number).toBeNull();
    expect(
      await tracker.switchboard.client.read.get(ticketId).catch(() => null),
    ).toBeNull();

    peer.link.online = true;
    const numbered = await until(
      async () => {
        pull();
        return (await stateOn(peer, ticketId))?.number ?? null;
      },
      (number) => number !== null,
      30_000,
    );
    expect(numbered).toBe(1);
  }, 90_000);

  // AC 05-33
  it("opens a moved ticket from its old key on a device that got it only after the move", async () => {
    const opsTodo = (
      (await tracker.switchboard.client.read.get(ops)).state as unknown as {
        global: { statuses: { id: string; category: string }[] };
      }
    ).global.statuses.find((status) => status.category === "UNSTARTED")!;
    const moved = await tracker.switchboard.client.write.execute(
      ticketId,
      "main",
      [
        Ticket.actions.moveToProject({
          projectId: ops,
          statusId: opsTodo.id,
          labelIds: [],
          at: new Date().toISOString(),
        }),
      ],
    );
    await moved.readable;
    const owner = await until(
      async () =>
        (
          (await tracker.switchboard.client.read.get(ticketId))
            .state as unknown as { global: TicketState }
        ).global,
      (state) => state.number !== null,
      15_000,
    );
    expect(owner.formerNumbers).toEqual([
      { projectId: tl, number: 1, reason: "MOVED" },
    ]);
    expect(owner).toMatchObject({ projectId: ops, number: 1 });

    const { peer, pull } = await device("phone");
    const received = await until(
      async () => {
        pull();
        return stateOn(peer, ticketId);
      },
      (state) => state?.number === 1 && state.projectId === ops,
      30_000,
    );
    expect(received?.formerNumbers).toEqual([
      { projectId: tl, number: 1, reason: "MOVED" },
    ]);

    // Offline from here: the phone answers from the documents it holds.
    peer.link.online = false;
    const projects = await Promise.all(
      [tl, ops].map(async (id) => ({
        id,
        key: (
          (await peer.client.read.get(id)).state as unknown as {
            global: { key: string };
          }
        ).global.key,
      })),
    );
    const tickets = [{ ...received!, id: ticketId }];
    expect(resolveKeyLocally("TL-1", projects, tickets)).toEqual({
      kind: "MOVED",
      ticketId,
      projectId: ops,
    });
    expect(resolveKeyLocally("ops-1", projects, tickets)).toEqual({
      kind: "TICKET",
      ticketId,
    });
    expect(resolveKeyLocally("TL-2", projects, tickets)).toEqual({
      kind: "NOT_FOUND",
    });
  }, 90_000);
});
