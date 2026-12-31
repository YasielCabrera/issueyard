// 09 "Initiative detail": two people edit an initiative description offline
// from the same base. After the merge one text is the description
// everywhere, and the later author's edit is stored with StaleRevision
// carrying their text, so the screen offers Reload / Keep mine instead of
// overwriting silently. The test runs the screen's own journal match
// (ui/screens/issue/journal.ts) over the author's local operations.
import { generateId } from "document-model";
import { afterAll, beforeAll, describe, it } from "vitest";
import { InitiativeV1 } from "../../document-models/index.js";
import { initiativePolicy } from "../../document-models/initiative/policy.js";
import { journal } from "../../ui/screens/issue/journal.js";
import type { TestIdentity } from "../harness/renown/index.js";
import { storeDocument } from "../harness/store-document.js";
import {
  startTracker,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";
import { trackerDevice } from "../harness/tracker/peer.js";
import type { ClientPeer } from "../harness/two-reactors/index.js";
import { mergeOfflineEdits } from "./offline-edits.js";

let tracker: Tracker;
let alice: TestIdentity;
let bob: TestIdentity;
let workspace: TrackerWorkspace;
const peers: ClientPeer[] = [];

const machine = (name: string, identity: TestIdentity) =>
  trackerDevice(tracker, peers, workspace.driveId, name, identity);

const makeInitiative = (title: string) =>
  storeDocument(
    tracker.switchboard.client,
    workspace.driveId,
    "issueyard/initiative",
    initiativePolicy(workspace.rosters, workspace.botAddress),
    [
      InitiativeV1.actions.initInitiative({
        title,
        description: "Shared goal.",
        revisionId: generateId(),
        at: new Date().toISOString(),
      }),
    ],
  );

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
    const initiativeId = await makeInitiative("Launch");
    const first = await machine("initiative-alice", alice);
    const second = await machine("initiative-bob", bob);
    await mergeOfflineEdits(
      tracker,
      initiativeId,
      [first, second],
      ["Alice's goal: ship on Friday.", "Bob's goal: ship on Monday."],
      (description, expectedRevisionId) =>
        InitiativeV1.actions.setInitiativeDescription({
          description,
          expectedRevisionId,
          revisionId: generateId(),
          at: new Date().toISOString(),
        }),
    );
  }, 180_000);
});
