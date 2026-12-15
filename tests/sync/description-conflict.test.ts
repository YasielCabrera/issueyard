// 05 "Autosave and conflicts": two machines edit a description offline from
// the same base. After the merge one text is the description everywhere,
// and on the other author's machine their operation is stored with
// StaleRevision, carrying their text. That stored operation is what the
// issue screen's "changes that didn't apply" finds: the test runs the
// screen's own journal match (ui/screens/issue/journal.ts) over the
// author's local operations. The merge reorders the log, and each operation
// keeps its id on every side (Q5), which the notifier keys its rows on; the
// owner's notifier receives the stored error and tells its author (Q6).
import { generateId } from "document-model";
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

async function idsOf(
  client: ClientPeer["client"],
  issueId: string,
  actionId: string,
) {
  return (await operationsOn(client, issueId))
    .filter((operation) => operation.action.id === actionId)
    .map((operation) => operation.id);
}

const INBOX = `query ($w: PHID!) { inbox(workspaceId: $w, first: 20) { rows { type issueId payload } } }`;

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
    const issueId = await tracker.createIssue(
      workspace,
      projectId,
      "Write the release notes",
    );
    const first = await machine("alice-laptop", alice);
    const second = await machine("bob-desktop", bob);
    let base = "";
    for (const { peer, pull } of [first, second]) {
      const seen = await until(
        async () => (pull(), descriptionOn(peer.client, issueId)),
        (state) => !!state?.descriptionRevisionId,
        30_000,
      );
      base = seen!.descriptionRevisionId;
    }

    first.peer.link.online = false;
    second.peer.link.online = false;
    const edit = (text: string) =>
      Issue.actions.setDescription({
        description: text,
        expectedRevisionId: base,
        revisionId: generateId(),
        at: new Date().toISOString(),
      });
    const aliceEdit = edit("Alice's notes: ship on Friday.");
    await (
      await first.peer.client.write.execute(issueId, "main", [aliceEdit])
    ).readable;
    // Bob's edit is the later one, so the merge re-runs it second.
    await new Promise((resolve) => setTimeout(resolve, 20));
    const bobEdit = edit("Bob's notes: ship on Monday.");
    // The screen journals every dispatched operation of its author.
    journal.record(issueId, [bobEdit]);
    await (
      await second.peer.client.write.execute(issueId, "main", [bobEdit])
    ).readable;
    expect(
      (await descriptionOn(second.peer.client, issueId))?.description,
    ).toBe("Bob's notes: ship on Monday.");
    const [aliceId] = await idsOf(first.peer.client, issueId, aliceEdit.id);
    const [bobId] = await idsOf(second.peer.client, issueId, bobEdit.id);
    expect(aliceId).toBeTruthy();
    expect(bobId).toBeTruthy();

    first.peer.link.online = true;
    await until(
      async () => (
        first.pull(),
        descriptionOn(tracker.switchboard.client, issueId)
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
          ].map((client) => descriptionOn(client, issueId)),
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
    const history = await operationsOn(second.peer.client, issueId);
    const bobs = history.filter(
      (operation) => operation.action.id === bobEdit.id,
    );
    const failed = bobs.filter((operation) => operation.error);
    expect(failed).toHaveLength(1);
    expect(failed[0]).toBe(bobs.at(-1));
    expect(bobs.length).toBeGreaterThan(1);
    expect(new Set(bobs.map((operation) => operation.id))).toStrictEqual(
      new Set([bobId]),
    );
    // Alice's text wins on every side before Bob's edit reaches her machine,
    // so wait for the edit itself.
    expect(
      await until(
        async () => {
          first.pull();
          return Promise.all(
            [tracker.switchboard.client, first.peer.client].map((client) =>
              idsOf(client, issueId, bobEdit.id),
            ),
          );
        },
        (sides) => sides.every((ids) => ids.length > 0),
        30_000,
      ),
    ).toEqual([[bobId], [bobId]]);
    for (const client of [
      tracker.switchboard.client,
      first.peer.client,
      second.peer.client,
    ])
      expect(new Set(await idsOf(client, issueId, aliceEdit.id))).toStrictEqual(
        new Set([aliceId]),
      );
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
      matchFailures(await operationsOn(second.peer.client, issueId)),
    ).toEqual([{ actionId: bobEdit.id, code: "STALE_REVISION" }]);
    // No dead letter holds it instead: the history is where it is.
    const letters = await second.peer.syncManager
      .listDeadLetters(
        second.peer.syncManager.list()[0].meta.name,
        undefined,
        100,
      )
      .then((page) => page.results.filter((l) => l.documentId === issueId));
    expect(letters).toEqual([]);
    // Alice's machine has nothing to offer back to her.
    expect(
      (await operationsOn(first.peer.client, issueId)).filter(
        (operation) => operation.action.id === aliceEdit.id && operation.error,
      ),
    ).toEqual([]);

    // The owner stored Bob's edit with the error too, and its notifier
    // tells Bob, and only Bob, that the edit didn't apply.
    expect(
      (await operationsOn(tracker.switchboard.client, issueId))
        .filter((operation) => operation.action.id === bobEdit.id)
        .map((operation) => errorCodeOf({ message: operation.error ?? "" })),
    ).toEqual(["STALE_REVISION"]);
    type Inbox = { inbox: { rows: { type: string; issueId: string }[] } };
    const inboxOf = (identity: TestIdentity) =>
      tracker.call<Inbox>(INBOX, { w: workspace.workspaceId }, identity);
    const told = await until(
      () => inboxOf(bob),
      (result) =>
        !!result.data?.inbox.rows.some(
          (row) => row.type === "EDIT_NOT_APPLIED",
        ),
      30_000,
    );
    expect(told.errors).toEqual([]);
    expect(told.data?.inbox.rows).toEqual([
      {
        type: "EDIT_NOT_APPLIED",
        issueId,
        payload: { target: "description", error: "StaleRevision" },
      },
    ]);
    expect(
      (await inboxOf(alice)).data?.inbox.rows.filter(
        (row) => row.type === "EDIT_NOT_APPLIED",
      ),
    ).toEqual([]);
  }, 180_000);
});
