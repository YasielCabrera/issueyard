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
import { Issue } from "../../document-models/issue/index.js";
import { errorCodeOf } from "../../ui/lib/errors.js";
import { journal } from "../../ui/screens/issue/journal.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import { trackerDevice } from "../harness/tracker/peer.js";
import type { ClientPeer } from "../harness/two-reactors/index.js";
import { idsOf, mergeOfflineEdits, operationsOn } from "./offline-edits.js";

let tracker: Tracker;
let alice: TestIdentity;
let bob: TestIdentity;
let workspace: TrackerWorkspace;
let projectId: string;
const peers: ClientPeer[] = [];

const machine = (name: string, identity: TestIdentity) =>
  trackerDevice(tracker, peers, workspace.driveId, name, identity);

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
    const { aliceEdit, bobEdit, aliceId, bobId, history, bobs } =
      await mergeOfflineEdits(
        tracker,
        issueId,
        [first, second],
        ["Alice's notes: ship on Friday.", "Bob's notes: ship on Monday."],
        (description, expectedRevisionId) =>
          Issue.actions.setDescription({
            description,
            expectedRevisionId,
            revisionId: generateId(),
            at: new Date().toISOString(),
          }),
      );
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
    // No dead letter holds it instead: the history is where it is.
    const letters = await second.peer.syncManager
      .listDeadLetters(
        second.peer.syncManager.list()[0].meta.name,
        undefined,
        100,
      )
      .then((page) => page.results.filter((l) => l.documentId === issueId));
    expect(letters).toEqual([]);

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
