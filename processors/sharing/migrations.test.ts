import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import { afterEach, describe, expect, it } from "vitest";
import { columnsByTable } from "../../tests/harness/columns.js";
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

    const created = await columnsByTable(store);

    expect([...created.keys()].sort()).toEqual([...TABLES].sort());
    for (const table of TABLES)
      expect([...(created.get(table) ?? [])].sort(), table).toEqual(
        [...COLUMNS[table]].sort(),
      );
  });
});
