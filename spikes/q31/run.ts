// Spike Q31: does one relational processor with a shared namespace, a lock
// row and a claim by operation id do each piece of work once on a Switchboard
// with several drives, also when the lock holder's drive goes away, and can
// a processor read which drive holds a document?
// Run: pnpm spike:q31   (see README.md)
import type { IReactorClient } from "@powerhousedao/reactor";
import type { Operation } from "document-model";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { RenownDouble } from "../../tests/harness/renown/index.js";
import {
  REPO_ROOT,
  startTestSwitchboard,
  type TestSwitchboard,
} from "../../tests/harness/switchboard/index.js";
import { powerhouseVersion, shorten } from "../q02/enforced.js";
import { Spike, spikeDocumentType } from "../q18/model/index.js";
import {
  instanceLogs,
  namespaceHandle,
  type InstanceLog,
  type Mode,
} from "./processor.js";

const PROCESSOR = join(REPO_ROOT, "spikes/q31/processor.ts");
const MODEL = join(REPO_ROOT, "spikes/q18/model/index.ts");

type WorkRow = {
  operation_id: string;
  holder: string;
  document_id: string;
  action_type: string;
  drive_by_indexer: string | null;
  drive_by_read_client: string | null;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function createDrives(client: IReactorClient) {
  const drives: { id: string; type: string }[] = [];
  for (const name of ["one", "two"]) {
    const handle = await client.write.drives.create({ global: { name } });
    await handle.readable;
    drives.push({ id: handle.documentId, type: "powerhouse/document-drive" });
  }
  // The third drive is a reactor-drive, the type Q29 creates at runtime.
  const doc = await client.read.newDocument("powerhouse/reactor-drive", {
    initialState: { global: { name: "three", icon: null } },
  } as never);
  const handle = await client.write.create(doc);
  await handle.readable;
  drives.push({ id: handle.documentId, type: "powerhouse/reactor-drive" });
  return drives;
}

/** One spike document per drive, then one INCREMENT on each. */
async function createDocuments(client: IReactorClient, driveIds: string[]) {
  const created: { documentId: string; driveId: string }[] = [];
  for (const driveId of driveIds) {
    const added = await client.write.drives.addFile(
      driveId,
      await client.read.newDocument(spikeDocumentType, { name: "q31" }),
    );
    await added.readable;
    const run = await client.write.execute(added.documentId, "main", [
      Spike.actions.increment({ by: 1 }),
    ]);
    await run.readable;
    created.push({ documentId: added.documentId, driveId });
  }
  return created;
}

async function workRows(): Promise<WorkRow[]> {
  return (await queryNamespace("work")) as WorkRow[];
}

/** The namespace's tables, read through the handle the factory opened. */
async function queryNamespace(table: string) {
  const db = namespaceHandle();
  if (!db) {
    return [];
  }
  return db
    .selectFrom(table as never)
    .selectAll()
    .execute() as Promise<Record<string, unknown>[]>;
}

async function lockHolder(): Promise<string | undefined> {
  const row = (await queryNamespace("processor_locks")).at(0);
  return typeof row?.holder === "string" ? row.holder : undefined;
}

/** Waits until the claim count stops changing for three seconds. */
async function settleClaims(timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  let last = -1;
  let stableSince = Date.now();
  while (Date.now() < deadline) {
    const count = (await queryNamespace("claims")).length;
    const calls = Object.values(instanceLogs()).reduce(
      (sum, log) => sum + log.calls,
      0,
    );
    const marker = count * 100_000 + calls;
    if (marker !== last) {
      last = marker;
      stableSince = Date.now();
    } else if (Date.now() - stableSince > 3000) {
      return true;
    }
    await sleep(250);
  }
  return false;
}

async function operationsOf(client: IReactorClient, documentId: string) {
  const all: Operation[] = [];
  for (const scope of ["document", "global"]) {
    const page = await client.read
      .getOperations(documentId, { scopes: [scope] }, undefined, {
        cursor: "",
        limit: 500,
      })
      .catch(() => ({ results: [] as Operation[] }));
    all.push(...page.results);
  }
  return all;
}

/** Rows per stored operation of these documents, and the drive lookups. */
async function tally(
  switchboard: TestSwitchboard,
  documents: { documentId: string; driveId: string }[],
) {
  const rows = await workRows();
  const perOperation: Record<string, number> = {};
  for (const row of rows) {
    perOperation[row.operation_id] = (perOperation[row.operation_id] ?? 0) + 1;
  }
  const operations: {
    documentId: string;
    type: string;
    rows: number;
    driveOk: { indexer: boolean | null; readClient: boolean | null };
  }[] = [];
  for (const { documentId, driveId } of documents) {
    for (const op of await operationsOf(switchboard.client, documentId)) {
      const row = rows.find((r) => r.operation_id === op.id);
      operations.push({
        documentId,
        type: op.action.type,
        rows: perOperation[op.id] ?? 0,
        driveOk: {
          indexer: row ? row.drive_by_indexer === driveId : null,
          readClient: row ? row.drive_by_read_client === driveId : null,
        },
      });
    }
  }
  const byType: Record<
    string,
    { operations: number; rows: number[]; driveByIndexer: string[] }
  > = {};
  for (const op of operations) {
    byType[op.type] ??= { operations: 0, rows: [], driveByIndexer: [] };
    byType[op.type].operations += 1;
    byType[op.type].rows.push(op.rows);
    byType[op.type].driveByIndexer.push(String(op.driveOk.indexer));
  }
  return {
    storedOperations: operations.length,
    withOneRow: operations.filter((op) => op.rows === 1).length,
    withNoRow: operations.filter((op) => op.rows === 0).length,
    withSeveralRows: operations.filter((op) => op.rows > 1).length,
    byType,
    driveLookup: {
      indexerCorrect: operations.filter((op) => op.driveOk.indexer === true)
        .length,
      readClientCorrect: operations.filter(
        (op) => op.driveOk.readClient === true,
      ).length,
      rowsChecked: operations.filter((op) => op.driveOk.indexer !== null)
        .length,
    },
  };
}

function snapshotLogs(names: Record<string, string>) {
  const out: Record<string, InstanceLog & { drive: string }> = {};
  for (const [driveId, log] of Object.entries(instanceLogs())) {
    out[names[driveId] ?? driveId] = {
      ...structuredClone(log),
      drive: driveId,
    };
  }
  return out;
}

function resetLogs() {
  const logs = instanceLogs();
  for (const key of Object.keys(logs)) {
    delete logs[key];
  }
}

async function runMode(renown: RenownDouble, mode: Mode) {
  process.env.Q31_MODE = mode;
  resetLogs();
  const switchboard = await startTestSwitchboard({
    renown,
    signInAs: "q31-bot",
    package: { documentModels: MODEL, processors: PROCESSOR },
  });
  const result: Record<string, unknown> = { mode };
  try {
    const client = switchboard.client;
    const drives = await createDrives(client);
    const allDrives = (
      await client.read.find({ type: "powerhouse/document-drive" })
    ).results
      .map((d) => d.header.id)
      .concat(
        drives
          .filter((d) => d.type !== "powerhouse/document-drive")
          .map((d) => d.id),
      );
    const names: Record<string, string> = {};
    drives.forEach((d, i) => (names[d.id] = `drive${i + 1} (${d.type})`));
    for (const id of allDrives) {
      names[id] ??= `default drive ${id}`;
    }
    result.drives = names;

    // Phase 1: one document per drive, all instances alive.
    const phase1 = await createDocuments(
      client,
      drives.map((d) => d.id),
    );
    result.phase1Settled = await settleClaims();
    const lock1 = await lockHolder();
    result.phase1 = {
      lock: lock1 ? { holder: names[lock1] } : null,
      instances: snapshotLogs(names),
      tally: await tally(switchboard, phase1),
    };

    // Phase 2: delete the holder's drive, then write at once (inside the
    // lock's 2-second TTL) and again after it.
    const holder = lock1 ?? drives[0].id;
    const remaining = drives.filter((d) => d.id !== holder).map((d) => d.id);
    const deleted = await client.write.deleteDocument(holder);
    await deleted.readable;
    const inWindow = await createDocuments(client, remaining);
    await sleep(3000);
    const afterTtl = await createDocuments(client, remaining);
    result.phase2Settled = await settleClaims();
    const lock2 = await lockHolder();
    result.phase2 = {
      deletedDrive: names[holder] ?? holder,
      remainingDrives: remaining.map((id) => names[id]),
      lock: lock2 ? { holder: names[lock2] ?? lock2 } : null,
      instances: snapshotLogs(names),
      tallyInsideTtl: await tally(switchboard, inWindow),
      tallyAfterTtl: await tally(switchboard, afterTtl),
    };
  } catch (error) {
    result.error =
      error instanceof Error ? (error.stack ?? error.message) : String(error);
  } finally {
    await switchboard.stop().catch(() => undefined);
  }
  return result;
}

const report: Record<string, unknown> = {
  question: "Q31",
  powerhouse: powerhouseVersion(),
  ranAt: new Date().toISOString(),
  settings: "PGlite; auth.enabled false; four flags on; signed in as q31-bot",
};
const renown = await RenownDouble.start();
try {
  report.lockAndClaim = await runMode(renown, "lock+claim");
  report.claimOnly = await runMode(renown, "claim");
} catch (error) {
  report.fatal =
    error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  const text = shorten(report);
  writeFileSync(join(REPO_ROOT, "spikes/q31/last-run.json"), `${text}\n`);
  console.log(text);
  await renown.stop().catch(() => undefined);
}
process.exit(0);
