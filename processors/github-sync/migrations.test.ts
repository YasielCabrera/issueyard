import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";
import { GITHUB_SYNC_TABLES, down, up } from "./migrations.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

const COLUMNS: Record<(typeof GITHUB_SYNC_TABLES)[number], string[]> = {
  github_issue_links: [
    "workspace_id",
    "github_repo_id",
    "number",
    "ticket_id",
    "project_id",
    "tracking",
    "stopped_reason",
  ],
  repository_bindings: [
    "workspace_id",
    "github_repo_id",
    "project_id",
    "repository_id",
    "bound_at",
    "mode_switch_keep",
    "default_branch",
  ],
  repository_status_holds: [
    "project_id",
    "status_id",
    "previous_category",
    "ticket_ids",
  ],
  repository_cursors: [
    "repository_id",
    "issues_watermark",
    "comments_watermark",
    "pr_watermark",
    "pr_pass_start",
    "pr_pass_page",
    "pr_page1_etag",
    "next_run_at",
  ],
  request_etags: ["repository_id", "url", "etag"],
  github_issue_cursors: [
    "workspace_id",
    "github_repo_id",
    "number",
    "seen_updated_at",
  ],
  pr_pass_buffer: ["repository_id", "pr_number", "updated_at", "payload"],
  push_queue: [
    "ticket_id",
    "comment_id",
    "due_at",
    "queued_at",
    "held_fields",
    "hold_reason",
    "rejected",
    "error",
    "attempt_at",
    "attempts",
  ],
  comment_map: [
    "workspace_id",
    "github_repo_id",
    "github_comment_id",
    "ticket_id",
    "comment_id",
  ],
  rate_limit_budget: [
    "secret_ref",
    "remaining",
    "reset_at",
    "paused_until",
    "stopped_until",
  ],
  attachment_links: [
    "id",
    "workspace_id",
    "document_id",
    "attachment_ref",
    "markdown",
  ],
  github_secrets: [
    "secret_ref",
    "owner_address",
    "host",
    "kind",
    "account_login",
    "github_user_id",
    "access_token",
    "access_token_expires_at",
    "refresh_token",
    "refresh_token_expires_at",
    "refreshing_at",
  ],
  github_grants: [
    "grant_id",
    "caller_address",
    "secret_ref",
    "host",
    "kind",
    "account_login",
    "github_user_id",
    "expires_at",
    "spent_at",
  ],
  processor_locks: ["name", "holder", "heartbeat"],
  repository_runs: [
    "repository_id",
    "workspace_id",
    "project_id",
    "last_run_at",
    "last_synced_at",
    "last_error",
    "error_count",
    "reported_error",
    "import_state",
    "vanished_at",
    "open_issue_count",
    "comments_checked_at",
  ],
  repository_deliveries: ["repository_id", "last_delivery_at"],
};

describe("github-sync tables", () => {
  it("creates each private table, and a second migration changes nothing", async () => {
    db = createTestRelationalDb();
    await up(db);
    await up(db);
    const { rows } = await sql<{ table_name: string; column_name: string }>`
      select table_name, column_name from information_schema.columns
      where table_schema not in ('pg_catalog', 'information_schema')`.execute(
      db,
    );
    const created = new Map<string, string[]>();
    for (const row of rows) {
      if (!GITHUB_SYNC_TABLES.includes(row.table_name as never)) continue;
      created.set(row.table_name, [
        ...(created.get(row.table_name) ?? []),
        row.column_name,
      ]);
    }
    expect([...created.keys()].sort()).toEqual([...GITHUB_SYNC_TABLES].sort());
    for (const table of GITHUB_SYNC_TABLES) {
      expect([...(created.get(table) ?? [])].sort(), table).toEqual(
        [...COLUMNS[table]].sort(),
      );
    }
  });

  it("drops the tables", async () => {
    db = createTestRelationalDb();
    await up(db);
    await down(db);
    const { rows } = await sql<{ table_name: string }>`
      select table_name from information_schema.tables
      where table_schema not in ('pg_catalog', 'information_schema')`.execute(
      db,
    );
    const names = rows.map((row) => row.table_name);
    for (const table of GITHUB_SYNC_TABLES) expect(names).not.toContain(table);
  });
});
