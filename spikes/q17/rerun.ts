// Q17 fixture 4, run again on a quiet machine: where a long document stops
// syncing into a new peer, what decides it, and which levers move it.
// Run: pnpm spike:q17-rerun   (Q17R_PLAN to choose the runs; see README.md)
import { PGlite } from "@electric-sql/pglite";
import {
  JobExecutorEventTypes,
  SyncStatus,
  type JobCompletedEvent,
  type JobStartedEvent,
  type ReactorBuilder,
} from "@powerhousedao/reactor";
import type { Action } from "document-model";
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { registryBatches, seedHeader } from "../../scripts/seed/datasets.js";
import { RenownDouble } from "../../tests/harness/renown/index.js";
import {
  REPO_ROOT,
  TEST_DATA_ROOT,
} from "../../tests/harness/switchboard/index.js";
import {
  startTwoReactors,
  type ClientPeer,
  type TwoReactors,
} from "../../tests/harness/two-reactors/index.js";
import { machineFacts } from "../q24/machine.js";
import { Spike } from "../q18/model/index.js";

/**
 * What each run changes. `client` is applied to every client peer's reactor
 * builder; `ops` chooses the operations the Switchboard writes.
 */
const VARIANTS = {
  /** The first run's setup: the harness peer, 30 s job timeout. */
  baseline: { ops: "registry" },
  /** The peer stores through `withGroupCommitPGlite`, as Connect's reactor does. */
  "connect-storage": { ops: "registry" },
  /** Only the job timeout raised to what Connect's storage gives it (270 s). */
  "timeout-270s": { ops: "registry" },
  /** The peer writes a keyframe every 1,000 revisions instead of every 10. */
  "keyframe-1000": { ops: "registry" },
  /** The same count of operations, but `INCREMENT`: the state stays small. */
  "small-state": { ops: "increment" },
} as const satisfies Record<string, { ops: "registry" | "increment" }>;
type Variant = keyof typeof VARIANTS;

function configureClient(variant: Variant) {
  switch (variant) {
    case "connect-storage": {
      return (builder: ReactorBuilder) => {
        builder.withGroupCommitPGlite({
          pg: new PGlite(),
          onUnrecoverable: (cause) => {
            console.error("peer store poisoned:", cause.message);
          },
        });
      };
    }
    case "timeout-270s": {
      return (builder: ReactorBuilder) => {
        builder.withExecutorConfig({ jobTimeoutMs: 270_000 });
      };
    }
    case "keyframe-1000": {
      return (builder: ReactorBuilder) => {
        builder.withKeyframes({ default: { interval: 1000 } });
      };
    }
    default: {
      return undefined;
    }
  }
}

type RunSpec = { variant: Variant; size: number; rep: number };

type LoadJobs = {
  count: number;
  failed: number;
  p50Ms: number;
  p95Ms: number;
  maxMs: number;
};

type PeerOutcome = {
  /** The global revision: re-applied operations count again. */
  revision: number;
  /** Text, counter and item count, which every peer must agree on. */
  state: string;
  syncStatus: string | undefined;
  deadLetters: number;
  deadLetterErrors: string[];
};

type RunResult = RunSpec & {
  /** Switchboard writes the document: N operations in jobs of 250. */
  seedMs: number;
  /** From the document's creation until both peers hold every operation, or null. */
  liveSyncMs: number | null;
  /** Fixture 4's end state, as the first run recorded it. */
  fixture: { converged: boolean; peers: Record<string, PeerOutcome> };
  /** Load jobs on alice and bob for the document, from JOB_STARTED to the end. */
  loadJobs: LoadJobs;
  /** After the load ends: requeueDeadLetter on every dead letter, then settle. */
  requeue: {
    requeued: number;
    converged: boolean;
    peers: Record<string, PeerOutcome>;
  } | null;
  /** A third peer attaches the drive after everything is written. */
  coldJoin: {
    ms: number | null;
    outcome: PeerOutcome;
    loadJobs: LoadJobs;
  };
  stuck: string[];
  peakRssMb: number;
  peakHeapMb: number;
  elapsedMs: number;
};

const SEED = 17;

function percentile(sorted: number[], p: number) {
  if (sorted.length === 0) {
    return 0;
  }
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
}

/** Times every load job of one document on one peer. */
function timeLoadJobs(peer: ClientPeer, documentId: () => string | undefined) {
  const started = new Map<string, number>();
  const durations: number[] = [];
  let failed = 0;
  const finish = (jobId: string, ok: boolean) => {
    const start = started.get(jobId);
    if (start === undefined) {
      return;
    }
    started.delete(jobId);
    durations.push(Date.now() - start);
    if (!ok) {
      failed++;
    }
  };
  peer.eventBus.subscribe<JobStartedEvent>(
    JobExecutorEventTypes.JOB_STARTED,
    (_, event) => {
      if (event.job.kind !== "load" || event.job.documentId !== documentId()) {
        return;
      }
      started.set(event.job.id, Date.now());
    },
  );
  peer.eventBus.subscribe<JobCompletedEvent>(
    JobExecutorEventTypes.JOB_COMPLETED,
    (_, event) => {
      finish(event.job.id, event.result.success !== false);
    },
  );
  peer.eventBus.subscribe<{ job: { id: string } }>(
    JobExecutorEventTypes.JOB_FAILED,
    (_, event) => {
      finish(event.job.id, false);
    },
  );
  return { durations, failed: () => failed };
}

function summarizeJobs(
  timers: { durations: number[]; failed: () => number }[],
): LoadJobs {
  const all = timers.flatMap((t) => t.durations).sort((a, b) => a - b);
  return {
    count: all.length,
    failed: timers.reduce((n, t) => n + t.failed(), 0),
    p50Ms: percentile(all, 0.5),
    p95Ms: percentile(all, 0.95),
    maxMs: all.at(-1) ?? 0,
  };
}

async function outcomeOf(
  peer: Pick<ClientPeer, "client" | "syncManager">,
  documentId: string,
): Promise<PeerOutcome> {
  const document = await peer.client.read.get(documentId).catch(() => null);
  const errors: string[] = [];
  for (const remote of peer.syncManager.list()) {
    const page = await peer.syncManager.listDeadLetters(
      remote.meta.name,
      undefined,
      100,
    );
    for (const letter of page.results) {
      if (letter.documentId === documentId) {
        errors.push(letter.errorMessage);
      }
    }
  }
  return {
    revision: document?.header.revision.global ?? 0,
    state: stateKey(document),
    syncStatus: peer.syncManager.getSyncStatus(documentId),
    deadLetters: errors.length,
    deadLetterErrors: [...new Set(errors)],
  };
}

async function settleOrRecord(
  pair: TwoReactors,
  stuck: string[],
  step: string,
  ids: string[],
  timeoutMs: number,
) {
  try {
    await pair.settle(ids, { timeoutMs, stallMs: 60_000 });
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    stuck.push(`${step}: ${message.slice(0, 160)}`);
    return false;
  }
}

type SpikeGlobal = { text: string; counter: number; items: unknown[] };

function stateKey(document: { state: unknown } | null | undefined) {
  const global = (document?.state as { global?: SpikeGlobal } | undefined)
    ?.global;
  return global
    ? `${global.text}|${global.counter}|${global.items.length}`
    : "none";
}

/**
 * Pulls on `peers` until every one's state passes `done`; returns the time it
 * took, or null on timeout or when a peer has sat in ERROR for two minutes.
 */
async function waitForState(
  peers: ClientPeer[],
  documentId: string,
  done: (global: SpikeGlobal) => boolean,
  timeoutMs: number,
) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    for (const peer of peers) {
      for (const remote of peer.syncManager.list()) {
        peer.syncManager.triggerPull(remote.meta.name);
      }
    }
    const states = await Promise.all(
      peers.map((peer) =>
        peer.client.read
          .get(documentId)
          .then(
            (d) => (d.state as { global?: SpikeGlobal }).global ?? undefined,
          )
          .catch(() => undefined),
      ),
    );
    if (states.every((state) => state !== undefined && done(state))) {
      return Date.now() - start;
    }
    if (
      peers.some(
        (peer) =>
          peer.syncManager.getSyncStatus(documentId) === SyncStatus.Error,
      ) &&
      Date.now() - start > 120_000
    ) {
      return null;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return null;
}

function operationsFor(spec: RunSpec): Action[][] {
  if (VARIANTS[spec.variant].ops === "registry") {
    return [...registryBatches(SEED, spec.size)];
  }
  const batches: Action[][] = [];
  for (let start = 0; start < spec.size; start += 250) {
    const n = Math.min(250, spec.size - start);
    batches.push(
      Array.from({ length: n }, () => Spike.actions.increment({ by: 1 })),
    );
  }
  return batches;
}

async function runOne(spec: RunSpec): Promise<RunResult> {
  const began = Date.now();
  const stuck: string[] = [];
  let peakRss = 0;
  let peakHeap = 0;
  const sampler = setInterval(() => {
    peakRss = Math.max(peakRss, process.memoryUsage.rss());
    peakHeap = Math.max(peakHeap, process.memoryUsage().heapUsed);
  }, 500);
  const partial: Record<string, unknown> = {};
  const progress = (step: string, add: Record<string, unknown> = {}) => {
    Object.assign(partial, add);
    if (!process.env.Q17R_PROGRESS) {
      return;
    }
    writeFileSync(
      process.env.Q17R_PROGRESS,
      JSON.stringify({
        ...partial,
        step,
        atMs: Date.now() - began,
        heapMb: Math.round(process.memoryUsage().heapUsed / 2 ** 20),
        rssMb: Math.round(process.memoryUsage.rss() / 2 ** 20),
      }),
    );
  };
  const renown = await RenownDouble.start();
  const pair = await startTwoReactors({
    renown,
    user: await renown.identity(`alice-${SEED}`, "user"),
    documentModels: [Spike],
    switchboard: {
      signInAs: `q17-bot-${SEED}`,
      package: { documentModels: `${REPO_ROOT}/spikes/q18/model/index.ts` },
    },
    configureReactor: configureClient(spec.variant),
  });
  const alice = pair.peer;
  const bob = await pair.addPeer(
    "bob",
    await renown.identity(`bob-${SEED}`, "user"),
  );
  const { switchboard } = pair;
  try {
    const drive = await switchboard.client.write.drives.create({
      global: { name: "q17" },
    });
    await drive.readable;
    for (const peer of pair.peers) {
      await peer.attachDrive(drive.documentId);
    }
    await pair.settle([drive.documentId]);

    let documentId: string | undefined;
    const timers = [alice, bob].map((peer) =>
      timeLoadJobs(peer, () => documentId),
    );
    const document = seedHeader(
      await switchboard.client.read.newDocument(Spike.documentModel.global.id, {
        name: "registry",
      }),
      SEED,
      4,
    );
    const created = await switchboard.client.write.drives.addFile(
      drive.documentId,
      document,
    );
    await created.readable;
    documentId = created.documentId;
    const syncStart = Date.now();
    for (const [b, batch] of operationsFor(spec).entries()) {
      if (b % 8 === 0) {
        progress(`seeding batch ${b}`);
      }
      const handle = await switchboard.client.write.execute(
        documentId,
        "main",
        batch,
      );
      await handle.written;
    }
    const seedMs = Date.now() - syncStart;
    progress("seeded; waiting for alice and bob");
    const written = (global: SpikeGlobal) =>
      VARIANTS[spec.variant].ops === "registry"
        ? global.items.length >= spec.size
        : global.counter >= spec.size;
    const synced = await waitForState(
      [alice, bob],
      documentId,
      written,
      600_000,
    );
    const liveSyncMs = synced === null ? null : Date.now() - syncStart;
    await settleOrRecord(pair, stuck, "settle", [documentId], 300_000);

    progress("offline step", {
      seedMs,
      liveSyncMs,
      loadJobsSoFar: summarizeJobs(timers),
    });
    // Fixture 4's offline step, unchanged.
    alice.link.online = false;
    for (const [peer, action] of [
      [
        alice,
        Spike.actions.setText({
          text: "alice offline",
          baseRevision: "r0",
          revision: "g1",
        }),
      ],
      [bob, Spike.actions.addItem({ id: "after-offline", label: "late" })],
    ] as const) {
      const handle = await peer.client.write.execute(documentId, "main", [
        action,
      ]);
      await handle.written;
    }
    await settleOrRecord(pair, stuck, "settle offline", [documentId], 300_000);
    alice.link.online = true;
    await settleOrRecord(pair, stuck, "final settle", [documentId], 300_000);
    const fixturePeers = {
      switchboard: await outcomeOf(
        {
          client: switchboard.client,
          syncManager: switchboardSync(pair),
        },
        documentId,
      ),
      alice: await outcomeOf(alice, documentId),
      bob: await outcomeOf(bob, documentId),
    };
    const converged = (peers: Record<string, PeerOutcome>) =>
      new Set(Object.values(peers).map((p) => p.state)).size === 1 &&
      Object.values(peers).every((p) => p.deadLetters === 0);
    const loadJobs = summarizeJobs(timers);

    progress("cold join", {
      fixture: { converged: converged(fixturePeers), peers: fixturePeers },
      loadJobs,
      stuck,
    });
    // A new device: a third peer attaches the drive after everything is written.
    const target = stateKey(await switchboard.client.read.get(documentId));
    const carol = await pair.addPeer(
      "carol",
      await renown.identity(`carol-${SEED}`, "user"),
    );
    const carolTimer = timeLoadJobs(carol, () => documentId);
    const joinStart = Date.now();
    await carol.attachDrive(drive.documentId);
    const joined = await waitForState(
      [carol],
      documentId,
      (global) => stateKey({ state: { global } }) === target,
      600_000,
    );
    const coldJoin = {
      ms: joined === null ? null : Date.now() - joinStart,
      outcome: await outcomeOf(carol, documentId),
      loadJobs: summarizeJobs([carolTimer]),
    };
    progress("cold join done", { coldJoin });
    let requeue: RunResult["requeue"] = null;
    if (Object.values(fixturePeers).some((p) => p.deadLetters > 0)) {
      let requeued = 0;
      for (const peer of [alice, bob]) {
        for (const remote of peer.syncManager.list()) {
          const page = await peer.syncManager.listDeadLetters(
            remote.meta.name,
            undefined,
            100,
          );
          for (const letter of page.results) {
            await peer.syncManager.requeueDeadLetter(
              remote.meta.name,
              letter.id,
            );
            requeued++;
          }
        }
      }
      progress(`requeued ${requeued}`);
      const beat = setInterval(() => {
        progress(`after requeue, ${summarizeJobs(timers).count} load jobs`);
      }, 5000);
      await waitForState([alice, bob], documentId, written, 300_000).finally(
        () => {
          clearInterval(beat);
        },
      );
      await settleOrRecord(
        pair,
        stuck,
        "settle after requeue",
        [documentId],
        300_000,
      );
      const peers = {
        switchboard: await outcomeOf(
          { client: switchboard.client, syncManager: switchboardSync(pair) },
          documentId,
        ),
        alice: await outcomeOf(alice, documentId),
        bob: await outcomeOf(bob, documentId),
      };
      requeue = { requeued, converged: converged(peers), peers };
    }

    return {
      ...spec,
      seedMs,
      liveSyncMs,
      fixture: { converged: converged(fixturePeers), peers: fixturePeers },
      loadJobs,
      requeue,
      coldJoin,
      stuck,
      peakRssMb: Math.round(
        Math.max(peakRss, process.memoryUsage.rss()) / 2 ** 20,
      ),
      peakHeapMb: Math.round(peakHeap / 2 ** 20),
      elapsedMs: Date.now() - began,
    };
  } finally {
    clearInterval(sampler);
    await pair.stop();
    await renown.stop();
  }
}

function switchboardSync(pair: TwoReactors) {
  const api = (
    pair.switchboard.handle as unknown as {
      api: { syncManager: ClientPeer["syncManager"] };
    }
  ).api;
  return api.syncManager;
}

// ---- driver: each run in a fresh process, one at a time, 30-minute cap ----

const RUN_CAP_MS = 30 * 60_000;
const OUT_DIR = join(TEST_DATA_ROOT, `q17-rerun-${process.pid}`);

function parsePlan(plan: string): RunSpec[] {
  return plan.split(",").flatMap((entry) => {
    const match = /^([a-z0-9-]+):(\d+)(?:x(\d+))?$/.exec(entry.trim());
    if (!match || !(match[1] in VARIANTS)) {
      throw new Error(`bad Q17R_PLAN entry: ${entry}`);
    }
    const reps = Number(match[3] ?? 1);
    return Array.from({ length: reps }, (_, rep) => ({
      variant: match[1] as Variant,
      size: Number(match[2]),
      rep: rep + 1,
    }));
  });
}

function runChild(spec: RunSpec, file: string) {
  return new Promise<
    | RunResult
    | { killed: string; reached: unknown }
    | {
        crashed: string;
        stderrHead: string;
        stderrTail: string;
        reached: unknown;
      }
  >((resolve) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        "./tests/harness/register-native-ts.mjs",
        "spikes/q17/rerun.ts",
      ],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          Q17R_ONE: JSON.stringify(spec),
          Q17R_OUT: file,
          Q17R_PROGRESS: `${file}.progress`,
        },
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
    let head = "";
    let tail = "";
    child.stderr.on("data", (chunk: Buffer) => {
      const text = chunk.toString();
      if (head.length < 1500) {
        head += text;
      }
      tail = (tail + text).slice(-2500);
    });
    const reached = () => {
      try {
        return JSON.parse(readFileSync(`${file}.progress`, "utf8")) as unknown;
      } catch {
        return null;
      }
    };
    const timer = setTimeout(() => child.kill("SIGKILL"), RUN_CAP_MS);
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      if (signal === "SIGKILL") {
        resolve({ killed: "stopped at the 30-minute cap", reached: reached() });
      } else if (code === 0) {
        resolve(JSON.parse(readFileSync(file, "utf8")) as RunResult);
      } else {
        resolve({
          crashed: `exit ${code}`,
          stderrHead: head.slice(0, 1500),
          stderrTail: tail
            .split("\n")
            .filter((line) => !/^\s*\d+: 0x/.test(line))
            .join("\n"),
          reached: reached(),
        });
      }
    });
  });
}

if (process.env.Q17R_ONE) {
  const spec = JSON.parse(process.env.Q17R_ONE) as RunSpec;
  const result = await runOne(spec);
  writeFileSync(process.env.Q17R_OUT ?? "", JSON.stringify(result));
  process.exit(0);
} else {
  const plan = parsePlan(
    process.env.Q17R_PLAN ??
      "baseline:1000x3,baseline:2500x3,baseline:5000x3,baseline:7500,baseline:10000x2,timeout-270s:5000,keyframe-1000:5000,connect-storage:5000,connect-storage:10000x2,small-state:10000",
  );
  const outFile = join(
    REPO_ROOT,
    "spikes/q17",
    process.env.Q17R_FILE ?? "last-run-rerun.json",
  );
  mkdirSync(OUT_DIR, { recursive: true });
  // Q17R_APPEND=1 adds to the records already in the file, so a matrix can
  // run in several sittings.
  const records: unknown[] =
    process.env.Q17R_APPEND === "1"
      ? (JSON.parse(readFileSync(outFile, "utf8")) as { records: unknown[] })
          .records
      : [];
  const write = () => {
    writeFileSync(
      outFile,
      `${JSON.stringify(
        {
          question: "Q17, fixture 4 re-run",
          powerhouse: (
            JSON.parse(
              readFileSync(
                join(
                  REPO_ROOT,
                  "node_modules/@powerhousedao/reactor/package.json",
                ),
                "utf8",
              ),
            ) as { version: string }
          ).version,
          records,
        },
        null,
        2,
      )}\n`,
    );
  };
  for (const [n, spec] of plan.entries()) {
    const file = join(OUT_DIR, `run-${n}.json`);
    const started = Date.now();
    const machine = machineFacts();
    console.log(
      `[${n + 1}/${plan.length}] ${spec.variant} ${spec.size} rep ${spec.rep}`,
    );
    const result = await runChild(spec, file);
    const record =
      "variant" in result
        ? result
        : { ...spec, elapsedMs: Date.now() - started, ...result };
    records.push({ ...record, machine });
    write();
    console.log(`  ${summaryLine(record)}`);
  }
  rmSync(OUT_DIR, { recursive: true, force: true });
  console.log(`wrote ${outFile}`);
}

function summaryLine(record: Partial<RunResult> & Record<string, unknown>) {
  if (!record.fixture) {
    return JSON.stringify(record).slice(0, 300);
  }
  const s = (ms: number | null | undefined) =>
    ms == null ? "never" : `${(ms / 1000).toFixed(1)} s`;
  const peers = record.fixture.peers;
  return [
    `seed ${s(record.seedMs)}`,
    `live sync ${s(record.liveSyncMs)}`,
    `fixture ${record.fixture.converged ? "merged" : "not merged"} (alice ${peers.alice.syncStatus}/${peers.alice.deadLetters} dl, bob ${peers.bob.syncStatus}/${peers.bob.deadLetters} dl)`,
    `load jobs ${record.loadJobs?.count} p50 ${record.loadJobs?.p50Ms} ms max ${record.loadJobs?.maxMs} ms failed ${record.loadJobs?.failed}`,
    record.requeue
      ? `requeue ${record.requeue.requeued}: ${record.requeue.converged ? "merged" : "not merged"}`
      : "no requeue",
    `cold join ${s(record.coldJoin?.ms)} (${record.coldJoin?.outcome.syncStatus}, ${record.coldJoin?.outcome.state}, max job ${record.coldJoin?.loadJobs.maxMs} ms)`,
    `rss ${record.peakRssMb} MB`,
  ].join("; ");
}
