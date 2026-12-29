import type { Kysely } from "kysely";
import type { DB } from "./schema.js";

/** The caller and owner scope retry IDs. One insert wins concurrent attempts. */
export async function reserveWorkspaceCreation(
  db: Kysely<DB>,
  key: { owner_key: string; caller: string; request_id: string },
  entry: {
    slug: string;
    name: string;
    workspaceId: string;
    driveId: string;
    drafts: string;
  },
) {
  const created = await db
    .insertInto("workspace_creations")
    .values({
      ...key,
      slug: entry.slug,
      name: entry.name,
      workspace_id: entry.workspaceId,
      drive_id: entry.driveId,
      drafts: entry.drafts,
      committed: false,
      registered: false,
    })
    .onConflict((c) =>
      c.columns(["owner_key", "caller", "request_id"]).doNothing(),
    )
    .returningAll()
    .executeTakeFirst();
  const row =
    created ??
    (await db
      .selectFrom("workspace_creations")
      .selectAll()
      .where("owner_key", "=", key.owner_key)
      .where("caller", "=", key.caller)
      .where("request_id", "=", key.request_id)
      .executeTakeFirstOrThrow());
  return {
    row,
    created: !!created,
    async save(this: void, stage: "committed" | "registered") {
      await db
        .updateTable("workspace_creations")
        .set({ [stage]: true })
        .where("owner_key", "=", key.owner_key)
        .where("caller", "=", key.caller)
        .where("request_id", "=", key.request_id)
        .where("workspace_id", "=", row.workspace_id)
        .executeTakeFirstOrThrow();
    },
  };
}
