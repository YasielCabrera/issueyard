import {
  addDays,
  cycleState,
  utcDay,
  type CycleState,
} from "../../../packages/planning/src/index.js";
import type { ProjectDocument } from "../../lib/workspace.js";
import type { Progress } from "./api.js";

export { addDays, utcDay, type CycleState };

export type ProjectCycle = ProjectDocument["state"]["global"]["cycles"][number];

/** A cycle's dates as the shared rules take them; the model types its date scalars as nullable. */
export const datesOf = (cycle: ProjectCycle) => ({
  startDate: cycle.startDate ?? "",
  endDate: cycle.endDate ?? "",
  completedAt: cycle.completedAt ?? null,
});

/** Connect's own UTC date decides what it renders from the project document (09 "Which clock gives today"). */
export const stateIn = (cycle: ProjectCycle, today: string): CycleState =>
  cycleState(datesOf(cycle), today);

/** Active first, then upcoming oldest first, then completed newest first. */
export function orderedCycles(
  cycles: readonly ProjectCycle[],
  today: string,
): ProjectCycle[] {
  const rank = { ACTIVE: 0, UPCOMING: 1, COMPLETED: 2 } as const;
  return [...cycles].sort((a, b) => {
    const [sa, sb] = [stateIn(a, today), stateIn(b, today)];
    if (sa !== sb) return rank[sa] - rank[sb];
    const order = (a.startDate ?? "").localeCompare(b.startDate ?? "");
    return sa === "COMPLETED" ? -order : order;
  });
}

/** Cycles a ticket can be put in: active and upcoming (09 "Cycles on tickets and in views"). */
export const offeredCycles = (cycles: readonly ProjectCycle[], today: string) =>
  orderedCycles(cycles, today).filter(
    (cycle) => stateIn(cycle, today) !== "COMPLETED",
  );

/** `completed / (total − canceled)`, rounded, 0 when nothing counts (09 "Cycle detail"). */
export function percent(progress: Progress, points = false): number {
  const total = points ? progress.totalPoints : progress.total;
  const canceled = points ? progress.canceledPoints : progress.canceled;
  const completed = points ? progress.completedPoints : progress.completed;
  const denominator = total - canceled;
  return denominator > 0 ? Math.round((completed / denominator) * 100) : 0;
}

export const dayDiff = (from: string, to: string) =>
  Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) /
      86_400_000,
  );

/** The errors a cycle operation can answer with, as the dialog words them. */
export const CYCLE_ERRORS = [
  "NameInvalid",
  "GoalTooLong",
  "InvalidCycleRange",
  "CycleOverlap",
  "CycleDatesLocked",
] as const;
