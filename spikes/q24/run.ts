// Spike Q24: how large can one workspace drive get?
// Run: pnpm spike:q24   (Q24_PLAN to choose drive types and sizes; see README.md)
import { PGlite } from "@electric-sql/pglite";
import type { IReactorClient } from "@powerhousedao/reactor";
import { spawn } from "node:child_process";
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  seedDocumentsInDrive,
  seedHeader,
} from "../../scripts/seed/datasets.js";
import { RenownDouble } from "../../tests/harness/renown/index.js";
import {
  REPO_ROOT,
  TEST_DATA_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../../tests/harness/switchboard/index.js";
import {
  startClientPeer,
  type ClientPeer,
} from "../../tests/harness/two-reactors/index.js";
import { Spike } from "../q18/model/index.js";
import { machineFacts } from "./machine.js";
import { q24Log } from "./processor.js";

type DriveType = "reactor-drive" | "document-drive";
type RunSpec = { drive: DriveType; size: number };

const SEED = 24;
const PROBES = 3;
/** Creation is timed each time the drive reaches one of these sizes. */
const CHECKPOINTS = [500, 1000, 2000, 3000, 5000, 7500];
/** Probe documents take seed indices far from the seeded ones. */
const PROBE_INDEX = 1_000_000;

type Checkpoint = {
  documents: number;
  /** Creating the documents before this checkpoint, 8 at a time. */
  seedPerDocumentMs: number;
  storedMs: Timing;
  numberedMs: Timing;
};
/** Three cold syncs, or one above 2,500 documents, where each can take minutes. */
const coldSyncsFor = (size: number) => (size > 2500 ? 1 : 3);
/** A cold sync is stopped here and records how many documents arrived. */
const COLD_SYNC_CAP_MS = 600_000;
const BUDGET = { numberedMs: 1000, coldSyncMs: 60_000 };

type Timing = { ms: number[]; min: number; median: number; max: number };

function timing(ms: number[]): Timing {
  const sorted = [...ms].sort((a, b) => a - b);
  return {
    ms,
    min: sorted[0] ?? 0,
    median: sorted[Math.floor(sorted.length / 2)] ?? 0,
    max: sorted.at(-1) ?? 0,
  };
}

function du(path: string): number {
  let total = 0;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    total += entry.isDirectory() ? du(full) : statSync(full).size;
  }
  return total;
}

async function createDrive(
  switchboard: TestSwitchboard,
  drive: DriveType,
): Promise<string> {
  if (drive === "document-drive") {
    const handle = await switchboard.client.write.drives.create({
      global: { name: "q24" },
    });
    await handle.readable;
    return handle.documentId;
  }
  // Q29: only newDocument + create makes a powerhouse/reactor-drive.
  const document = await switchboard.client.read.newDocument(
    "powerhouse/reactor-drive",
    { name: "q24" },
  );
  const handle = await switchboard.client.write.create(document);
  await handle.readable;
  return handle.documentId;
}

/** How the drive document holds its files: its type, operations and state size. */
async function driveStorage(client: IReactorClient, driveId: string) {
  const drive = await client.read.get(driveId);
  const global = (drive.state as { global?: Record<string, unknown> }).global;
  const nodes = global?.nodes;
  let childEdges = 0;
  let cursor = "";
  for (;;) {
    const page = await client.read.getOutgoingRelationshipEdges(
      driveId,
      undefined,
      undefined,
      { cursor, limit: 500 },
    );
    childEdges += page.results.length;
    if (!page.nextCursor || page.results.length === 0) {
      break;
    }
    cursor = page.nextCursor;
  }
  const state = drive.state as Record<string, unknown>;
  return {
    documentType: drive.header.documentType,
    /** Operations per scope: a file node can land in `document` as well as `global`. */
    revisions: drive.header.revision,
    stateBytesByScope: Object.fromEntries(
      Object.entries(state).map(([scope, value]) => [
        scope,
        JSON.stringify(value ?? null).length,
      ]),
    ),
    globalOperations: drive.header.revision.global ?? 0,
    globalStateKeys: Object.keys(global ?? {}),
    nodesInState: Array.isArray(nodes) ? nodes.length : null,
    globalStateBytes: JSON.stringify(global ?? {}).length,
    childEdges,
  };
}

async function waitFor<T>(
  probe: () => Promise<T | undefined>,
  timeoutMs: number,
  everyMs = 20,
): Promise<T | undefined> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const value = await probe();
    if (value !== undefined) {
      return value;
    }
    await new Promise((resolve) => setTimeout(resolve, everyMs));
  }
  return undefined;
}

async function counterOf(client: IReactorClient, id: string) {
  const document = await client.read.get(id).catch(() => null);
  return (
    (document?.state as { global?: { counter?: number } } | undefined)?.global
      ?.counter ?? null
  );
}

/** Waits until the processor has delivered nothing new for two seconds. */
async function processorQuiet() {
  let last = -1;
  let since = Date.now();
  while (Date.now() - since < 2000) {
    const seen = q24Log().seen;
    if (seen !== last) {
      last = seen;
      since = Date.now();
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
}

/** Counts which of `ids` the peer holds, 100 at a time. */
async function held(client: IReactorClient, ids: string[]) {
  let count = 0;
  for (let n = 0; n < ids.length; n += 100) {
    const page = await client.read
      .find({ ids: ids.slice(n, n + 100) }, undefined, {
        limit: 100,
        cursor: "",
      })
      .catch(() => ({ results: [] }));
    count += page.results.length;
  }
  return count;
}

async function coldSync(
  switchboard: TestSwitchboard,
  renown: RenownDouble,
  driveId: string,
  ids: string[],
  lastId: string,
  n: number,
) {
  // Built as Connect builds its reactor, including group-commit PGlite storage.
  const peer: ClientPeer = await startClientPeer({
    name: `fresh-${n}`,
    identity: await renown.identity(`q24-reader-${n}`, "user"),
    renown,
    switchboard,
    // Connect registers powerhouse/reactor-drive through its bundled packages.
    documentModels: [
      Spike,
      await switchboard.client.read.getDocumentModelModule(
        "powerhouse/reactor-drive",
      ),
    ],
    configureReactor: (builder) => {
      builder.withGroupCommitPGlite({
        pg: new PGlite(),
        onUnrecoverable: (cause) => {
          console.error("peer store:", cause.message);
        },
      });
    },
  });
  const started = Date.now();
  try {
    await peer.attachDrive(driveId);
    const pull = () => {
      for (const remote of peer.syncManager.list()) {
        peer.syncManager.triggerPull(remote.meta.name);
      }
    };
    // The newest document is the last to arrive; then check that all did.
    const lastArrived = await waitFor(
      async () => {
        pull();
        return (await counterOf(peer.client, lastId)) === 1 ? true : undefined;
      },
      COLD_SYNC_CAP_MS,
      250,
    );
    let count = await held(peer.client, ids);
    while (
      lastArrived &&
      count < ids.length &&
      Date.now() - started < COLD_SYNC_CAP_MS
    ) {
      pull();
      await new Promise((resolve) => setTimeout(resolve, 1000));
      count = await held(peer.client, ids);
    }
    const ms = count === ids.length ? Date.now() - started : null;
    const deadLetters = (
      await Promise.all(
        peer.syncManager
          .list()
          .map((remote) =>
            peer.syncManager.listDeadLetters(remote.meta.name, undefined, 100),
          ),
      )
    ).reduce((sum, page) => sum + page.results.length, 0);
    return {
      ms,
      /** When stopped at the cap: how long it ran. */
      ranMs: Date.now() - started,
      documents: count,
      expected: ids.length,
      driveStatus: peer.syncManager.getSyncStatus(driveId) ?? null,
      deadLetters,
      listNodes: await peer.client.read.drives
        .listNodes(driveId, undefined, { limit: 1, cursor: "" })
        .then(() => "ok")
        .catch((error: unknown) =>
          error instanceof Error ? error.message : String(error),
        ),
    };
  } finally {
    await peer.stop();
  }
}

async function runOne(spec: RunSpec, progressFile: string) {
  const began = Date.now();
  let peakRss = 0;
  const sampler = setInterval(() => {
    peakRss = Math.max(peakRss, process.memoryUsage.rss());
  }, 500);
  const partial: Record<string, unknown> = {};
  const progress = (step: string, add: Record<string, unknown> = {}) => {
    Object.assign(partial, add);
    writeFileSync(
      progressFile,
      JSON.stringify({ ...partial, step, at: Date.now() - began }),
    );
  };
  const renown = await RenownDouble.start();
  const dataDir = join(
    TEST_DATA_ROOT,
    `q24-${spec.drive}-${spec.size}-${process.pid}`,
  );
  mkdirSync(dataDir, { recursive: true });
  const switchboard = await startTestSwitchboard({
    renown,
    signInAs: `q24-bot-${SEED}`,
    dataDir,
    package: {
      documentModels: `${REPO_ROOT}/spikes/q18/model/index.ts`,
      processors: `${REPO_ROOT}/spikes/q24/processor.ts`,
    },
  });
  try {
    const driveId = await createDrive(switchboard, spec.drive);
    const checkpoints: Checkpoint[] = [];
    const ids: string[] = [];
    const probeIds: string[] = [];
    const seedStart = Date.now();
    let seededTo = 0;
    for (const at of CHECKPOINTS.filter((n) => n < spec.size).concat(
      spec.size,
    )) {
      const segmentStart = Date.now();
      const seeded = await seedDocumentsInDrive(switchboard.client, {
        driveId,
        seed: SEED,
        start: seededTo,
        count: at - seededTo,
        onProgress: (created) => {
          if (created % 200 === 0) {
            progress(`seeded ${created}`);
          }
        },
      });
      ids.push(...seeded.ids);
      const segmentMs = Date.now() - segmentStart;
      const segmentSize = at - seededTo;
      seededTo = at;
      await processorQuiet();
      // The next three documents, one at a time: the N+1st, N+2nd and N+3rd.
      const stored: number[] = [];
      const numbered: number[] = [];
      for (let p = 0; p < PROBES; p++) {
        const document = seedHeader(
          await switchboard.client.read.newDocument(
            Spike.documentModel.global.id,
            { name: `probe ${at}-${p}` },
          ),
          SEED,
          PROBE_INDEX + at * 10 + p,
        );
        q24Log().probes.add(document.header.id);
        const start = Date.now();
        const handle = await switchboard.client.write.drives.addFile(
          driveId,
          document,
        );
        await handle.readable;
        stored.push(Date.now() - start);
        const done = await waitFor(
          async () =>
            (await counterOf(switchboard.client, handle.documentId)) === 1
              ? Date.now()
              : undefined,
          30_000,
        );
        numbered.push(
          done === undefined ? Number.POSITIVE_INFINITY : done - start,
        );
        probeIds.push(handle.documentId);
        await processorQuiet();
      }
      checkpoints.push({
        documents: at,
        seedPerDocumentMs: Math.round((segmentMs / segmentSize) * 10) / 10,
        storedMs: timing(stored),
        numberedMs: timing(numbered),
      });
      progress(`checkpoint ${at}`, { checkpoints });
    }
    const seedMs = Date.now() - seedStart;
    const last = checkpoints.at(-1);
    if (!last) {
      throw new Error("no checkpoint");
    }
    const storage = await driveStorage(switchboard.client, driveId);
    const allIds = [...ids, ...probeIds];

    const syncs = [];
    for (let n = 0; n < coldSyncsFor(spec.size); n++) {
      progress(`cold sync ${n + 1}`, { coldSyncs: syncs });
      syncs.push(
        await coldSync(
          switchboard,
          renown,
          driveId,
          allIds,
          probeIds.at(-1) ?? "",
          n,
        ),
      );
    }
    const syncMs = syncs.map((s) => s.ms ?? Number.POSITIVE_INFINITY);
    const numberedTiming = last.numberedMs;
    const syncTiming = timing(syncMs);
    return {
      ...spec,
      seedMs,
      checkpoints,
      storedMs: last.storedMs,
      numberedMs: numberedTiming,
      coldSyncMs: syncTiming,
      coldSyncs: syncs,
      storage,
      storeBytes: du(dataDir),
      peakRssMb: Math.round(
        Math.max(peakRss, process.memoryUsage.rss()) / 2 ** 20,
      ),
      budgets: {
        numberedWithin1s: numberedTiming.max <= BUDGET.numberedMs,
        coldSyncWithin60s: syncTiming.max <= BUDGET.coldSyncMs,
      },
      elapsedMs: Date.now() - began,
    };
  } finally {
    clearInterval(sampler);
    await switchboard.stop();
    rmSync(dataDir, { recursive: true, force: true });
    await renown.stop();
  }
}

// ---- driver: each drive type and size in a fresh process, 30-minute cap ----

const RUN_CAP_MS = 30 * 60_000;

function runChild(spec: RunSpec, out: string, progressFile: string) {
  return new Promise<Record<string, unknown>>((resolve) => {
    const child = spawn(
      process.execPath,
      [
        "--import",
        "./tests/harness/register-native-ts.mjs",
        "spikes/q24/run.ts",
      ],
      {
        cwd: REPO_ROOT,
        env: {
          ...process.env,
          Q24_ONE: JSON.stringify(spec),
          Q24_OUT: out,
          Q24_PROGRESS: progressFile,
        },
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
    let stderr = "";
    child.stderr.on("data", (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    const timer = setTimeout(() => child.kill("SIGKILL"), RUN_CAP_MS);
    child.on("exit", (code, signal) => {
      clearTimeout(timer);
      const reached = (() => {
        try {
          return JSON.parse(readFileSync(progressFile, "utf8")) as unknown;
        } catch {
          return null;
        }
      })();
      if (signal === "SIGKILL") {
        resolve({ ...spec, stopped: "at the 30-minute cap", reached });
      } else if (code === 0) {
        resolve(
          JSON.parse(readFileSync(out, "utf8")) as Record<string, unknown>,
        );
      } else {
        resolve({
          ...spec,
          crashed: `exit ${code}: ${stderr.slice(-600)}`,
          reached,
        });
      }
    });
  });
}

if (process.env.Q24_ONE) {
  process.on("unhandledRejection", (reason) => {
    console.error(
      "unhandled rejection:",
      reason instanceof Error ? reason.stack : reason,
    );
  });
  const spec = JSON.parse(process.env.Q24_ONE) as RunSpec;
  const result = await runOne(spec, process.env.Q24_PROGRESS ?? "");
  writeFileSync(process.env.Q24_OUT ?? "", JSON.stringify(result));
  process.exit(0);
} else {
  const plan: RunSpec[] = (
    process.env.Q24_PLAN ??
    "reactor-drive:10000,document-drive:10000,reactor-drive:1000,document-drive:1000,reactor-drive:500,document-drive:500"
  )
    .split(",")
    .map((entry) => {
      const [drive, size] = entry.trim().split(":");
      if (drive !== "reactor-drive" && drive !== "document-drive") {
        throw new Error(`bad Q24_PLAN entry: ${entry}`);
      }
      return { drive, size: Number(size) };
    });
  const work = join(TEST_DATA_ROOT, `q24-runs-${process.pid}`);
  mkdirSync(work, { recursive: true });
  const outFile = join(
    REPO_ROOT,
    "spikes/q24",
    process.env.Q24_FILE ?? "last-run.json",
  );
  const before = machineFacts();
  const records: Record<string, unknown>[] = [];
  const write = () => {
    writeFileSync(
      outFile,
      `${JSON.stringify(
        {
          question: "Q24",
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
          budgets: BUDGET,
          machine: before,
          plan: process.env.Q24_PLAN ?? "default",
          records,
        },
        null,
        2,
      )}\n`,
    );
  };
  for (const [n, spec] of plan.entries()) {
    console.log(
      `[${n + 1}/${plan.length}] ${spec.drive} with ${spec.size} documents`,
    );
    const record = await runChild(
      spec,
      join(work, `run-${n}.json`),
      join(work, `progress-${n}.json`),
    );
    records.push(record);
    write();
    console.log(`  ${summary(record)}`);
  }
  rmSync(work, { recursive: true, force: true });
  console.log(`wrote ${outFile}`);
}

function summary(record: Record<string, unknown>) {
  if (!("numberedMs" in record)) {
    return JSON.stringify(record).slice(0, 400);
  }
  const r = record as unknown as {
    seedMs: number;
    storedMs: Timing;
    numberedMs: Timing;
    coldSyncMs: Timing;
    storage: {
      documentType: string;
      revisions: Record<string, number>;
      nodesInState: number | null;
      stateBytesByScope: Record<string, number>;
    };
    storeBytes: number;
    peakRssMb: number;
    budgets: Record<string, boolean>;
  };
  const span = (t: Timing) => `${t.min}–${t.max} ms (median ${t.median})`;
  return [
    `seed ${(r.seedMs / 1000).toFixed(0)} s`,
    `stored ${span(r.storedMs)}`,
    `numbered ${span(r.numberedMs)}`,
    `cold sync ${span(r.coldSyncMs)}`,
    `drive ${r.storage.documentType}: operations ${JSON.stringify(r.storage.revisions)}, nodes in state ${r.storage.nodesInState}, state bytes ${JSON.stringify(r.storage.stateBytesByScope)}`,
    `store ${Math.round(r.storeBytes / 2 ** 20)} MB`,
    `rss ${r.peakRssMb} MB`,
    `budgets ${JSON.stringify(r.budgets)}`,
  ].join("; ");
}
