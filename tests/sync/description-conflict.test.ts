// 05 "Autosave and conflicts": two machines edit a description offline from
// the same base. After the merge one text is the description everywhere,
// and on the other author's machine their operation is stored with
// StaleRevision, carrying their text. That stored operation is what the
// ticket screen's "changes that didn't apply" finds: the test runs the
// screen's own journal match (ui/screens/ticket/journal.ts) over the
// author's local operations.
import { generateId, type Operation } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountV1,
  ProjectV1,
  TicketV1,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import { Ticket } from "../../document-models/ticket/index.js";
import { errorCodeOf } from "../../ui/lib/errors.js";
import { journal, matchFailures } from "../../ui/screens/ticket/journal.js";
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
let bob: TestIdentity;
let workspace: TrackerWorkspace;
let projectId: string;
const peers: ClientPeer[] = [];

type Description = {
  description: string;
  descriptionRevisionId: string;
};

async function machine(name: string, identity: TestIdentity) {
  const [group, drive] = await Promise.all(
    ["powerhouse/reactor-group", "powerhouse/reactor-drive"].map((type) =>
      tracker.switchboard.client.read.getDocumentModelModule(type),
    ),
  );
  const peer = await startClientPeer({
    name,
    identity,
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
  return { peer, pull: () => peer.syncManager.triggerPull(remote) };
}

async function descriptionOn(client: ClientPeer["client"], id: string) {
  const document = await client.read.get(id).catch(() => null);
  return document
    ? (document.state as unknown as { global: Description }).global
    : undefined;
}

async function operationsOn(client: ClientPeer["client"], id: string) {
  const page = await client.read.getOperations(id, { scopes: ["global"] });
  return page.results as Operation[];
}

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  bob = await tracker.identity("bob");
  workspace = await tracker.createWorkspace(alice, "conflicts");
  projectId = await tracker.createProject(alice, workspace, "DC");
  await tracker.addMember(workspace, bob);
}, 120_000);

afterAll(async () => {
  journal.reset();
  for (const peer of peers) await peer.stop();
  await tracker?.stop();
});

describe("description edits made offline on two machines", () => {
  // AC 05-12
  it("apply one text and keep the other on its author's machine, stored with StaleRevision", async () => {
    const ticketId = await tracker.createTicket(
      workspace,
      projectId,
      "Write the release notes",
    );
    const first = await machine("alice-laptop", alice);
    const second = await machine("bob-desktop", bob);
    let base = "";
    for (const { peer, pull } of [first, second]) {
      const seen = await until(
        async () => (pull(), descriptionOn(peer.client, ticketId)),
        (state) => !!state?.descriptionRevisionId,
        30_000,
      );
      base = seen!.descriptionRevisionId;
    }

    first.peer.link.online = false;
    second.peer.link.online = false;
    const edit = (text: string) =>
      Ticket.actions.setDescription({
        description: text,
        expectedRevisionId: base,
        revisionId: generateId(),
        at: new Date().toISOString(),
      });
    const aliceEdit = edit("Alice's notes: ship on Friday.");
    await (
      await first.peer.client.write.execute(ticketId, "main", [aliceEdit])
    ).readable;
    // Bob's edit is the later one, so the merge re-runs it second.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const bobEdit = edit("Bob's notes: ship on Monday.");
    // The screen journals every dispatched operation of its author.
    journal.record(ticketId, [bobEdit]);
    await (
      await second.peer.client.write.execute(ticketId, "main", [bobEdit])
    ).readable;
    expect(
      (await descriptionOn(second.peer.client, ticketId))?.description,
    ).toBe("Bob's notes: ship on Monday.");

    first.peer.link.online = true;
    await until(
      async () => (
        first.pull(),
        descriptionOn(tracker.switchboard.client, ticketId)
      ),
      (state) => state?.description === "Alice's notes: ship on Friday.",
      30_000,
    );
    second.peer.link.online = true;
    const merged = await until(
      async () => {
        first.pull();
        second.pull();
        return Promise.all(
          [
            tracker.switchboard.client,
            first.peer.client,
            second.peer.client,
          ].map((client) => descriptionOn(client, ticketId)),
        );
      },
      (states) =>
        states.every(
          (state) => state?.description === "Alice's notes: ship on Friday.",
        ),
      30_000,
    );
    // One text applied, the same on the owner and both machines.
    expect(
      new Set(merged.map((state) => state?.descriptionRevisionId)).size,
    ).toBe(1);

    // On Bob's machine his edit is kept in the history with its error and
    // his text, which is what the banner's Keep mine and the pill read.
    // The merge reorders: his first application is undone by the skip of
    // the operation after Alice's, and the re-run is the one stored with
    // the error. Exactly one record of his edit carries it.
    const history = await operationsOn(second.peer.client, ticketId);
    const bobs = history.filter(
      (operation) => operation.action.id === bobEdit.id,
    );
    const failed = bobs.filter((operation) => operation.error);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toBe(bobs.at(-1));
    expect(
      history.some(
        (operation) =>
          operation.index > bobs[0].index &&
          operation.index - operation.skip <= bobs[0].index,
      ),
    ).toBe(true);
    expect(errorCodeOf({ message: failed[0].error! })).toBe("STALE_REVISION");
    expect(failed[0].action.input).toMatchObject({
      description: "Bob's notes: ship on Monday.",
      expectedRevisionId: base,
    });
    expect(
      matchFailures(await operationsOn(second.peer.client, ticketId)),
    ).toEqual([{ actionId: bobEdit.id, code: "STALE_REVISION" }]);
    // No dead letter holds it instead: the history is where it is.
    const letters = await second.peer.syncManager
      .listDeadLetters(
        second.peer.syncManager.list()[0].meta.name,
        undefined,
        100,
      )
      .then((page) => page.results.filter((l) => l.documentId === ticketId));
    expect(letters).toEqual([]);
    // Alice's machine has nothing to offer back to her.
    expect(
      (await operationsOn(first.peer.client, ticketId)).filter(
        (operation) => operation.action.id === aliceEdit.id && operation.error,
      ),
    ).toEqual([]);
  }, 180_000);
});
