// Spike Q19, in-process part: can a processor factory run an interval that
// writes with module.dispatch behind a lock row, and serve one fixed-path
// route, on a Switchboard with two drives, also after one drive is removed?
// The image part is image.ts.
// Run: pnpm spike:q19   (see README.md)
import type { Operation, PHDocument } from "document-model";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { TestClock } from "../../tests/harness/clock/index.js";
import { RenownDouble } from "../../tests/harness/renown/index.js";
import {
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../../tests/harness/switchboard/index.js";
import { powerhouseVersion, shorten } from "../q02/enforced.js";
import { waitFor } from "../q03/lib.js";
import { spikeDocumentType } from "../q18/model/index.js";
import { INTERVAL_MS, q19State } from "./processor.js";

const PROCESSOR = join(REPO_ROOT, "spikes/q19/processor.ts");
const MODEL = join(REPO_ROOT, "spikes/q18/model/index.ts");
const ROUTE = "/api/ticket-landia-test-package/q19/status";

async function route(sb: TestSwitchboard, body: Record<string, unknown> = {}) {
  const res = await fetch(`${sb.url}${ROUTE}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as unknown };
}

async function increments(sb: TestSwitchboard, documentId: string) {
  const page = await sb.client.read.getOperations(
    documentId,
    { scopes: ["global"] },
    undefined,
    { cursor: "", limit: 500 },
  );
  return page.results
    .filter((op: Operation) => op.action.type === "INCREMENT")
    .map((op: Operation) => ({
      index: op.index,
      signerKey: op.action.context?.signer?.app.key ?? null,
      error: op.error ?? null,
    }));
}

/** Moves the clock one interval and waits for that tick to finish. */
async function oneInterval(clock: TestClock) {
  const state = q19State();
  const before = state.ticks;
  const pendingBefore = clock.pendingCount();
  clock.advance(INTERVAL_MS);
  const rows = await waitFor(async () => {
    const db = state.db;
    if (!db || clock.pendingCount() !== 1) return undefined;
    const all = await db.selectFrom("ticks").selectAll().execute();
    return all.length > before ? all : undefined;
  }, 15_000);
  const last = rows?.at(-1);
  return {
    pendingTimersBefore: pendingBefore,
    pendingTimersAfter: clock.pendingCount(),
    tick: last ? { seq: last.seq, outcome: last.outcome } : "no tick",
    jobId: last?.job_id ?? null,
  };
}

async function settleJob(sb: TestSwitchboard, jobId: string | null) {
  if (!jobId) return null;
  const job = await waitFor(async () => {
    const status = await sb.client.read
      .getJobStatus(jobId)
      .catch(() => undefined);
    return status && ["READ_READY", "FAILED"].includes(String(status.status))
      ? status
      : undefined;
  }, 15_000);
  return job ? String(job.status) : "no final status";
}

const report: Record<string, unknown> = {
  question: "Q19",
  part: "in-process",
  powerhouse: powerhouseVersion(),
  ranAt: new Date().toISOString(),
  settings:
    "PGlite; auth.enabled false; four flags on; signed in as q19-bot; the processor's timer runs on a TestClock",
};
const renown = await RenownDouble.start();
const clock = new TestClock("2026-12-02T09:00:00.000Z");
q19State().clock = clock;
let sb: TestSwitchboard | undefined;
try {
  sb = await startTestSwitchboard({
    renown,
    signInAs: "q19-bot",
    package: { documentModels: MODEL, processors: PROCESSOR },
  });
  const steps: Record<string, unknown> = {};
  report.steps = steps;
  const state = q19State();
  report.bot = sb.identity.appKey;

  const drives: string[] = [];
  for (const name of ["one", "two"]) {
    const handle = await sb.client.write.drives.create({ global: { name } });
    await handle.readable;
    drives.push(handle.documentId);
  }
  const added = await sb.client.write.drives.addFile(
    drives[1],
    await sb.client.read.newDocument(spikeDocumentType, { name: "q19" }),
  );
  await added.readable;
  const target = added.documentId;
  await waitFor(
    () =>
      Promise.resolve(
        drives.every((d) => state.perDriveCalls.includes(d)) ? true : undefined,
      ),
    15_000,
  );
  steps.afterTwoDrives = {
    outerCalls: state.outerCalls,
    perDriveCalls: state.perDriveCalls.length,
    timersStarted: state.timersStarted,
    routesRegistered: state.routesRegistered,
    pendingTimers: clock.pendingCount(),
    route: (await route(sb, { target })).status,
  };

  const job1 = await oneInterval(clock);
  const job2 = await oneInterval(clock);
  steps.twoIntervals = [
    { ...job1, job: await settleJob(sb, job1.jobId) },
    { ...job2, job: await settleJob(sb, job2.jobId) },
  ];
  steps.storedAfterTwoIntervals = await increments(sb, target);

  // A second process holds a fresh lock: the next tick must skip, and the
  // one after the lock's TTL must take it over.
  const db = state.db;
  if (!db) throw new Error("the factory opened no namespace");
  await db
    .updateTable("processor_locks")
    .set({ holder: "process-b", heartbeat: clock.nowMs() })
    .execute();
  const held = await oneInterval(clock);
  const takenOver = await oneInterval(clock);
  steps.lockHeldElsewhere = [
    held,
    { ...takenOver, job: await settleJob(sb, takenOver.jobId) },
  ];

  // Remove drive one: its instance goes, the route and the timer stay.
  const deleted = await sb.client.write.deleteDocument(drives[0]);
  await deleted.readable;
  await waitFor(
    () =>
      Promise.resolve(state.disconnects.includes(drives[0]) ? true : undefined),
    15_000,
  );
  const afterDelete = await oneInterval(clock);
  steps.afterDriveRemoved = {
    disconnects: state.disconnects.map((d) =>
      d === drives[0] ? "drive one" : d,
    ),
    route: await route(sb),
    tick: { ...afterDelete, job: await settleJob(sb, afterDelete.jobId) },
    outerCalls: state.outerCalls,
    timersStarted: state.timersStarted,
    routesRegistered: state.routesRegistered,
  };
  steps.storedAtEnd = await increments(sb, target);
  const doc = await sb.client.read.get<PHDocument>(target);
  steps.counter = (
    doc.state as unknown as { global: { counter: number } }
  ).global.counter;
  report.errors = state.errors;
} catch (error) {
  report.fatal =
    error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  await sb?.stop().catch(() => undefined);
  const text = shorten(report);
  writeFileSync(join(REPO_ROOT, "spikes/q19/last-run.json"), `${text}\n`);
  console.log(text);
  await renown.stop().catch(() => undefined);
}
process.exit(0);
