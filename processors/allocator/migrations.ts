import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { sql } from "kysely";

export const ALLOCATOR_TABLES = [
  "project_counters",
  "ticket_numbers",
  "plan_numbers",
  "plan_counters",
  "key_reservations",
  "slug_reservations",
  "allocator_errors",
  "allocator_claims",
] as const;

const ID = "varchar(255)";

export async function up(db: IRelationalDb<any>): Promise<void> {
  await db.schema
    .createTable("project_counters")
    .addColumn("project_id", ID, (col) => col.primaryKey())
    .addColumn("next_number", "integer", (col) => col.notNull())
    .addColumn("floor", "integer", (col) => col.notNull())
    .addColumn("shown_floor", "integer", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("ticket_numbers")
    .addColumn("project_id", ID, (col) => col.notNull())
    .addColumn("number", "integer", (col) => col.notNull())
    .addColumn("ticket_id", ID, (col) => col.notNull())
    .addColumn("state", "text", (col) => col.notNull())
    .addColumn("assigned_at", "timestamptz", (col) => col.notNull())
    .addColumn("dispatched_at", "timestamptz")
    .addColumn("replaces", "integer")
    .addPrimaryKeyConstraint("ticket_numbers_pk", ["project_id", "number"])
    .ifNotExists()
    .execute();
  // At most one ACTIVE row per (ticket, project): the idempotency key of
  // "Taking a number".
  await db.schema
    .createIndex("ticket_numbers_active_idx")
    .on("ticket_numbers")
    .unique()
    .columns(["ticket_id", "project_id"])
    .where(sql.ref("state"), "=", sql.lit("ACTIVE"))
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("ticket_numbers_pending_idx")
    .on("ticket_numbers")
    .columns(["dispatched_at", "assigned_at"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("plan_numbers")
    .addColumn("ticket_id", ID, (col) => col.notNull())
    .addColumn("number", "integer", (col) => col.notNull())
    .addColumn("plan_id", ID, (col) => col.notNull().unique())
    .addColumn("dispatched_at", "timestamptz")
    .addPrimaryKeyConstraint("plan_numbers_pk", ["ticket_id", "number"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("plan_counters")
    .addColumn("ticket_id", ID, (col) => col.primaryKey())
    .addColumn("next_number", "integer", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("key_reservations")
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("key_ci", "text", (col) => col.notNull())
    .addColumn("project_id", ID, (col) => col.notNull())
    .addColumn("reserved_at", "timestamptz", (col) => col.notNull())
    .addPrimaryKeyConstraint("key_reservations_pk", ["workspace_id", "key_ci"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("slug_reservations")
    .addColumn("slug", "text", (col) => col.primaryKey())
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("released_at", "timestamptz")
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("allocator_errors")
    .addColumn("document_id", ID, (col) => col.notNull())
    .addColumn("error", "text", (col) => col.notNull())
    .addColumn("at", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("allocator_claims")
    .addColumn("operation_id", "text", (col) => col.primaryKey())
    .addColumn("claimed_at", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();
}

export async function down(db: IRelationalDb<any>): Promise<void> {
  for (const table of [...ALLOCATOR_TABLES].reverse())
    await db.schema.dropTable(table).ifExists().execute();
}
