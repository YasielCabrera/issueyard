// Spike Q16: full-text search with `tsvector` on the PGlite and Postgres
// read models, and the search budgets of 06 on 10,000 tickets.
// Run: pnpm spike:q16   (see README.md)
import { createRelationalDb } from "@powerhousedao/shared/processors";
import { Kysely, PostgresDialect } from "kysely";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { cpus, loadavg, totalmem } from "node:os";
import { join } from "node:path";
import pg from "pg";
import { probeFullText } from "../../processors/ticket-index/full-text.js";
import { TABLES } from "../../processors/ticket-index/migrations.js";
import { TicketIndex, type DB } from "../../processors/ticket-index/index.js";
import { openDataset, type Dataset } from "../../tests/perf/server/dataset.js";
import {
  resolver,
  sample,
  stats,
  ticketQuery,
  type Stats,
} from "../../tests/perf/server/measure.js";

const IMAGE = "postgres:17-alpine";
const PORT = 37316;
const SAMPLES = 20;

/** The queries of tests/perf/server/search.test.ts, with their scope. */
const QUERIES: [string, string | undefined][] = [
  ["deploy", undefined],
  ["palette", undefined],
  ["bil", undefined],
  ["login cache", undefined],
  ['"server timeout"', undefined],
  ["sync -board", undefined],
  ["SC-120", undefined],
  ["webhook", "p2"],
];

type StoreReport = {
  store: string;
  version: string;
  toTsvector: boolean;
  searchColumnFilled: number;
  ginIndexUsed: boolean;
  fullText: Record<string, Stats & { hits: number }>;
  degraded: Record<string, Stats & { hits: number }>;
  fullTextAll: Stats;
  degradedAll: Stats;
  roundTrip: Stats;
  rankPlan: string[];
  ticketGroupsWorkspaceBoard: Stats;
  listTicketsAllTickets: Stats;
};

const round = (s: Stats) =>
  Object.fromEntries(
    Object.entries(s).map(([k, v]) => [k, Math.round(v * 10) / 10]),
  ) as Stats;

async function measureStore(
  label: string,
  dataset: Dataset,
  raw: (sql: string) => Promise<Record<string, unknown>[]>,
): Promise<StoreReport> {
  const version = String((await raw("select version() as v"))[0].v);
  const toTsvector = await probeFullText(dataset.store);
  const filled = Number(
    (
      await raw(
        `select count(*) as n from ${schemaOf(dataset)}.tickets where search is not null`,
      )
    )[0].n,
  );
  const plan = await raw(
    `explain select id from ${schemaOf(dataset)}.tickets where search @@ to_tsquery('simple', 'palette:*')`,
  );
  const ginIndexUsed = plan.some((row) =>
    String(Object.values(row)[0]).includes("tickets_search_idx"),
  );
  // The ranking statement of `searchTickets` for "deploy", which matches
  // most tickets, and a round trip that does no work.
  const tq = "to_tsquery('simple', 'deploy:*')";
  const rankPlan = (
    await raw(
      `explain (analyze, costs off) select id, ts_rank_cd('{0.1, 0.2, 0.4, 1.0}', search, ${tq}) as rank from ${schemaOf(dataset)}.tickets where drive_id = 'drive-w1' and search @@ ${tq} and archived_at is null order by case when upper(key) = 'DEPLOY' then 0 else 1 end, rank desc, updated_at desc limit 20`,
    )
  ).map((row) => String(Object.values(row)[0]));
  const trip: number[] = [];
  for (let i = 0; i < 50; i += 1) {
    const started = performance.now();
    await raw("select 1");
    trip.push(performance.now() - started);
  }
  const api = resolver(dataset);
  const all = { "full-text": [] as number[], degraded: [] as number[] };
  const per = {
    "full-text": {} as StoreReport["fullText"],
    degraded: {} as StoreReport["degraded"],
  };
  for (const mode of ["full-text", "degraded"] as const)
    for (const [text, projectId] of QUERIES) {
      const hits = (await api.searchTickets(text, mode, projectId)).length;
      const ms = await sample(() => api.searchTickets(text, mode, projectId), {
        warmup: 2,
        samples: SAMPLES,
      });
      all[mode].push(...ms);
      const label = `${text}${projectId ? ` (in ${projectId})` : ""}`;
      per[mode][label] = { ...round(stats(ms)), hits };
      console.log(
        `  ${mode} ${label}: p50 ${per[mode][label].p50} / p95 ${per[mode][label].p95} ms, ${hits} hits`,
      );
    }
  const board = await sample(() =>
    api.ticketGroups(ticketQuery(dataset, { group: "STATUS" }), 50),
  );
  const list = await sample(() =>
    api.listTickets(
      ticketQuery(dataset, {
        ordering: { field: "UPDATED", direction: "DESC" },
      }),
      { first: 50 },
    ),
  );
  const report = {
    store: label,
    version,
    toTsvector,
    searchColumnFilled: filled,
    ginIndexUsed,
    fullText: per["full-text"],
    degraded: per.degraded,
    fullTextAll: round(stats(all["full-text"])),
    degradedAll: round(stats(all.degraded)),
    roundTrip: round(stats(trip)),
    rankPlan,
    ticketGroupsWorkspaceBoard: round(stats(board)),
    listTicketsAllTickets: round(stats(list)),
  };
  console.log(
    `${label}: full text p50 ${report.fullTextAll.p50} / p95 ${report.fullTextAll.p95} ms; degraded p50 ${report.degradedAll.p50} / p95 ${report.degradedAll.p95} ms; tsvector ${toTsvector}, GIN used ${ginIndexUsed}`,
  );
  return report;
}

/** The schema the processor's namespace lives in. */
function schemaOf(dataset: Dataset): string {
  return (dataset as Dataset & { schema: string }).schema;
}

async function pglitePart(): Promise<StoreReport & { dataset: Dataset }> {
  const dataset = await openDataset("large");
  const schema = (
    await dataset.pglite.query<{ s: string }>(
      "select table_schema as s from information_schema.tables where table_name = 'tickets'",
    )
  ).rows[0].s;
  Object.assign(dataset, { schema: `"${schema}"` });
  const report = await measureStore(
    "PGlite",
    dataset,
    async (sql) =>
      (await dataset.pglite.query<Record<string, unknown>>(sql)).rows,
  );
  return { ...report, dataset };
}

function docker(args: string[], input?: string): string {
  return execFileSync("docker", args, {
    input,
    encoding: "utf8",
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 1 << 30,
  });
}

async function postgresPart(
  from: Dataset,
): Promise<StoreReport | { store: string; notRun: string }> {
  const name = `q16-postgres-${process.pid}`;
  try {
    docker([
      "run",
      "-d",
      "--rm",
      "--name",
      name,
      "--pull",
      "never",
      "-p",
      `127.0.0.1:${PORT}:5432`,
      "-e",
      "POSTGRES_PASSWORD=q16",
      "-e",
      "POSTGRES_DB=q16",
      IMAGE,
    ]);
  } catch (error) {
    return { store: "Postgres", notRun: String(error).slice(0, 300) };
  }
  try {
    const deadline = Date.now() + 60_000;
    for (;;) {
      try {
        docker([
          "exec",
          name,
          "pg_isready",
          "-U",
          "postgres",
          "-h",
          "127.0.0.1",
        ]);
        break;
      } catch (error) {
        if (Date.now() > deadline) throw error;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    const pool = new pg.Pool({
      connectionString: `postgres://postgres:q16@127.0.0.1:${PORT}/q16`,
      max: 4,
    });
    const db = createRelationalDb(
      new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) }),
    );
    const store = await db.createNamespace<DB>(TicketIndex.getNamespace(""));
    // The index's own migration makes the tables, the `search` column and
    // its GIN index; then every row of the PGlite index is copied as is.
    await new TicketIndex(
      TicketIndex.getNamespace(""),
      {},
      store,
      "drive-w1",
    ).initAndUpgrade();
    const schema = (from as Dataset & { schema: string }).schema;
    for (const table of TABLES) {
      const { rows } = await from.pglite.query<{ rows: string }>(
        `select coalesce(json_agg(t), '[]')::text as rows from ${schema}."${table}" t`,
      );
      await pool.query(
        `insert into ${schema}."${table}" select * from json_populate_recordset(null::${schema}."${table}", $1::json)`,
        [rows[0].rows],
      );
    }
    // A long-running Postgres has statistics from autovacuum; a fresh load doesn't.
    await pool.query("analyze");
    const dataset: Dataset = {
      ...from,
      store,
      destroy: () => db.destroy(),
    };
    Object.assign(dataset, {
      schema: (from as Dataset & { schema: string }).schema,
    });
    const report = await measureStore(
      "Postgres",
      dataset,
      async (sql) => (await pool.query(sql)).rows as Record<string, unknown>[],
    );
    await db.destroy();
    return report;
  } catch (error) {
    return { store: "Postgres", notRun: String(error).slice(0, 500) };
  } finally {
    try {
      docker(["stop", name]);
    } catch {
      // already gone
    }
  }
}

const machine = {
  cpu: cpus()[0]?.model,
  cpus: cpus().length,
  memoryGb: Math.round(totalmem() / 2 ** 30),
  loadAtStart: loadavg().map((n) => Math.round(n * 10) / 10),
  node: process.version,
};
const pglite = await pglitePart();
const postgres = await postgresPart(pglite.dataset);
await pglite.dataset.destroy();
const { dataset: _dataset, ...pgliteReport } = pglite;
const report = {
  question: "Q16",
  at: new Date().toISOString(),
  powerhouse: "6.3.0-dev.17",
  machine: {
    ...machine,
    loadAtEnd: loadavg().map((n) => Math.round(n * 10) / 10),
  },
  tickets: 10_000,
  samplesPerQuery: SAMPLES,
  budgets: { fullTextP95Ms: 50, degradedP95Ms: 300 },
  stores: [pgliteReport, postgres],
};
writeFileSync(
  join(import.meta.dirname, "last-run.json"),
  `${JSON.stringify(report, null, 2)}\n`,
);
console.log(
  JSON.stringify(
    report.stores.map((s) =>
      "notRun" in s
        ? s
        : { store: s.store, fullText: s.fullTextAll, degraded: s.degradedAll },
    ),
    null,
    1,
  ),
);
