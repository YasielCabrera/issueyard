import type { IRelationalDb } from "@powerhousedao/reactor-browser";
import { sql } from "kysely";
import { probeFullText } from "./full-text.js";

/**
 * The `ticket-index` tables of 03 "Index tables" that M1, M2, M4 and M5 use
 * (02 "Read path"). `notifications` belongs to the notifier's namespace
 * (03 "Index tables"). Every table carries `drive_id`, the drive that holds
 * the row's document. Dates of the `CalendarDate` scalar
 * are `YYYY-MM-DD` text, so they compare as strings and never shift by zone.
 */
export const TABLES = [
  "workspaces",
  "document_flags",
  "index_errors",
  "projects",
  "statuses",
  "labels",
  "members",
  "tickets",
  "ticket_keys",
  "ticket_assignees",
  "ticket_labels",
  "ticket_relations",
  "ticket_search_text",
  "ticket_links",
  "ticket_watchers",
  "status_history",
  "activity",
  "index_changes",
  "plans",
  "plan_attachments",
  "plan_revisions",
  "agents",
  "cycles",
  "ticket_cycles",
  "initiatives",
  "initiative_projects",
] as const;

const ID = "varchar(255)";
const DAY = "varchar(10)";

export async function up(db: IRelationalDb<any>): Promise<void> {
  const fullText = await probeFullText(db);
  await db.schema
    .createTable("workspaces")
    .addColumn("id", ID, (col) => col.primaryKey())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("slug", "text", (col) => col.notNull())
    .addColumn("name", "text", (col) => col.notNull())
    .addColumn("bot_app_key", "text", (col) => col.notNull())
    .addColumn("former_bot_keys", "jsonb", (col) => col.notNull())
    .addColumn("bot_addresses", "jsonb", (col) => col.notNull())
    .addColumn("rosters", "jsonb", (col) => col.notNull())
    .addColumn("head_operation_index", "integer", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("document_flags")
    .addColumn("document_id", ID, (col) => col.notNull())
    .addColumn("reason", "text", (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("document_type", "text", (col) => col.notNull())
    .addColumn("operation_id", "text", (col) => col.notNull())
    .addColumn("signer_address", "text")
    .addColumn("signer_app_key", "text")
    .addColumn("at", "timestamptz", (col) => col.notNull())
    .addPrimaryKeyConstraint("document_flags_pk", ["document_id", "reason"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("index_errors")
    .addColumn("document_id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("operation_id", "text", (col) => col.notNull())
    .addColumn("error", "text", (col) => col.notNull())
    .addColumn("at", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("projects")
    .addColumn("id", ID, (col) => col.primaryKey())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("key", "text", (col) => col.notNull())
    .addColumn("name", "text", (col) => col.notNull())
    .addColumn("restricted", "boolean", (col) => col.notNull())
    .addColumn("archived_at", "timestamptz")
    .addColumn("features", "jsonb", (col) => col.notNull())
    .addColumn("head_operation_index", "integer", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("statuses")
    .addColumn("project_id", ID, (col) => col.notNull())
    .addColumn("id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("name", "text", (col) => col.notNull())
    .addColumn("category", "text", (col) => col.notNull())
    .addColumn("position", "integer", (col) => col.notNull())
    .addColumn("color", "text", (col) => col.notNull())
    .addColumn("is_default", "boolean", (col) => col.notNull())
    .addPrimaryKeyConstraint("statuses_pk", ["project_id", "id"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("labels")
    .addColumn("project_id", ID, (col) => col.notNull())
    .addColumn("id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("name", "text", (col) => col.notNull())
    .addColumn("color", "text", (col) => col.notNull())
    .addColumn("group_id", ID)
    .addPrimaryKeyConstraint("labels_pk", ["project_id", "id"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("members")
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("address", "text", (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("handle", "text", (col) => col.notNull())
    .addColumn("display_name", "text")
    .addColumn("avatar_url", "text")
    .addColumn("github_login", "text")
    .addPrimaryKeyConstraint("members_pk", ["workspace_id", "address"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("tickets")
    .addColumn("id", ID, (col) => col.primaryKey())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("project_id", ID, (col) => col.notNull())
    .addColumn("number", "integer")
    .addColumn("key", "text")
    .addColumn("title", "text", (col) => col.notNull())
    .addColumn("status_id", ID, (col) => col.notNull())
    .addColumn("status_category", "text", (col) => col.notNull())
    .addColumn("priority", "text", (col) => col.notNull())
    .addColumn("sort_key", "text", (col) => col.notNull())
    .addColumn("estimate", "double precision")
    .addColumn("start_date", DAY)
    .addColumn("due_date", DAY)
    .addColumn("cycle_id", ID)
    .addColumn("initiative_id", ID)
    .addColumn("parent_id", ID)
    .addColumn("source", "text", (col) => col.notNull())
    .addColumn("github_repo", "text")
    .addColumn("github_number", "integer")
    .addColumn("github_state", "text")
    .addColumn("has_conflict", "boolean", (col) => col.notNull())
    .addColumn("agent_id", ID)
    .addColumn("archived_at", "timestamptz")
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .addColumn("created_by", "text")
    .addColumn("created_by_kind", "text", (col) => col.notNull())
    .addColumn("updated_at", "timestamptz", (col) => col.notNull())
    .addColumn("comment_count", "integer", (col) => col.notNull())
    .addColumn("plan_count", "integer", (col) => col.notNull())
    .addColumn("open_plan_comment_count", "integer", (col) => col.notNull())
    .addColumn("head_operation_index", "integer", (col) => col.notNull())
    .$call((table) =>
      fullText ? table.addColumn("search", sql`tsvector`) : table,
    )
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("tickets_project_idx")
    .on("tickets")
    .columns(["project_id", "status_id", "sort_key"])
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("tickets_parent_idx")
    .on("tickets")
    .column("parent_id")
    .ifNotExists()
    .execute();
  if (fullText)
    await db.schema
      .createIndex("tickets_search_idx")
      .on("tickets")
      .using("gin")
      .column("search")
      .ifNotExists()
      .execute();

  // No unique constraint on (project_id, number): two tickets with one number
  // both get a row until the duplicate is repaired (02 "Duplicate numbers").
  await db.schema
    .createTable("ticket_keys")
    .addColumn("project_id", ID, (col) => col.notNull())
    .addColumn("number", "integer", (col) => col.notNull())
    .addColumn("ticket_id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("state", "text", (col) => col.notNull())
    .addColumn("assigned_at", "timestamptz", (col) => col.notNull())
    .addPrimaryKeyConstraint("ticket_keys_pk", [
      "ticket_id",
      "project_id",
      "number",
    ])
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("ticket_keys_number_idx")
    .on("ticket_keys")
    .columns(["project_id", "number"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("ticket_assignees")
    .addColumn("ticket_id", ID, (col) => col.notNull())
    .addColumn("position", "integer", (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("address", "text")
    .addColumn("github_login", "text")
    .addPrimaryKeyConstraint("ticket_assignees_pk", ["ticket_id", "position"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("ticket_labels")
    .addColumn("ticket_id", ID, (col) => col.notNull())
    .addColumn("label_id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addPrimaryKeyConstraint("ticket_labels_pk", ["ticket_id", "label_id"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("ticket_relations")
    .addColumn("ticket_id", ID, (col) => col.notNull())
    .addColumn("id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("kind", "text", (col) => col.notNull())
    .addColumn("target_ticket_id", ID, (col) => col.notNull())
    .addPrimaryKeyConstraint("ticket_relations_pk", ["ticket_id", "id"])
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("ticket_relations_target_idx")
    .on("ticket_relations")
    .column("target_ticket_id")
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("ticket_search_text")
    .addColumn("ticket_id", ID, (col) => col.primaryKey())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("title", "text", (col) => col.notNull())
    .addColumn("description", "text", (col) => col.notNull())
    .addColumn("comment_text", "text", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("ticket_links")
    .addColumn("ticket_id", ID, (col) => col.notNull())
    .addColumn("kind", "text", (col) => col.notNull())
    .addColumn("key", "text", (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("state", "text")
    .addPrimaryKeyConstraint("ticket_links_pk", ["ticket_id", "kind", "key"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("ticket_watchers")
    .addColumn("ticket_id", ID, (col) => col.notNull())
    .addColumn("address", "text", (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("subscribed", "boolean", (col) => col.notNull())
    .addPrimaryKeyConstraint("ticket_watchers_pk", ["ticket_id", "address"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("status_history")
    .addColumn("ticket_id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("status_id", ID, (col) => col.notNull())
    .addColumn("category", "text", (col) => col.notNull())
    .addColumn("entered_at", "timestamptz", (col) => col.notNull())
    .addColumn("left_at", "timestamptz")
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("status_history_ticket_idx")
    .on("status_history")
    .columns(["ticket_id", "entered_at"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("activity")
    .addColumn("id", ID, (col) => col.primaryKey())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("ticket_id", ID, (col) => col.notNull())
    .addColumn("plan_id", ID)
    .addColumn("operation_id", "text", (col) => col.notNull())
    .addColumn("type", "text", (col) => col.notNull())
    .addColumn("actor_kind", "text", (col) => col.notNull())
    .addColumn("actor_address", "text")
    .addColumn("agent_id", ID)
    .addColumn("agent_call_id", "text")
    .addColumn("actor_label", "text")
    .addColumn("at", "timestamptz", (col) => col.notNull())
    .addColumn("summary", "jsonb", (col) => col.notNull())
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("activity_ticket_idx")
    .on("activity")
    .columns(["ticket_id", "at"])
    .ifNotExists()
    .execute();

  // The change feed of 18 `indexChanges`, pruned after 24 hours.
  await db.schema
    .createTable("index_changes")
    .addColumn("seq", "bigserial", (col) => col.primaryKey())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("kind", "text", (col) => col.notNull())
    .addColumn("entity_id", "text", (col) => col.notNull())
    .addColumn("project_id", ID)
    .addColumn("at", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("plans")
    .addColumn("id", ID, (col) => col.primaryKey())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("ticket_id", ID, (col) => col.notNull())
    .addColumn("number", "integer")
    .addColumn("title", "text", (col) => col.notNull())
    .addColumn("review_status", "text", (col) => col.notNull())
    .addColumn("status", "text", (col) => col.notNull())
    .addColumn("revision", "integer", (col) => col.notNull())
    .addColumn("open_comment_count", "integer", (col) => col.notNull())
    .addColumn("updated_at", "timestamptz", (col) => col.notNull())
    .addColumn("head_operation_index", "integer", (col) => col.notNull())
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("plans_ticket_idx")
    .on("plans")
    .column("ticket_id")
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("plan_attachments")
    .addColumn("plan_id", ID, (col) => col.notNull())
    .addColumn("ticket_id", ID, (col) => col.notNull())
    .addColumn("attachment_id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addPrimaryKeyConstraint("plan_attachments_pk", [
      "plan_id",
      "attachment_id",
    ])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("plan_revisions")
    .addColumn("plan_id", ID, (col) => col.notNull())
    .addColumn("revision", "integer", (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("revision_id", "text", (col) => col.notNull())
    .addColumn("title", "text", (col) => col.notNull())
    .addColumn("body", "text", (col) => col.notNull())
    .addColumn("actor_kind", "text", (col) => col.notNull())
    .addColumn("actor_address", "text")
    .addColumn("agent_id", ID)
    .addColumn("at", "timestamptz", (col) => col.notNull())
    .addColumn("operation_id", "text", (col) => col.notNull())
    .addColumn("restored_from", "integer")
    .addPrimaryKeyConstraint("plan_revisions_pk", ["plan_id", "revision"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("agents")
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("agent_id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("app_key", "text", (col) => col.notNull())
    .addColumn("label", "text", (col) => col.notNull())
    .addColumn("on_behalf_of", "text", (col) => col.notNull())
    .addColumn("access", "text", (col) => col.notNull())
    .addColumn("revoked_at", "timestamptz")
    .addPrimaryKeyConstraint("agents_pk", ["workspace_id", "agent_id"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("cycles")
    .addColumn("id", ID, (col) => col.notNull())
    .addColumn("project_id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("name", "text", (col) => col.notNull())
    .addColumn("start_date", DAY, (col) => col.notNull())
    .addColumn("end_date", DAY, (col) => col.notNull())
    .addColumn("completed_at", "timestamptz")
    .addPrimaryKeyConstraint("cycles_pk", ["project_id", "id"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("ticket_cycles")
    .addColumn("ticket_id", ID, (col) => col.notNull())
    .addColumn("cycle_id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("entered_at", "timestamptz", (col) => col.notNull())
    .addColumn("left_at", "timestamptz")
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("ticket_cycles_cycle_idx")
    .on("ticket_cycles")
    .column("cycle_id")
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("ticket_cycles_ticket_idx")
    .on("ticket_cycles")
    .column("ticket_id")
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("initiatives")
    .addColumn("id", ID, (col) => col.primaryKey())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("title", "text", (col) => col.notNull())
    .addColumn("status", "text", (col) => col.notNull())
    .addColumn("owner", "text")
    .addColumn("priority", "text", (col) => col.notNull())
    .addColumn("start_date", DAY)
    .addColumn("target_date", DAY)
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .addColumn("head_operation_index", "integer", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("initiative_projects")
    .addColumn("initiative_id", ID, (col) => col.notNull())
    .addColumn("project_id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addPrimaryKeyConstraint("initiative_projects_pk", [
      "initiative_id",
      "project_id",
    ])
    .ifNotExists()
    .execute();
}

export async function down(db: IRelationalDb<any>): Promise<void> {
  for (const table of [...TABLES].reverse())
    await db.schema.dropTable(table).ifExists().execute();
}
