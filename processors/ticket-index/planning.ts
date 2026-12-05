/**
 * Rows for the planning documents (09): `cycles` from a project's state,
 * `ticket_cycles` stretches from a ticket's `cycleId`, and `initiatives` with
 * `initiative_projects` from an initiative document.
 */
import type { IndexDb } from "./projection.js";

/** Writes one `index_changes` row; the projection's own `change`. */
export type ChangeWriter = (
  driveId: string,
  kind: string,
  entityId: string,
  projectId: string | null,
) => Promise<void>;

export type CycleState = {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
  completedAt?: string | null;
};

const sameInstant = (a: Date | string | null, b: Date | string | null) =>
  (a === null ? null : new Date(a).getTime()) ===
  (b === null ? null : new Date(b).getTime());

/**
 * Makes the project's `cycles` rows equal its state: unknown ids are
 * deleted, the rest upserted, and each added, changed or removed cycle
 * writes one change.
 */
export async function indexCycles(
  db: IndexDb,
  projectId: string,
  driveId: string,
  cycles: readonly CycleState[],
  change: ChangeWriter,
): Promise<void> {
  const rows = await db
    .selectFrom("cycles")
    .selectAll()
    .where("project_id", "=", projectId)
    .execute();
  const known = new Map(rows.map((row) => [row.id, row]));
  const wanted = new Set(cycles.map((cycle) => cycle.id));
  for (const row of rows) {
    if (wanted.has(row.id)) continue;
    await db
      .deleteFrom("cycles")
      .where("project_id", "=", projectId)
      .where("id", "=", row.id)
      .execute();
    await change(driveId, "cycle", row.id, projectId);
  }
  for (const cycle of cycles) {
    const values = {
      id: cycle.id,
      project_id: projectId,
      drive_id: driveId,
      name: cycle.name,
      start_date: cycle.startDate,
      end_date: cycle.endDate,
      completed_at: cycle.completedAt ?? null,
    };
    const row = known.get(cycle.id);
    if (
      row &&
      row.drive_id === driveId &&
      row.name === values.name &&
      row.start_date === values.start_date &&
      row.end_date === values.end_date &&
      sameInstant(row.completed_at, values.completed_at)
    )
      continue;
    await db
      .insertInto("cycles")
      .values(values)
      .onConflict((oc) => oc.columns(["project_id", "id"]).doUpdateSet(values))
      .execute();
    await change(driveId, "cycle", cycle.id, projectId);
  }
}

/**
 * 09 "Carry-over history": when the ticket's cycle differs from its open
 * stretch, the open stretch gets `left_at = at` and a non-null cycle opens a
 * new one. `at` is the clock `status_history` uses, so burn-up joins agree.
 */
export async function indexCycleStretch(
  db: IndexDb,
  ticketId: string,
  driveId: string,
  cycleId: string | null,
  at: Date,
): Promise<void> {
  const open = await db
    .selectFrom("ticket_cycles")
    .select("cycle_id")
    .where("ticket_id", "=", ticketId)
    .where("left_at", "is", null)
    .executeTakeFirst();
  if ((open?.cycle_id ?? null) === cycleId) return;
  if (open)
    await db
      .updateTable("ticket_cycles")
      .set({ left_at: at })
      .where("ticket_id", "=", ticketId)
      .where("left_at", "is", null)
      .execute();
  if (cycleId !== null)
    await db
      .insertInto("ticket_cycles")
      .values({
        ticket_id: ticketId,
        cycle_id: cycleId,
        drive_id: driveId,
        entered_at: at,
        left_at: null,
      })
      .execute();
}

export type InitiativeState = {
  title: string;
  status: string;
  ownerAddress?: string | null;
  priority: string;
  startDate?: string | null;
  targetDate?: string | null;
  projectIds: string[];
  createdAt: string;
};

/** The initiative's row and its project links, replaced from the state. */
export async function indexInitiative(
  db: IndexDb,
  id: string,
  state: InitiativeState,
  driveId: string,
  workspaceId: string,
  head: number,
): Promise<void> {
  const values = {
    id,
    drive_id: driveId,
    workspace_id: workspaceId,
    title: state.title,
    status: state.status,
    owner: state.ownerAddress?.toLowerCase() ?? null,
    priority: state.priority,
    start_date: state.startDate ?? null,
    target_date: state.targetDate ?? null,
    created_at: state.createdAt,
    head_operation_index: head,
  };
  await db
    .insertInto("initiatives")
    .values(values)
    .onConflict((oc) => oc.column("id").doUpdateSet(values))
    .execute();
  await db
    .deleteFrom("initiative_projects")
    .where("initiative_id", "=", id)
    .execute();
  const projectIds = [...new Set(state.projectIds)];
  if (projectIds.length > 0)
    await db
      .insertInto("initiative_projects")
      .values(
        projectIds.map((projectId) => ({
          initiative_id: id,
          project_id: projectId,
          drive_id: driveId,
        })),
      )
      .execute();
}

export async function deleteInitiativeRows(
  db: IndexDb,
  initiativeId: string,
): Promise<void> {
  await db
    .deleteFrom("initiative_projects")
    .where("initiative_id", "=", initiativeId)
    .execute();
  await db.deleteFrom("initiatives").where("id", "=", initiativeId).execute();
}

export async function deleteProjectCycleRows(
  db: IndexDb,
  projectId: string,
): Promise<void> {
  await db.deleteFrom("cycles").where("project_id", "=", projectId).execute();
}
