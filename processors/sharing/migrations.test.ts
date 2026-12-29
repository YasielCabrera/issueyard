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
  invites: [
    "id",
    "workspace_id",
    "token_hash",
    "role",
    "project_ids",
    "expires_at",
    "max_uses",
    "uses",
    "created_by",
    "created_at",
    "revoked_at",
  ],
  devices: [
    "account_address",
    "device_key",
    "device_id",
    "label",
    "registered_at",
    "revoked_at",
    "client_version",
  ],
  replicas: ["drive_id", "owner_url", "membership_id", "created_at"],
  workspace_creations: [
    "owner_key",
    "caller",
    "request_id",
    "name",
    "slug",
    "workspace_id",
    "drive_id",
    "drafts",
    "committed",
    "registered",
  ],
  workspace_moves: ["workspace_id", "target_url", "state", "started_at"],
};

describe("sharing tables", () => {
  it("creates the Switchboard-private tables of 03, and a second run changes nothing", async () => {
    db = createTestRelationalDb();
    const store = await db.createNamespace("Sharing");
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
    for (const table of TABLES)
      expect([...(created.get(table) ?? [])].sort(), table).toEqual(
        [...COLUMNS[table]].sort(),
      );
  });
});
