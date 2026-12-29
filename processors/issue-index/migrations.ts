import type { IRelationalDb } from "@powerhousedao/reactor-browser";
import { namespaceSchemaOf } from "@powerhousedao/shared/processors";
import { sql } from "kysely";
import { probeFullText } from "./full-text.js";

/**
 * The `issue-index` tables of 03 "Index tables" that M1, M2, M4 and M5 use
 * (02 "Read path"). `notifications` belongs to the notifier's namespace
 * (03 "Index tables"). Every table carries `drive_id`, the drive that holds
 * the row's document. Dates of the `CalendarDate` scalar
 * are `YYYY-MM-DD` text, so they compare as strings and never shift by zone.
 */
export const TABLES = [
  "workspaces",
  "document_flags",
  "index_errors",
  "index_waiting",
  "projects",
  "statuses",
  "labels",
  "members",
  "issues",
  "issue_keys",
  "issue_assignees",
  "issue_labels",
  "issue_relations",
  "issue_search_text",
  "issue_links",
  "issue_watchers",
  "status_history",
  "activity",
  "index_changes",
  "plans",
  "plan_attachments",
  "plan_revisions",
  "agents",
  "cycles",
  "issue_cycles",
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
    .createTable("index_waiting")
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("document_id", ID, (col) => col.notNull())
    .addColumn("operation_index", "integer", (col) => col.notNull())
    .addColumn("entry", "text", (col) => col.notNull())
    .addPrimaryKeyConstraint("index_waiting_pk", [
      "document_id",
      "operation_index",
    ])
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
    .createTable("issues")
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
    .addColumn("agent_updated_at", "timestamptz")
    .addColumn("agent_sessions", "jsonb")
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
  // An index from before agent sessions read stale (05 "Agent sessions").
  const schema = namespaceSchemaOf(db as never);
  const issues = sql.table(schema ? `${schema}.issues` : "issues");
  await sql`alter table ${issues} add column if not exists agent_updated_at timestamptz`.execute(
    db as never,
  );
  await sql`alter table ${issues} add column if not exists agent_sessions jsonb`.execute(
    db as never,
  );
  await db.schema
    .createIndex("issues_project_idx")
    .on("issues")
    .columns(["project_id", "status_id", "sort_key"])
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("issues_parent_idx")
    .on("issues")
    .column("parent_id")
    .ifNotExists()
    .execute();
  if (fullText)
    await db.schema
      .createIndex("issues_search_idx")
      .on("issues")
      .using("gin")
      .column("search")
      .ifNotExists()
      .execute();

  // No unique constraint on (project_id, number): two issues with one number
  // both get a row until the duplicate is repaired (02 "Duplicate numbers").
  await db.schema
    .createTable("issue_keys")
    .addColumn("project_id", ID, (col) => col.notNull())
    .addColumn("number", "integer", (col) => col.notNull())
    .addColumn("issue_id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("state", "text", (col) => col.notNull())
    .addColumn("assigned_at", "timestamptz", (col) => col.notNull())
    .addPrimaryKeyConstraint("issue_keys_pk", [
      "issue_id",
      "project_id",
      "number",
    ])
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("issue_keys_number_idx")
    .on("issue_keys")
    .columns(["project_id", "number"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("issue_assignees")
    .addColumn("issue_id", ID, (col) => col.notNull())
    .addColumn("position", "integer", (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("address", "text")
    .addColumn("github_login", "text")
    .addPrimaryKeyConstraint("issue_assignees_pk", ["issue_id", "position"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("issue_labels")
    .addColumn("issue_id", ID, (col) => col.notNull())
    .addColumn("label_id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addPrimaryKeyConstraint("issue_labels_pk", ["issue_id", "label_id"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("issue_relations")
    .addColumn("issue_id", ID, (col) => col.notNull())
    .addColumn("id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("kind", "text", (col) => col.notNull())
    .addColumn("target_issue_id", ID, (col) => col.notNull())
    .addPrimaryKeyConstraint("issue_relations_pk", ["issue_id", "id"])
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("issue_relations_target_idx")
    .on("issue_relations")
    .column("target_issue_id")
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("issue_search_text")
    .addColumn("issue_id", ID, (col) => col.primaryKey())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("title", "text", (col) => col.notNull())
    .addColumn("description", "text", (col) => col.notNull())
    .addColumn("comment_text", "text", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("issue_links")
    .addColumn("issue_id", ID, (col) => col.notNull())
    .addColumn("kind", "text", (col) => col.notNull())
    .addColumn("key", "text", (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("state", "text")
    .addPrimaryKeyConstraint("issue_links_pk", ["issue_id", "kind", "key"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("issue_watchers")
    .addColumn("issue_id", ID, (col) => col.notNull())
    .addColumn("address", "text", (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("subscribed", "boolean", (col) => col.notNull())
    .addPrimaryKeyConstraint("issue_watchers_pk", ["issue_id", "address"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("status_history")
    .addColumn("issue_id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("status_id", ID, (col) => col.notNull())
    .addColumn("category", "text", (col) => col.notNull())
    .addColumn("entered_at", "timestamptz", (col) => col.notNull())
    .addColumn("left_at", "timestamptz")
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("status_history_issue_idx")
    .on("status_history")
    .columns(["issue_id", "entered_at"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("activity")
    .addColumn("id", ID, (col) => col.primaryKey())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("issue_id", ID, (col) => col.notNull())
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
    .createIndex("activity_issue_idx")
    .on("activity")
    .columns(["issue_id", "at"])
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
    .addColumn("issue_id", ID, (col) => col.notNull())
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
    .createIndex("plans_issue_idx")
    .on("plans")
    .column("issue_id")
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("plan_attachments")
    .addColumn("plan_id", ID, (col) => col.notNull())
    .addColumn("issue_id", ID, (col) => col.notNull())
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
    .createTable("issue_cycles")
    .addColumn("issue_id", ID, (col) => col.notNull())
    .addColumn("cycle_id", ID, (col) => col.notNull())
    .addColumn("drive_id", ID, (col) => col.notNull())
    .addColumn("entered_at", "timestamptz", (col) => col.notNull())
    .addColumn("left_at", "timestamptz")
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("issue_cycles_cycle_idx")
    .on("issue_cycles")
    .column("cycle_id")
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("issue_cycles_issue_idx")
    .on("issue_cycles")
    .column("issue_id")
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
