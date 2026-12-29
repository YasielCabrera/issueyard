import type { IRelationalDb } from "@powerhousedao/reactor-browser";

/**
 * The Switchboard-private tables of sharing (03 "Switchboard-private
 * tables"): `invites` (invitations), `devices`, `replicas` and
 * `workspace_moves`. Only `invites` and `devices` are backed up; the other
 * two are transient (03 "Recovery").
 */
export const TABLES = [
  "invites",
  "devices",
  "replicas",
  "workspace_moves",
  "workspace_creations",
] as const;

const ID = "varchar(255)";

export async function up(db: IRelationalDb<any>): Promise<void> {
  await db.schema
    .createTable("invites")
    .addColumn("id", ID, (col) => col.primaryKey())
    .addColumn("workspace_id", ID, (col) => col.notNull())
    .addColumn("token_hash", "text", (col) => col.notNull().unique())
    .addColumn("role", "text", (col) => col.notNull())
    .addColumn("project_ids", "jsonb", (col) => col.notNull())
    .addColumn("expires_at", "timestamptz", (col) => col.notNull())
    .addColumn("max_uses", "integer", (col) => col.notNull())
    .addColumn("uses", "integer", (col) => col.notNull())
    .addColumn("created_by", "text", (col) => col.notNull())
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .addColumn("revoked_at", "timestamptz")
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("devices")
    .addColumn("account_address", "text", (col) => col.notNull())
    .addColumn("device_key", "text", (col) => col.notNull())
    .addColumn("device_id", ID, (col) => col.notNull())
    .addColumn("label", "text", (col) => col.notNull())
    .addColumn("registered_at", "timestamptz", (col) => col.notNull())
    .addColumn("revoked_at", "timestamptz")
    .addColumn("client_version", "text")
    .addPrimaryKeyConstraint("devices_pkey", ["account_address", "device_key"])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("replicas")
    .addColumn("drive_id", ID, (col) => col.primaryKey())
    .addColumn("owner_url", "text", (col) => col.notNull())
    .addColumn("membership_id", ID)
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("workspace_creations")
    .addColumn("owner_key", "text", (c) => c.notNull())
    .addColumn("caller", "text", (c) => c.notNull())
    .addColumn("request_id", ID, (c) => c.notNull())
    .addColumn("name", "text", (c) => c.notNull())
    .addColumn("slug", "text", (c) => c.notNull())
    .addColumn("workspace_id", ID, (c) => c.notNull().unique())
    .addColumn("drive_id", ID, (c) => c.notNull().unique())
    .addColumn("drafts", "text", (c) => c.notNull())
    .addColumn("committed", "boolean", (c) => c.notNull().defaultTo(false))
    .addColumn("registered", "boolean", (c) => c.notNull().defaultTo(false))
    .addPrimaryKeyConstraint("workspace_creations_pkey", [
      "owner_key",
      "caller",
      "request_id",
    ])
    .ifNotExists()
    .execute();

  await db.schema
    .createTable("workspace_moves")
    .addColumn("workspace_id", ID, (col) => col.primaryKey())
    .addColumn("target_url", "text", (col) => col.notNull())
    .addColumn("state", "text", (col) => col.notNull())
    .addColumn("started_at", "timestamptz", (col) => col.notNull())
    .ifNotExists()
    .execute();
}

export async function down(db: IRelationalDb<any>): Promise<void> {
  for (const table of [...TABLES].reverse())
    await db.schema.dropTable(table).ifExists().execute();
}
