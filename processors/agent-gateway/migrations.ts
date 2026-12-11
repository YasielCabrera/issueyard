import type { IRelationalDb } from "@powerhousedao/reactor-browser";
import { namespaceSchemaOf } from "@powerhousedao/shared/processors";
import { sql } from "kysely";

/**
 * The agent gateway's Switchboard-private tables (03 "Switchboard-private
 * tables", 10). `agent_calls` is the audit log the index reads for
 * `agents.lastUsedAt`. Pairings and prepared batches are transient.
 * `agent_external_refs` holds the `externalRef` of agent-created issues,
 * which the frozen issue model can't (10 "External refs").
 */
export const TABLES = [
  "agent_pairings",
  "agent_calls",
  "prepared_writes",
  "agent_external_refs",
] as const;

const ID = "varchar(255)";

export async function up(db: IRelationalDb<any>): Promise<void> {
  await db.schema
    .createTable("agent_pairings")
    .addColumn("id", ID, (col) => col.primaryKey())
    .addColumn("member_address", "text")
    .addColumn("label", "text", (col) => col.notNull())
    .addColumn("code", "text", (col) => col.notNull())
    .addColumn("expires_at", "timestamptz", (col) => col.notNull())
    .addColumn("status", "text", (col) => col.notNull())
    .addColumn("did", "text")
    .addColumn("fingerprint", "text")
    .addColumn("client", "text")
    .addColumn("client_version", "text")
    .addColumn("agent_id", ID)
    .addColumn("failed_fingerprints", "integer", (col) => col.notNull())
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();
  // Raw SQL skips the namespace's `withSchema`, so it names the schema.
  const schema = namespaceSchemaOf(db as never);
  const pairings = sql.table(
    schema ? `${schema}.agent_pairings` : "agent_pairings",
  );
  for (const column of [
    "workspace_id",
    "access",
    "may_post_to_github",
    "default_project_id",
  ])
    await sql`alter table ${pairings} drop column if exists ${sql.ref(column)}`.execute(
      db as never,
    );
  // A pairing the bridge started has no member until one claims it.
  await sql`alter table ${pairings} alter column member_address drop not null`.execute(
    db as never,
  );
  await sql`alter table ${pairings} add column if not exists tailnet_device jsonb`.execute(
    db as never,
  );

  await db.schema
    .createTable("agent_calls")
    .addColumn("id", ID, (col) => col.primaryKey())
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("agent_id", ID, (col) => col.notNull())
    .addColumn("tool", "text", (col) => col.notNull())
    .addColumn("label", "text")
    .addColumn("operation_ids", "jsonb", (col) => col.notNull())
    .addColumn("at", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("prepared_writes")
    .addColumn("prepare_id", ID, (col) => col.primaryKey())
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("agent_app_key", "text", (col) => col.notNull())
    .addColumn("expires_at", "timestamptz", (col) => col.notNull())
    .addColumn("items", "jsonb", (col) => col.notNull())
    .addColumn("heads", "jsonb", (col) => col.notNull())
    .addColumn("result", "jsonb")
    .addColumn("committed_at", "timestamptz")
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("agent_external_refs")
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("external_ref", "varchar(200)", (col) => col.notNull())
    .addColumn("issue_id", ID, (col) => col.notNull())
    .addColumn("project_id", ID, (col) => col.notNull())
    .addColumn("agent_id", ID, (col) => col.notNull())
    .addColumn("state", "text", (col) => col.notNull())
    .addColumn("prepare_id", ID)
    .addColumn("origin_json", "jsonb")
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .addPrimaryKeyConstraint("agent_external_refs_pkey", [
      "workspace_id",
      "external_ref",
    ])
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("agent_external_refs_issue")
    .on("agent_external_refs")
    .column("issue_id")
    .ifNotExists()
    .execute();
  await db.schema
    .createIndex("agent_external_refs_prepare")
    .on("agent_external_refs")
    .column("prepare_id")
    .ifNotExists()
    .execute();
}

export async function down(db: IRelationalDb<any>): Promise<void> {
  for (const table of [...TABLES].reverse())
    await db.schema.dropTable(table).ifExists().execute();
}
