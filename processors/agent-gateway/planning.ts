/**
 * The `cycle` and `initiative` parameters of the ticket tools and the cycle
 * lines of `tl_project_get` (10 "References", "Tickets"; 09).
 */
import {
  cycleState,
  type CycleState,
} from "../../packages/planning/src/index.js";
import { serverToday } from "../shared/index.js";
import { denied, toolError, type ToolError } from "./errors.js";
import type { Indexes, ProjectRecord } from "./world.js";

type CycleEntry = ProjectRecord["cycles"][number];

export const cycleStateOf = (
  cycle: CycleEntry,
  today: string = serverToday(),
): CycleState =>
  cycleState(
    {
      startDate: cycle.startDate ?? "",
      endDate: cycle.endDate ?? "",
      completedAt: cycle.completedAt ?? null,
    },
    today,
  );

/** A cycle id, or a name in the project, case-insensitive, when exactly one cycle has it. */
export function resolveCycle(
  project: ProjectRecord,
  ref: string,
): CycleEntry | ToolError {
  const byId = project.cycles.find((cycle) => cycle.id === ref);
  if (byId) return byId;
  const lower = ref.trim().toLowerCase();
  const named = project.cycles.filter(
    (cycle) => cycle.name.toLowerCase() === lower,
  );
  if (named.length === 1) return named[0];
  if (named.length > 1)
    return toolError("ambiguous_reference", {
      candidates: named.map((cycle) => ({ ref: cycle.id, title: cycle.name })),
    });
  return toolError("NOT_FOUND", { kind: "cycle", ref });
}

/** The cycles of the projects that are active on the server's date. */
export async function activeCycles(
  index: Indexes,
  projectIds: readonly string[],
  today: string = serverToday(),
) {
  return index
    .selectFrom("cycles")
    .select(["project_id", "id"])
    .where("project_id", "in", [...projectIds])
    .where("completed_at", "is", null)
    .where("start_date", "<=", today)
    .where("end_date", ">=", today)
    .execute();
}

/** An initiative of the workspace, by id. */
export async function resolveInitiative(
  index: Indexes,
  workspaceId: string,
  ref: string,
): Promise<{ id: string; title: string } | ToolError> {
  const row = await index
    .selectFrom("initiatives")
    .select(["id", "title"])
    .where("workspace_id", "=", workspaceId)
    .where("id", "=", ref)
    .executeTakeFirst();
  return row ?? toolError("NOT_FOUND", { kind: "initiative", ref });
}

/** Agents don't manage initiatives (09 "Access"), so an initiative must already link the ticket's project. */
export async function resolveLinkedInitiative(
  index: Indexes,
  workspaceId: string,
  ref: string,
  projectId: string,
): Promise<{ id: string; title: string } | ToolError> {
  const initiative = await resolveInitiative(index, workspaceId, ref);
  if ("code" in initiative) return initiative;
  const link = await index
    .selectFrom("initiative_projects")
    .select("initiative_id")
    .where("initiative_id", "=", initiative.id)
    .where("project_id", "=", projectId)
    .executeTakeFirst();
  return link
    ? initiative
    : denied(
        "initiative_not_linked",
        `The initiative "${initiative.title}" doesn't include this ticket's project, and agents can't link projects to initiatives. Ask a member to link it in the app, or pick another initiative.`,
        { kind: "initiative", ref },
      );
}

/** The ticket's cycle and initiative as a summary shows them; a reference that matches nothing is left out. */
export async function planningOf(
  index: Indexes,
  workspaceId: string,
  project: ProjectRecord,
  state: { cycleId?: string | null; initiativeId?: string | null },
) {
  const cycle = project.cycles.find((entry) => entry.id === state.cycleId);
  const initiative = state.initiativeId
    ? await index
        .selectFrom("initiatives")
        .select(["id", "title"])
        .where("workspace_id", "=", workspaceId)
        .where("id", "=", state.initiativeId)
        .executeTakeFirst()
    : undefined;
  return {
    ...(cycle ? { cycle: { id: cycle.id, name: cycle.name } } : {}),
    ...(initiative
      ? { initiative: { id: initiative.id, title: initiative.title } }
      : {}),
  };
}

/** The current and upcoming cycles of `tl_project_get`, earliest first. */
export function cycleLines(project: ProjectRecord) {
  const today = serverToday();
  return project.cycles
    .map((cycle) => ({ cycle, state: cycleStateOf(cycle, today) }))
    .filter(({ state }) => state !== "COMPLETED")
    .sort((a, b) =>
      (a.cycle.startDate ?? "").localeCompare(b.cycle.startDate ?? ""),
    )
    .map(({ cycle, state }) => ({
      id: cycle.id,
      name: cycle.name,
      startDate: cycle.startDate ?? "",
      endDate: cycle.endDate ?? "",
      state: state.toLowerCase(),
    }));
}
