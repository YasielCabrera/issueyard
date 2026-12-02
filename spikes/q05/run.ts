// Spike Q5: does an operation keep its id when concurrent operations are
// reordered during a merge?
// Run: pnpm spike:q05   (see README.md)
import type { IReactorClient } from "@powerhousedao/reactor";
import { deriveOperationId } from "@powerhousedao/shared/document-model";
import type { Operation } from "document-model";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "../../tests/harness/switchboard/index.js";
import type { ClientPeer } from "../../tests/harness/two-reactors/index.js";
import { startQ17 } from "../../tests/sync/q17-fixtures.js";
import { powerhouseVersion, shorten } from "../q02/enforced.js";
import { Spike, spikeDocumentType } from "../q18/model/index.js";

type Seen = {
  actionId: string;
  operationId: string;
  index: number;
  skip: number;
  by: string;
};

async function operations(
  client: IReactorClient,
  documentId: string,
  names: Record<string, string>,
): Promise<Seen[]> {
  const page = await client.read.getOperations(
    documentId,
    { scopes: ["global"] },
    undefined,
    { cursor: "", limit: 500 },
  );
  return page.results.map((op: Operation) => ({
    actionId: op.action.id,
    operationId: op.id,
    index: op.index,
    skip: op.skip,
    by:
      names[op.action.context?.signer?.user.address.toLowerCase() ?? ""] ?? "?",
  }));
}

async function increment(peer: ClientPeer, documentId: string, by: number) {
  const action = Spike.actions.increment({ by });
  const handle = await peer.client.write.execute(documentId, "main", [action]);
  await handle.written;
  return action.id;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const report: Record<string, unknown> = {
  question: "Q5",
  powerhouse: powerhouseVersion(),
  ranAt: new Date().toISOString(),
  settings:
    "Two-reactor harness: a Switchboard signed in as a bot and two Connect-built peers (alice, bob); four flags on",
};
const run = await startQ17(5);
try {
  const { pair, alice, bob, driveId } = run;
  const names: Record<string, string> = {
    [alice.identity.address]: "alice",
    [bob.identity.address]: "bob",
  };
  const created = await alice.client.write.drives.addFile(
    driveId,
    await alice.client.read.newDocument(spikeDocumentType, { name: "q5" }),
  );
  await created.readable;
  const documentId = created.documentId;
  const baseline = await increment(alice, documentId, 1);
  await pair.settle([driveId, documentId]);

  // Both offline. Four operations with interleaved timestamps: b1 < a1 < b2 < a2.
  alice.link.online = false;
  bob.link.online = false;
  const order: { name: string; actionId: string }[] = [];
  for (const [peer, name] of [
    [bob, "b1"],
    [alice, "a1"],
    [bob, "b2"],
    [alice, "a2"],
  ] as const) {
    order.push({ name, actionId: await increment(peer, documentId, 10) });
    await sleep(5);
  }
  const label = (actionId: string) =>
    actionId === baseline
      ? "base"
      : (order.find((o) => o.actionId === actionId)?.name ?? actionId);
  const before = {
    alice: await operations(alice.client, documentId, names),
    bob: await operations(bob.client, documentId, names),
  };

  // Alice syncs first, then Bob, so the Switchboard and Alice both receive
  // operations stamped before ones they already hold.
  alice.link.online = true;
  await pair.settle([documentId]);
  bob.link.online = true;
  await pair.settle([documentId]);
  await pair.settle([documentId]);

  const after = {
    switchboard: await operations(pair.switchboard.client, documentId, names),
    alice: await operations(alice.client, documentId, names),
    bob: await operations(bob.client, documentId, names),
  };

  const ids = new Map<string, Set<string>>();
  for (const side of [...Object.values(before), ...Object.values(after)])
    for (const op of side) {
      const set = ids.get(op.actionId) ?? new Set<string>();
      set.add(op.operationId);
      ids.set(op.actionId, set);
    }
  const perAction = [...ids].map(([actionId, set]) => ({
    action: label(actionId),
    distinctOperationIds: set.size,
    derivedFromActionId:
      [...set][0] === deriveOperationId(documentId, "global", "main", actionId),
  }));
  const show = (ops: Seen[]) =>
    ops.map(
      (op) =>
        `${op.index}: ${label(op.actionId)} (${op.by}) skip ${op.skip} id ${op.operationId.slice(0, 8)}`,
    );
  report.before = { alice: show(before.alice), bob: show(before.bob) };
  report.after = {
    switchboard: show(after.switchboard),
    alice: show(after.alice),
    bob: show(after.bob),
  };
  report.reordered = Object.fromEntries(
    Object.entries(after).map(([side, ops]) => [
      side,
      ops.some((op) => op.skip > 0),
    ]),
  );
  report.perAction = perAction;
  report.idsUnchanged = perAction.every((p) => p.distinctOperationIds === 1);
  const counters = await Promise.all(
    [pair.switchboard.client, alice.client, bob.client].map(async (c) => {
      const doc = await c.read.get(documentId);
      return (doc.state as unknown as { global: { counter: number } }).global
        .counter;
    }),
  );
  report.counters = {
    switchboard: counters[0],
    alice: counters[1],
    bob: counters[2],
  };
} catch (error) {
  report.fatal =
    error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await run.stop().catch(() => undefined);
  const text = shorten(report);
  writeFileSync(join(REPO_ROOT, "spikes/q05/last-run.json"), `${text}\n`);
  console.log(text);
}
process.exit(0);
