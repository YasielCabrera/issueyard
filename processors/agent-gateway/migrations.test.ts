import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { sql } from "kysely";
import { afterEach, describe, expect, it } from "vitest";
import { TABLES, up } from "./migrations.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

const COLUMNS: Record<(typeof TABLES)[number], string[]> = {
  agent_pairings: [
    "id",
    "member_address",
    "label",
    "code",
    "expires_at",
    "status",
    "did",
    "fingerprint",
    "client",
    "client_version",
    "agent_id",
    "failed_fingerprints",
    "created_at",
    "tailnet_device",
  ],
  agent_calls: [
    "id",
    "workspace_id",
    "agent_id",
    "tool",
    "label",
    "operation_ids",
    "at",
  ],
  prepared_writes: [
    "prepare_id",
    "workspace_id",
    "agent_app_key",
    "expires_at",
    "items",
    "heads",
    "result",
    "committed_at",
  ],
  agent_external_refs: [
    "workspace_id",
    "external_ref",
    "issue_id",
    "project_id",
    "agent_id",
    "state",
    "prepare_id",
    "origin_json",
    "created_at",
  ],
};

describe("agent gateway tables", () => {
  it("creates the Switchboard-private tables of 03 and 10, and a second run changes nothing", async () => {
    db = createTestRelationalDb();
    const store = await db.createNamespace("AgentGateway");
    await up(store);
    await up(store);

    const { rows } = await sql<{ table_name: string; column_name: string }>`
      select table_name, column_name from information_schema.columns
      where table_schema not in ('pg_catalog', 'information_schema')`.execute(
      store,
    );
    const created = new Map<string, string[]>();
    for (const row of rows)
      created.set(row.table_name, [
        ...(created.get(row.table_name) ?? []),
        row.column_name,
      ]);

    expect([...created.keys()].sort()).toEqual([...TABLES].sort());
    for (const table of TABLES) {
      expect([...(created.get(table) ?? [])].sort(), table).toEqual(
        [...COLUMNS[table]].sort(),
      );
    }
  });

  it("drops the workspace and permission columns of a pairings table from before account-level agents", async () => {
    db = createTestRelationalDb();
    const store = await db.createNamespace("AgentGateway");
    await store.schema
      .createTable("agent_pairings")
      .addColumn("id", "varchar(255)", (col) => col.primaryKey())
      .addColumn("workspace_id", "varchar(255)", (col) => col.notNull())
      .addColumn("member_address", "text", (col) => col.notNull())
      .addColumn("label", "text", (col) => col.notNull())
      .addColumn("access", "text", (col) => col.notNull())
      .addColumn("may_post_to_github", "boolean", (col) => col.notNull())
      .addColumn("default_project_id", "varchar(255)")
      .addColumn("code", "text", (col) => col.notNull())
      .addColumn("expires_at", "timestamptz", (col) => col.notNull())
      .addColumn("status", "text", (col) => col.notNull())
      .addColumn("did", "text")
      .addColumn("fingerprint", "text")
      .addColumn("client", "text")
      .addColumn("client_version", "text")
      .addColumn("agent_id", "varchar(255)")
      .addColumn("failed_fingerprints", "integer", (col) => col.notNull())
      .addColumn("created_at", "timestamptz", (col) => col.notNull())
      .execute();
    await up(store);

    const { rows } = await sql<{ column_name: string }>`
      select column_name from information_schema.columns
      where table_name = 'agent_pairings'`.execute(store);
    expect(rows.map((row) => row.column_name).sort()).toEqual(
      [...COLUMNS.agent_pairings].sort(),
    );
  });

  it("lets a pairing of an older table go without a member, for one the bridge started", async () => {
    db = createTestRelationalDb();
    const store = await db.createNamespace("AgentGateway");
    await store.schema
      .createTable("agent_pairings")
      .addColumn("id", "varchar(255)", (col) => col.primaryKey())
      .addColumn("member_address", "text", (col) => col.notNull())
      .execute();
    await up(store);
    await up(store);

    const { rows } = await sql<{ is_nullable: string }>`
      select is_nullable from information_schema.columns
      where table_name = 'agent_pairings' and column_name = 'member_address'`.execute(
      store,
    );
    expect(rows).toEqual([{ is_nullable: "YES" }]);
  });
});
