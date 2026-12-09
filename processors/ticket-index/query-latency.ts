// The index query latency signal of 15 "Monitoring" (Resources row): the
// index subgraph times each `listTickets`, `ticketGroups` and
// `searchTickets`, and once a minute this writes each query's p95 for every
// finished minute into `index_query_latency`. deploy/monitoring/check.sh
// alerts when a query's p95 stays above its 06 budget for 10 minutes. The
// table is a measurement, not index data, so it has a namespace of its own
// beside `TicketIndex`.
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import type { ColumnType, Kysely } from "kysely";
import { systemClock, type Clock } from "../shared/index.js";

export const LATENCY_NAMESPACE = "IndexQueryLatency";

export type LatencyDB = {
  index_query_latency: {
    minute: ColumnType<Date, Date | string, Date | string>;
    query: string;
    count: number;
    p95_ms: number;
  };
};

/** The index queries 06 "Performance budgets" gives a p95 budget. */
export type IndexQueryName =
  | "listTickets"
  | "ticketGroups"
  | "searchTickets"
  | "searchTicketsDegraded";

/** A day of minutes, like `index_changes`. */
export const LATENCY_RETENTION_MS = 24 * 60 * 60 * 1000;

const MINUTE_MS = 60_000;

export async function upLatency(db: IRelationalDb<LatencyDB>): Promise<void> {
  await db.schema
    .createTable("index_query_latency")
    .addColumn("minute", "timestamptz", (col) => col.notNull())
    .addColumn("query", "text", (col) => col.notNull())
    .addColumn("count", "integer", (col) => col.notNull())
    .addColumn("p95_ms", "double precision", (col) => col.notNull())
    .addPrimaryKeyConstraint("index_query_latency_pk", ["minute", "query"])
    .ifNotExists()
    .execute();
}

/** The nearest-rank 95th percentile. */
export function p95(samples: readonly number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1];
}

export class QueryLatency {
  /** Samples in ms, by minute start and query. */
  private readonly minutes = new Map<number, Map<IndexQueryName, number[]>>();
  private readonly clock: Clock;

  constructor(clock: Clock = systemClock) {
    this.clock = clock;
  }

  /** Runs `query` and keeps how long it took, whether it answered or threw. */
  async time<T>(name: IndexQueryName, query: () => Promise<T>): Promise<T> {
    const start = performance.now();
    try {
      return await query();
    } finally {
      this.record(name, performance.now() - start);
    }
  }

  record(name: IndexQueryName, ms: number): void {
    const minute = Math.floor(this.clock.nowMs() / MINUTE_MS) * MINUTE_MS;
    let queries = this.minutes.get(minute);
    if (!queries)
      this.minutes.set(minute, (queries = new Map<IndexQueryName, number[]>()));
    let samples = queries.get(name);
    if (!samples) queries.set(name, (samples = []));
    samples.push(ms);
  }

  /** Writes every finished minute and prunes rows past the retention. */
  async flush(db: Kysely<LatencyDB>): Promise<void> {
    const current = Math.floor(this.clock.nowMs() / MINUTE_MS) * MINUTE_MS;
    const rows = [...this.minutes]
      .filter(([minute]) => minute < current)
      .flatMap(([minute, queries]) =>
        [...queries].map(([query, samples]) => ({
          minute: new Date(minute),
          query,
          count: samples.length,
          p95_ms: p95(samples),
        })),
      );
    if (rows.length) {
      await db
        .insertInto("index_query_latency")
        .values(rows)
        .onConflict((oc) => oc.columns(["minute", "query"]).doNothing())
        .execute();
      for (const minute of this.minutes.keys())
        if (minute < current) this.minutes.delete(minute);
    }
    await db
      .deleteFrom("index_query_latency")
      .where("minute", "<", new Date(current - LATENCY_RETENTION_MS))
      .execute();
  }
}
