// 09 "Initiative detail": two people edit an initiative description offline
// from the same base. After the merge one text is the description
// everywhere, and the later author's edit is stored with StaleRevision
// carrying their text, so the screen offers Reload / Keep mine instead of
// overwriting silently. The test runs the screen's own journal match
// (ui/screens/issue/journal.ts) over the author's local operations.
import { generateId } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  AccountV1,
  InitiativeV1,
  ProjectV1,
  IssueV1,
  IssueV2,
  ViewV1,
  WorkspaceV1,
} from "../../document-models/index.js";
import { initiativePolicy } from "../../document-models/initiative/policy.js";
import { errorCodeOf } from "../../ui/lib/errors.js";
import { journal, matchFailures } from "../../ui/screens/issue/journal.js";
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
const peers: ClientPeer[] = [];

type Description = { description: string; descriptionRevisionId: string };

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
      InitiativeV1,
      ProjectV1,
      IssueV1,
      IssueV2,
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
  return page.results;
}

async function makeInitiative(client: ClientPeer["client"], title: string) {
  const policy = initiativePolicy(workspace.rosters, workspace.botAddress);
  const draft = await client.read.newDocument("issueyard/initiative", {
    initialState: { auth: policy },
  });
  (draft.state as { auth?: unknown }).auth = policy;
  const added = await client.write.drives.addFile(workspace.driveId, draft);
  await added.readable;
  const created = await client.write.execute(added.documentId, "main", [
    InitiativeV1.actions.initInitiative({
      title,
      description: "Shared goal.",
      revisionId: generateId(),
      at: new Date().toISOString(),
    }),
  ]);
  await created.readable;
  return added.documentId;
}

beforeAll(async () => {
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  bob = await tracker.identity("bob");
  workspace = await tracker.createWorkspace(alice, "initiatives");
  await tracker.addMember(workspace, bob);
}, 120_000);

afterAll(async () => {
  journal.reset();
  for (const peer of peers) await peer.stop();
  await tracker?.stop();
});

describe("initiative description edits made offline on two machines", () => {
  // AC 09-14
  it("apply one text and keep the other on its author's machine, stored with StaleRevision", async () => {
    const initiativeId = await makeInitiative(
      tracker.switchboard.client,
      "Launch",
    );
    const first = await machine("initiative-alice", alice);
    const second = await machine("initiative-bob", bob);
    let base = "";
    for (const { peer, pull } of [first, second]) {
      const seen = await until(
        async () => (pull(), descriptionOn(peer.client, initiativeId)),
        (state) => !!state?.descriptionRevisionId,
        30_000,
      );
      base = seen!.descriptionRevisionId;
    }

    first.peer.link.online = false;
    second.peer.link.online = false;
    const edit = (text: string) =>
      InitiativeV1.actions.setInitiativeDescription({
        description: text,
        expectedRevisionId: base,
        revisionId: generateId(),
        at: new Date().toISOString(),
      });
    const aliceEdit = edit("Alice's goal: ship on Friday.");
    await (
      await first.peer.client.write.execute(initiativeId, "main", [aliceEdit])
    ).readable;
    await new Promise((resolve) => setTimeout(resolve, 20));
    const bobEdit = edit("Bob's goal: ship on Monday.");
    journal.record(initiativeId, [bobEdit]);
    await (
      await second.peer.client.write.execute(initiativeId, "main", [bobEdit])
    ).readable;

    first.peer.link.online = true;
    await until(
      async () => (
        first.pull(),
        descriptionOn(tracker.switchboard.client, initiativeId)
      ),
      (state) => state?.description === "Alice's goal: ship on Friday.",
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
          ].map((client) => descriptionOn(client, initiativeId)),
        );
      },
      (states) =>
        states.every(
          (state) => state?.description === "Alice's goal: ship on Friday.",
        ),
      30_000,
    );
    expect(
      new Set(merged.map((state) => state?.descriptionRevisionId)).size,
    ).toBe(1);

    const history = await operationsOn(second.peer.client, initiativeId);
    const bobs = history.filter(
      (operation) => operation.action.id === bobEdit.id,
    );
    const failed = bobs.filter((operation) => operation.error);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toBe(bobs.at(-1));
    expect(errorCodeOf({ message: failed[0].error! })).toBe("STALE_REVISION");
    expect(failed[0].action.input).toMatchObject({
      description: "Bob's goal: ship on Monday.",
      expectedRevisionId: base,
    });
    expect(matchFailures(history)).toEqual([
      { actionId: bobEdit.id, code: "STALE_REVISION" },
    ]);
    expect(
      (await operationsOn(first.peer.client, initiativeId)).filter(
        (operation) => operation.action.id === aliceEdit.id && operation.error,
      ),
    ).toEqual([]);
  }, 180_000);
});
