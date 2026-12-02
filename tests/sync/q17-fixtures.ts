// The Q17 fixtures (16 "Spikes", AC 16-5): concurrent offline edits run on a
// Switchboard and two client peers, and what each side ends up holding.
// Shared by the tests/sync/q17-*.test.ts suite and spikes/q17/run.ts.
import { SyncStatus } from "@powerhousedao/reactor";
import type { Action } from "document-model";
import {
  q17Inputs,
  registryBatches,
  seedHeader,
} from "../../scripts/seed/datasets.js";
import { Spike } from "../../spikes/q18/model/index.js";
import { RenownDouble } from "../harness/renown/index.js";
import { REPO_ROOT } from "../harness/switchboard/index.js";
import {
  startTwoReactors,
  type ClientPeer,
  type PeerObservation,
  type TwoReactors,
} from "../harness/two-reactors/index.js";

export type FixtureSizes = {
  autosaves: number;
  comments: number;
  registry: number;
};
export const FULL_SIZES: FixtureSizes = {
  autosaves: 500,
  comments: 1000,
  registry: 10_000,
};

type SpikeGlobal = {
  counter: number;
  items: unknown[];
  text: string;
  textRevision: string;
};

export type PeerSummary = {
  revision: number;
  operations: number;
  /** Operations whose index order differs from their timestamp order. */
  outOfTimestampOrder: number;
  skipped: { index: number; type: string; skip: number }[];
  errors: { index: number; type: string; error: string; input: unknown }[];
  deadLetters: PeerObservation["deadLetters"];
  syncStatus: PeerObservation["syncStatus"];
  state: {
    text: string;
    textRevision: string;
    counter: number;
    items: number;
  } | null;
};

export type FixtureResult = {
  name: string;
  documentId: string;
  peers: Record<string, PeerSummary>;
  /** Every peer holds the same text, counter and item count. */
  converged: boolean;
  anyError: boolean;
  anyDeadLetter: boolean;
  anyPeerInErrorStatus: boolean;
  /** Settle steps that never reached a quiet state, with the stuck fingerprint. */
  stuck: string[];
  elapsedMs: number;
};

function summarize(observation: PeerObservation): PeerSummary {
  const global = (observation.state as { global?: SpikeGlobal } | undefined)
    ?.global;
  const operations = observation.operations;
  let outOfTimestampOrder = 0;
  for (let n = 1; n < operations.length; n++) {
    const previous = operations[n - 1];
    const current = operations[n];
    if (
      previous &&
      current &&
      Date.parse(current.timestampUtcMs) < Date.parse(previous.timestampUtcMs)
    ) {
      outOfTimestampOrder++;
    }
  }
  return {
    revision: observation.revision,
    operations: operations.length,
    outOfTimestampOrder,
    skipped: operations
      .filter((operation) => operation.skip > 0)
      .map(({ index, type, skip }) => ({ index, type, skip })),
    errors: operations
      .filter((operation) => operation.error)
      .map(({ index, type, error, input }) => ({
        index,
        type,
        error: error ?? "",
        input,
      })),
    deadLetters: observation.deadLetters,
    syncStatus: observation.syncStatus,
    state: global
      ? {
          text: global.text,
          textRevision: global.textRevision,
          counter: global.counter,
          items: global.items.length,
        }
      : null,
  };
}

export type Q17Run = {
  pair: TwoReactors;
  alice: ClientPeer;
  bob: ClientPeer;
  driveId: string;
  stop(): Promise<void>;
};

export async function startQ17(seed = 17): Promise<Q17Run> {
  const renown = await RenownDouble.start();
  const aliceId = await renown.identity(`alice-${seed}`, "user");
  const bobId = await renown.identity(`bob-${seed}`, "user");
  const pair = await startTwoReactors({
    renown,
    user: aliceId,
    documentModels: [Spike],
    switchboard: {
      signInAs: `q17-bot-${seed}`,
      package: { documentModels: `${REPO_ROOT}/spikes/q18/model/index.ts` },
    },
  });
  const bob = await pair.addPeer("bob", bobId);
  const drive = await pair.switchboard.client.write.drives.create({
    global: { name: "q17" },
    slug: "q17",
  });
  await drive.readable;
  for (const peer of pair.peers) {
    await peer.attachDrive(drive.documentId);
  }
  await pair.settle([drive.documentId]);
  return {
    pair,
    alice: pair.peer,
    bob,
    driveId: drive.documentId,
    async stop() {
      await pair.stop();
      await renown.stop();
    },
  };
}

async function execute(
  peer: Pick<ClientPeer, "client">,
  documentId: string,
  actions: Action[],
) {
  const handle = await peer.client.write.execute(documentId, "main", actions);
  await handle.written;
}

async function newSpikeDocument(
  run: Q17Run,
  owner: ClientPeer,
  seed: number,
  index: number,
  name: string,
) {
  const document = seedHeader(
    await owner.client.read.newDocument(Spike.documentModel.global.id, {
      name,
    }),
    seed,
    index,
  );
  const created = await owner.client.write.drives.addFile(
    run.driveId,
    document,
  );
  await created.readable;
  return created.documentId;
}

/** Settles, or records where it got stuck: a document that never settles is a result. */
async function settleOrRecord(
  run: Q17Run,
  stuck: string[],
  step: string,
  documentIds: string[],
  timeoutMs = 60_000,
) {
  try {
    await run.pair.settle(documentIds, { timeoutMs });
  } catch (error) {
    stuck.push(
      `${step}: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function finish(
  run: Q17Run,
  name: string,
  documentId: string,
  started: number,
  stuck: string[],
): Promise<FixtureResult> {
  await settleOrRecord(run, stuck, "final settle", [run.driveId, documentId]);
  const observed = await run.pair.observe(documentId);
  const peers = Object.fromEntries(
    Object.entries(observed).map(([peer, observation]) => [
      peer,
      summarize(observation),
    ]),
  );
  const states = Object.values(peers).map((peer) => JSON.stringify(peer.state));
  return {
    name,
    documentId,
    peers,
    converged: states.every((state) => state === states[0]),
    anyError: Object.values(peers).some((peer) => peer.errors.length > 0),
    anyDeadLetter: Object.values(peers).some(
      (peer) => peer.deadLetters.length > 0,
    ),
    anyPeerInErrorStatus: Object.values(peers).some(
      (peer) => peer.syncStatus === SyncStatus.Error,
    ),
    stuck,
    elapsedMs: Date.now() - started,
  };
}

/**
 * Fixture 1. Both peers edit the text offline from the same revision. Bob
 * edits later but syncs first; Alice's earlier edit arrives second.
 */
export async function twoOfflineEdits(
  run: Q17Run,
  seed: number,
): Promise<FixtureResult> {
  const started = Date.now();
  const stuck: string[] = [];
  const inputs = q17Inputs(seed).offlineEdits;
  const documentId = await newSpikeDocument(
    run,
    run.alice,
    seed,
    1,
    "two offline edits",
  );
  await execute(run.alice, documentId, [
    Spike.actions.setText({
      text: inputs.base,
      baseRevision: "r0",
      revision: "base",
    }),
  ]);
  await settleOrRecord(run, stuck, "settle", [run.driveId, documentId]);
  run.alice.link.online = false;
  run.bob.link.online = false;
  await execute(run.alice, documentId, [
    Spike.actions.setText({
      text: inputs.first,
      baseRevision: "base",
      revision: "alice",
    }),
  ]);
  await execute(run.bob, documentId, [
    Spike.actions.setText({
      text: inputs.second,
      baseRevision: "base",
      revision: "bob",
    }),
  ]);
  run.bob.link.online = true;
  await settleOrRecord(run, stuck, "settle", [documentId]);
  run.alice.link.online = true;
  return finish(run, "two offline edits", documentId, started, stuck);
}

/**
 * Fixture 2. Alice autosaves the text `count` times offline; halfway through,
 * Bob (online) changes the counter.
 */
export async function autosaveSession(
  run: Q17Run,
  seed: number,
  count: number,
): Promise<FixtureResult> {
  const started = Date.now();
  const stuck: string[] = [];
  const texts = q17Inputs(seed).autosaves(count);
  const documentId = await newSpikeDocument(
    run,
    run.alice,
    seed,
    2,
    "autosave session",
  );
  await execute(run.alice, documentId, [
    Spike.actions.setText({
      text: "start",
      baseRevision: "r0",
      revision: "s0",
    }),
  ]);
  await settleOrRecord(run, stuck, "settle", [run.driveId, documentId]);
  run.alice.link.online = false;
  for (let n = 0; n < count; n++) {
    await execute(run.alice, documentId, [
      Spike.actions.setText({
        text: texts[n] ?? "",
        baseRevision: `s${n}`,
        revision: `s${n + 1}`,
      }),
    ]);
    if (n === Math.floor(count / 2)) {
      await execute(run.bob, documentId, [Spike.actions.increment({ by: 1 })]);
      await settleOrRecord(run, stuck, "settle", [documentId]);
    }
  }
  run.alice.link.online = true;
  return finish(run, `${count}-autosave session`, documentId, started, stuck);
}

/**
 * Fixture 3. Alice edits the text offline; then Bob (online) imports `count`
 * comments, so Alice's earlier edit has to go in before all of them.
 */
export async function commentImport(
  run: Q17Run,
  seed: number,
  count: number,
): Promise<FixtureResult> {
  const started = Date.now();
  const stuck: string[] = [];
  const comments = q17Inputs(seed).comments(count);
  const documentId = await newSpikeDocument(
    run,
    run.alice,
    seed,
    3,
    "comment import",
  );
  await execute(run.alice, documentId, [
    Spike.actions.setText({
      text: "before import",
      baseRevision: "r0",
      revision: "c0",
    }),
  ]);
  await settleOrRecord(run, stuck, "settle", [run.driveId, documentId]);
  run.alice.link.online = false;
  await execute(run.alice, documentId, [
    Spike.actions.setText({
      text: "alice offline",
      baseRevision: "c0",
      revision: "c1",
    }),
  ]);
  for (let start = 0; start < comments.length; start += 100) {
    await execute(
      run.bob,
      documentId,
      comments
        .slice(start, start + 100)
        .map((comment) => Spike.actions.addItem(comment)),
    );
  }
  await settleOrRecord(run, stuck, "settle", [documentId], 600_000);
  run.alice.link.online = true;
  return finish(run, `${count}-comment import`, documentId, started, stuck);
}

/**
 * Fixture 4. The Switchboard holds a document with `count` registry
 * operations; Alice edits it offline while Bob adds one more entry.
 */
export async function registryDocument(
  run: Q17Run,
  seed: number,
  count: number,
): Promise<FixtureResult> {
  const started = Date.now();
  const stuck: string[] = [];
  const { switchboard } = run.pair;
  const document = seedHeader(
    await switchboard.client.read.newDocument(Spike.documentModel.global.id, {
      name: "registry",
    }),
    seed,
    4,
  );
  const created = await switchboard.client.write.drives.addFile(
    run.driveId,
    document,
  );
  await created.readable;
  const documentId = created.documentId;
  for (const batch of registryBatches(seed, count)) {
    await execute(switchboard, documentId, batch);
  }
  await settleOrRecord(
    run,
    stuck,
    "settle",
    [run.driveId, documentId],
    900_000,
  );
  run.alice.link.online = false;
  await execute(run.alice, documentId, [
    Spike.actions.setText({
      text: "alice offline",
      baseRevision: "r0",
      revision: "g1",
    }),
  ]);
  await execute(run.bob, documentId, [
    Spike.actions.addItem({ id: "after-offline", label: "late entry" }),
  ]);
  await settleOrRecord(run, stuck, "settle", [documentId], 600_000);
  run.alice.link.online = true;
  return finish(
    run,
    `offline edit of a ${count}-operation document`,
    documentId,
    started,
    stuck,
  );
}
