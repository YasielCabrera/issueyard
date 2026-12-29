import type { IndexDb } from "./projection.js";
import type { IndexResolver } from "./projection.js";

/** Every index table that names the drive of its row. */
const TABLES = [
  "workspaces",
  "projects",
  "members",
  "agents",
  "statuses",
  "labels",
  "cycles",
  "issues",
  "issue_keys",
  "issue_assignees",
  "issue_labels",
  "issue_relations",
  "issue_search_text",
  "issue_links",
  "issue_watchers",
  "issue_cycles",
  "status_history",
  "activity",
  "index_changes",
  "plans",
  "plan_attachments",
  "plan_revisions",
  "initiatives",
  "initiative_projects",
  "document_flags",
] as const;

/**
 * Releases up to 1.0.17 wrote the workspace's own ID as the drive of a
 * workspace indexed before its drive link arrived. Reads that name the drive
 * find nothing there, so give those rows their real drive once.
 */
export async function repairDrives(
  db: IndexDb,
  driveOf: IndexResolver["driveOf"],
): Promise<void> {
  const workspaces = await db.selectFrom("workspaces").select("id").execute();
  for (const { id } of workspaces) {
    const projects = await db
      .selectFrom("projects")
      .select("id")
      .where("drive_id", "=", id)
      .execute();
    const own = await db
      .selectFrom("workspaces")
      .select("id")
      .where("id", "=", id)
      .where("drive_id", "=", id)
      .executeTakeFirst();
    if (!own && !projects.length) continue;
    const driveId = await driveOf(id);
    if (!driveId) continue;
    // A restricted project has its own drive. Moving it to the workspace's
    // would show it to every member, so leave this index as it is.
    const drives = await Promise.all(projects.map((p) => driveOf(p.id)));
    if (drives.some((drive) => drive !== driveId)) {
      console.warn("Unable to repair the drive of an indexed workspace", id);
      continue;
    }
    await db.transaction().execute(async (tx) => {
      for (const table of TABLES)
        await tx
          .updateTable(table)
          .set({ drive_id: driveId })
          .where("drive_id", "=", id)
          .execute();
    });
  }
}
