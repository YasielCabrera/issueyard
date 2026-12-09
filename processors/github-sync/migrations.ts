import type { IRelationalDb } from "@powerhousedao/shared/processors";

export const GITHUB_SYNC_TABLES = [
  "github_issue_links",
  "repository_bindings",
  "repository_status_holds",
  "repository_cursors",
  "request_etags",
  "github_issue_cursors",
  "pr_pass_buffer",
  "push_queue",
  "comment_map",
  "rate_limit_budget",
  "attachment_links",
  "github_secrets",
  "github_grants",
  "processor_locks",
  "repository_runs",
  "repository_deliveries",
] as const;

const ID = "varchar(255)";

export async function up(db: IRelationalDb<any>): Promise<void> {
  await db.schema
    .createTable("github_issue_links")
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("github_repo_id", "bigint", (col) => col.notNull())
    .addColumn("number", "integer", (col) => col.notNull())
    .addColumn("ticket_id", ID, (col) => col.notNull().unique())
    .addColumn("project_id", ID, (col) => col.notNull())
    .addColumn("tracking", "text", (col) => col.notNull())
    .addColumn("stopped_reason", "text")
    .addPrimaryKeyConstraint("github_issue_links_pk", [
      "workspace_id",
      "github_repo_id",
      "number",
    ])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("repository_bindings")
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("github_repo_id", "bigint", (col) => col.notNull())
    .addColumn("project_id", ID, (col) => col.notNull())
    .addColumn("repository_id", ID, (col) => col.notNull().unique())
    .addColumn("bound_at", "timestamptz", (col) => col.notNull())
    .addColumn("mode_switch_keep", "text")
    .addColumn("default_branch", "text")
    .addPrimaryKeyConstraint("repository_bindings_pk", [
      "workspace_id",
      "github_repo_id",
    ])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("repository_status_holds")
    .addColumn("project_id", ID, (col) => col.notNull())
    .addColumn("status_id", ID, (col) => col.notNull())
    .addColumn("previous_category", "text", (col) => col.notNull())
    .addColumn("ticket_ids", "text", (col) => col.notNull())
    .addPrimaryKeyConstraint("repository_status_holds_pk", [
      "project_id",
      "status_id",
    ])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("repository_cursors")
    .addColumn("repository_id", ID, (col) => col.primaryKey())
    .addColumn("issues_watermark", "timestamptz")
    .addColumn("comments_watermark", "timestamptz")
    .addColumn("pr_watermark", "timestamptz")
    .addColumn("pr_pass_start", "timestamptz")
    .addColumn("pr_pass_page", "integer")
    .addColumn("pr_page1_etag", "text")
    .addColumn("next_run_at", "timestamptz")
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("request_etags")
    .addColumn("repository_id", ID, (col) => col.notNull())
    .addColumn("url", "text", (col) => col.notNull())
    .addColumn("etag", "text", (col) => col.notNull())
    .addPrimaryKeyConstraint("request_etags_pk", ["repository_id", "url"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("github_issue_cursors")
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("github_repo_id", "bigint", (col) => col.notNull())
    .addColumn("number", "integer", (col) => col.notNull())
    .addColumn("seen_updated_at", "timestamptz", (col) => col.notNull())
    .addPrimaryKeyConstraint("github_issue_cursors_pk", [
      "workspace_id",
      "github_repo_id",
      "number",
    ])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("pr_pass_buffer")
    .addColumn("repository_id", ID, (col) => col.notNull())
    .addColumn("pr_number", "integer", (col) => col.notNull())
    .addColumn("updated_at", "timestamptz", (col) => col.notNull())
    .addColumn("payload", "text", (col) => col.notNull())
    .addPrimaryKeyConstraint("pr_pass_buffer_pk", [
      "repository_id",
      "pr_number",
    ])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("push_queue")
    .addColumn("ticket_id", ID, (col) => col.notNull())
    .addColumn("comment_id", "text", (col) => col.notNull())
    .addColumn("due_at", "timestamptz", (col) => col.notNull())
    .addColumn("queued_at", "timestamptz", (col) => col.notNull())
    .addColumn("held_fields", "text", (col) => col.notNull())
    .addColumn("hold_reason", "text")
    .addColumn("rejected", "text", (col) => col.notNull())
    .addColumn("error", "text")
    .addColumn("attempt_at", "timestamptz")
    .addColumn("attempts", "integer", (col) => col.notNull().defaultTo(0))
    .addPrimaryKeyConstraint("push_queue_pk", ["ticket_id", "comment_id"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("comment_map")
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("github_repo_id", "bigint", (col) => col.notNull())
    .addColumn("github_comment_id", "bigint", (col) => col.notNull())
    .addColumn("ticket_id", ID, (col) => col.notNull())
    .addColumn("comment_id", ID, (col) => col.notNull())
    .addPrimaryKeyConstraint("comment_map_pk", [
      "workspace_id",
      "github_repo_id",
      "github_comment_id",
    ])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("rate_limit_budget")
    .addColumn("secret_ref", "text", (col) => col.primaryKey())
    .addColumn("remaining", "integer")
    .addColumn("reset_at", "timestamptz")
    .addColumn("paused_until", "timestamptz")
    .addColumn("stopped_until", "timestamptz")
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("attachment_links")
    .addColumn("id", "text", (col) => col.primaryKey())
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("document_id", ID, (col) => col.notNull())
    .addColumn("attachment_ref", "text", (col) => col.notNull())
    .addColumn("markdown", "text", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("github_secrets")
    .addColumn("secret_ref", "text", (col) => col.primaryKey())
    .addColumn("owner_address", "text", (col) => col.notNull())
    .addColumn("host", "text", (col) => col.notNull())
    .addColumn("kind", "text", (col) => col.notNull())
    .addColumn("account_login", "text", (col) => col.notNull())
    .addColumn("github_user_id", "bigint")
    .addColumn("access_token", "text")
    .addColumn("access_token_expires_at", "timestamptz")
    .addColumn("refresh_token", "text")
    .addColumn("refresh_token_expires_at", "timestamptz")
    .addColumn("refreshing_at", "timestamptz")
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("github_grants")
    .addColumn("grant_id", "text", (col) => col.primaryKey())
    .addColumn("caller_address", "text", (col) => col.notNull())
    .addColumn("secret_ref", "text", (col) => col.notNull())
    .addColumn("host", "text", (col) => col.notNull())
    .addColumn("kind", "text", (col) => col.notNull())
    .addColumn("account_login", "text", (col) => col.notNull())
    .addColumn("github_user_id", "bigint")
    .addColumn("expires_at", "timestamptz", (col) => col.notNull())
    .addColumn("spent_at", "timestamptz")
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("processor_locks")
    .addColumn("name", "text", (col) => col.primaryKey())
    .addColumn("holder", "text", (col) => col.notNull())
    .addColumn("heartbeat", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("repository_runs")
    .addColumn("repository_id", ID, (col) => col.primaryKey())
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("project_id", ID, (col) => col.notNull())
    .addColumn("last_run_at", "timestamptz")
    .addColumn("last_synced_at", "timestamptz")
    .addColumn("last_error", "text")
    .addColumn("error_count", "integer", (col) => col.notNull().defaultTo(0))
    .addColumn("reported_error", "text")
    .addColumn("import_state", "text")
    .addColumn("vanished_at", "timestamptz")
    .addColumn("open_issue_count", "integer")
    .addColumn("comments_checked_at", "timestamptz")
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("repository_deliveries")
    .addColumn("repository_id", ID, (col) => col.primaryKey())
    .addColumn("last_delivery_at", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();
}

export async function down(db: IRelationalDb<any>): Promise<void> {
  for (const table of [...GITHUB_SYNC_TABLES].reverse())
    await db.schema.dropTable(table).ifExists().execute();
}
