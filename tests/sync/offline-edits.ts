// The steps two description tests share: two machines edit one description
// offline from the same base, and the later edit loses the merge.
import type { Action } from "document-model";
import { expect } from "vitest";
import { errorCodeOf } from "../../ui/lib/errors.js";
import { journal, matchFailures } from "../../ui/screens/issue/journal.js";
import { until, type Tracker } from "../harness/tracker/index.js";
import type { TrackerDevice } from "../harness/tracker/peer.js";
import { stateOf, type ClientPeer } from "../harness/two-reactors/index.js";

type Description = { description: string; descriptionRevisionId: string };

export async function operationsOn(client: ClientPeer["client"], id: string) {
  const page = await client.read.getOperations(id, { scopes: ["global"] });
  return page.results;
}

export async function idsOf(
  client: ClientPeer["client"],
  id: string,
  actionId: string,
) {
  return (await operationsOn(client, id))
    .filter((operation) => operation.action.id === actionId)
    .map((operation) => operation.id);
}

/** Alice edits on `first`, then Bob on `second`; her text is the one applied. */
export async function mergeOfflineEdits(
  tracker: Tracker,
  id: string,
  [first, second]: [TrackerDevice, TrackerDevice],
  [aliceText, bobText]: [string, string],
  edit: (description: string, expectedRevisionId: string) => Action,
) {
  const owner = tracker.switchboard.client;
  const descriptionOn = (client: ClientPeer["client"]) =>
    stateOf<Description>(client, id);
  let base = "";
  for (const { peer, pull } of [first, second]) {
    const seen = await until(
      async () => (pull(), descriptionOn(peer.client)),
      (state) => !!state?.descriptionRevisionId,
      30_000,
    );
    base = seen!.descriptionRevisionId;
  }

  first.peer.link.online = false;
  second.peer.link.online = false;
  const aliceEdit = edit(aliceText, base);
  await (
    await first.peer.client.write.execute(id, "main", [aliceEdit])
  ).readable;
  // Bob's edit is the later one, so the merge re-runs it second.
  await new Promise((resolve) => setTimeout(resolve, 20));
  const bobEdit = edit(bobText, base);
  // The screen journals every dispatched operation of its author.
  journal.record(id, [bobEdit]);
  await (
    await second.peer.client.write.execute(id, "main", [bobEdit])
  ).readable;
  expect((await descriptionOn(second.peer.client))?.description).toBe(bobText);
  const [aliceId] = await idsOf(first.peer.client, id, aliceEdit.id);
  const [bobId] = await idsOf(second.peer.client, id, bobEdit.id);
  expect(aliceId).toBeTruthy();
  expect(bobId).toBeTruthy();

  first.peer.link.online = true;
  await until(
    async () => (first.pull(), descriptionOn(owner)),
    (state) => state?.description === aliceText,
    30_000,
  );
  second.peer.link.online = true;
  const merged = await until(
    async () => {
      first.pull();
      second.pull();
      return Promise.all(
        [owner, first.peer.client, second.peer.client].map(descriptionOn),
      );
    },
    (states) => states.every((state) => state?.description === aliceText),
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
  const history = await operationsOn(second.peer.client, id);
  const bobs = history.filter(
    (operation) => operation.action.id === bobEdit.id,
  );
  const failed = bobs.filter((operation) => operation.error);
  expect(failed).toHaveLength(1);
  expect(failed[0]).toBe(bobs.at(-1));
  expect(errorCodeOf({ message: failed[0].error! })).toBe("STALE_REVISION");
  expect(failed[0].action.input).toMatchObject({
    description: bobText,
    expectedRevisionId: base,
  });
  expect(matchFailures(history)).toEqual([
    { actionId: bobEdit.id, code: "STALE_REVISION" },
  ]);
  // Alice's machine has nothing to offer back to her.
  expect(
    (await operationsOn(first.peer.client, id)).filter(
      (operation) => operation.action.id === aliceEdit.id && operation.error,
    ),
  ).toEqual([]);
  return { aliceEdit, bobEdit, aliceId, bobId, history, bobs };
}
