import type { IRelationalDb } from "@powerhousedao/reactor-browser";

const ID = "varchar(255)";

export const TABLES = [
  "notifications",
  "notifier_ticket",
  "notifier_plan",
  "notifier_mentions",
  "notifier_access",
  "notifier_errors",
  "notifier_repository",
  "notifier_sync_errors",
] as const;

export async function up(db: IRelationalDb<any>): Promise<void> {
  await db.schema
    .createTable("notifications")
    .addColumn("id", ID, (col) => col.primaryKey())
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("address", ID, (col) => col.notNull())
    .addColumn("project_id", ID)
    .addColumn("ticket_id", ID)
    .addColumn("plan_id", ID)
    .addColumn("comment_id", ID)
    .addColumn("type", "text", (col) => col.notNull())
    .addColumn("actor_kind", "text", (col) => col.notNull())
    .addColumn("actor_address", ID)
    .addColumn("agent_id", ID)
    .addColumn("actor_label", "text")
    .addColumn("source_operation_id", "text", (col) => col.notNull())
    .addColumn("payload", "jsonb", (col) => col.notNull())
    .addColumn("read_at", "timestamptz")
    .addColumn("snoozed_until", "timestamptz")
    .addColumn("deleted_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .addUniqueConstraint("notifications_address_operation", [
      "address",
      "source_operation_id",
    ])
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("notifications_inbox")
    .on("notifications")
    .columns(["workspace_id", "address", "created_at"])
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("notifications_ticket")
    .on("notifications")
    .column("ticket_id")
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("notifier_ticket")
    .addColumn("ticket_id", ID, (col) => col.primaryKey())
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("project_id", ID, (col) => col.notNull())
    .addColumn("status_id", ID, (col) => col.notNull())
    .addColumn("assignees", "jsonb", (col) => col.notNull())
    .addColumn("agent_id", ID)
    .addColumn("watchers", "jsonb", (col) => col.notNull())
    .addColumn("head_index", "integer", (col) => col.notNull())
    .ifNotExists()
    .execute();
  await db.schema
    .createTable("notifier_plan")
    .addColumn("plan_id", ID, (col) => col.primaryKey())
    .addColumn("ticket_id", ID, (col) => col.notNull())
    .addColumn("review_status", "text", (col) => col.notNull())
    .addColumn("author_address", ID)
    .addColumn("head_index", "integer", (col) => col.notNull())
    .ifNotExists()
    .execute();
  await db.schema
    .createTable("notifier_mentions")
    .addColumn("document_id", ID, (col) => col.notNull())
    .addColumn("text_key", "text", (col) => col.notNull())
    .addColumn("address", ID, (col) => col.notNull())
    .addPrimaryKeyConstraint("notifier_mentions_pk", [
      "document_id",
      "text_key",
      "address",
    ])
    .ifNotExists()
    .execute();
  await db.schema
    .createTable("notifier_access")
    .addColumn("kind", "text", (col) => col.notNull())
    .addColumn("id", ID, (col) => col.notNull())
    .addColumn("data", "jsonb", (col) => col.notNull())
    .addColumn("loaded_at", "timestamptz", (col) => col.notNull())
    .addPrimaryKeyConstraint("notifier_access_pk", ["kind", "id"])
    .ifNotExists()
    .execute();
  await db.schema
    .createTable("notifier_errors")
    .addColumn("document_id", ID, (col) => col.notNull())
    .addColumn("workspace_id", ID)
    .addColumn("operation_id", "text")
    .addColumn("entry", "jsonb")
    .addColumn("error", "text", (col) => col.notNull())
    .addColumn("at", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();
  await db.schema
    .createTable("notifier_repository")
    .addColumn("repository_id", ID, (col) => col.primaryKey())
    .addColumn("last_error", "text")
    .addColumn("notified_at", "timestamptz")
    .ifNotExists()
    .execute();
  await db.schema
    .createTable("notifier_sync_errors")
    .addColumn("document_id", ID, (col) => col.primaryKey())
    .addColumn("first_seen_at", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();
}
