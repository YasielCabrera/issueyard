/**
 * The datasets of seed.ts as a `ticket-index` read model in PGlite. Building
 * the 10,000-ticket one through the processor takes minutes (about 30 SQL
 * statements per operation), so the first build is kept as a PGlite snapshot
 * under `tests/.data/perf/`, named by a hash of every file that shapes the
 * rows. A change to the index, its migrations or seed.ts builds a new one.
 */
import { PGlite } from "@electric-sql/pglite";
import {
  createRelationalDb,
  type IRelationalDb,
} from "@powerhousedao/shared/processors";
import { Kysely } from "kysely";
import { PGliteDialect } from "kysely-pglite-dialect";
import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, relative } from "node:path";
import { probeFullText } from "../../../processors/ticket-index/full-text.js";
import {
  TicketIndex,
  type DB,
} from "../../../processors/ticket-index/index.js";
import { ALICE } from "../../harness/operations/fixtures.js";
import { build, SHAPES, type DatasetName } from "./seed.js";

export type { DatasetName } from "./seed.js";

const ROOT = join(import.meta.dirname, "../../..");
export const SNAPSHOT_DIR = join(ROOT, "tests/.data/perf");

export type Dataset = {
  name: DatasetName;
  store: IRelationalDb<DB>;
  pglite: PGlite;
  workspaceId: string;
  viewer: string;
  tickets: number;
  destroy(): Promise<void>;
};

function filesUnder(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".ts"))
    .filter((entry) => !entry.name.endsWith(".test.ts"))
    .map((entry) => relative(ROOT, join(entry.parentPath, entry.name)))
    .sort();
}

/** A hash of every file that decides the rows, and of the PGlite version. */
function snapshotKey(): string {
  const hash = createHash("sha256");
  const files = [
    ...filesUnder("processors/ticket-index"),
    ...filesUnder("processors/shared"),
    ...filesUnder("tests/harness/operations"),
    ...filesUnder("document-models/shared"),
    ...["plan", "project", "ticket", "workspace"].map(
      (model) => `document-models/${model}/policy.ts`,
    ),
    "scripts/seed/rng.ts",
    "tests/perf/server/seed.ts",
    "node_modules/@electric-sql/pglite/package.json",
  ];
  for (const file of files) {
    hash.update(file);
    hash.update(readFileSync(join(ROOT, file)));
  }
  return hash.digest("hex").slice(0, 16);
}

async function open(loadDataDir?: Blob) {
  const pglite = new PGlite(loadDataDir ? { loadDataDir } : undefined);
  const kysely = new Kysely<unknown>({
    dialect: new PGliteDialect(pglite),
    // PERF_SQL=1 prints each statement's time, for profiling a budget.
    log: process.env.PERF_SQL
      ? (event) => {
          if (event.level === "query")
            console.log(
              `${event.queryDurationMillis.toFixed(1)} ms  ${event.query.sql.replace(/\s+/g, " ").slice(0, 160)}`,
            );
        }
      : undefined,
  });
  const db = createRelationalDb(kysely);
  const store = await db.createNamespace<DB>(TicketIndex.getNamespace(""));
  return { pglite, db, store };
}

/** The rows of `name`, from its snapshot when one matches, else built and kept. */
export async function openDataset(name: DatasetName): Promise<Dataset> {
  const file = join(SNAPSHOT_DIR, `${name}-${snapshotKey()}.tar.gz`);
  let opened: Awaited<ReturnType<typeof open>>;
  if (existsSync(file)) {
    opened = await open(new Blob([readFileSync(file)]));
    // The index probes full text when it migrates; a snapshot skips that.
    await probeFullText(opened.store);
  } else {
    opened = await open();
    await build(name, opened.store);
    await opened.pglite.query("checkpoint");
    const dump = await opened.pglite.dumpDataDir("gzip");
    mkdirSync(SNAPSHOT_DIR, { recursive: true });
    for (const stale of readdirSync(SNAPSHOT_DIR))
      if (stale.startsWith(`${name}-`))
        rmSync(join(SNAPSHOT_DIR, stale), { force: true });
    const partial = `${file}.${process.pid}.partial`;
    writeFileSync(partial, Buffer.from(await dump.arrayBuffer()));
    renameSync(partial, file);
  }
  return {
    name,
    store: opened.store,
    pglite: opened.pglite,
    workspaceId: "w1",
    viewer: ALICE,
    tickets: SHAPES[name].tickets,
    destroy: () => opened.db.destroy(),
  };
}
