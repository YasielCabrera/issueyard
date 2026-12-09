/**
 * Planner statistics for the index tables. Postgres keeps them current with
 * autovacuum; PGlite has no autovacuum, so a desktop's or a browser's index
 * would never have any, and the planner would guess: it probed `statuses`
 * once per ticket and read tickets by id through the project index, which
 * cost the 10,000-ticket board 30 ms of its 100 ms budget (Q16). The index
 * analyzes its tables as it grows, on the rule autovacuum uses: after
 * changes to about a tenth of the tickets, and never sooner than 500
 * operations after the last run.
 */
import { namespaceSchemaOf } from "@powerhousedao/shared/processors";
import { sql, type Kysely } from "kysely";
import { TABLES } from "./migrations.js";

const MIN_OPERATIONS = 500;

type Counter = { pending: number; threshold: number; running: boolean };

/** One counter per store: the per-drive instances share one namespace. */
const counters = new WeakMap<object, Counter>();

export async function analyzeAfter(
  db: Kysely<any>,
  operations: number,
): Promise<void> {
  let counter = counters.get(db);
  if (!counter) {
    counter = { pending: 0, threshold: MIN_OPERATIONS, running: false };
    counters.set(db, counter);
  }
  counter.pending += operations;
  if (counter.running || counter.pending < counter.threshold) return;
  counter.running = true;
  counter.pending = 0;
  try {
    // A raw statement isn't rewritten into the namespace's schema.
    const schema = namespaceSchemaOf(db);
    const tables = TABLES.map((table) =>
      schema ? sql.id(schema, table) : sql.id(table),
    );
    await sql`analyze ${sql.join(tables)}`.execute(db);
    const row = await db
      .selectFrom("tickets")
      .select((eb) => eb.fn.countAll<number>().as("n"))
      .executeTakeFirst();
    counter.threshold = Math.max(
      MIN_OPERATIONS,
      Math.ceil(Number(row?.n ?? 0) / 10),
    );
  } catch {
    // Statistics only steer the planner; the index stays correct without
    // them, and the next batch past the threshold tries again.
  } finally {
    counter.running = false;
  }
}
