import { overlaps } from "../../../packages/planning/src/index.js";
import { addDays } from "./model.js";
import type { CycleState } from "./model.js";

export type Drag = "move" | "start" | "end";

type Dated = {
  startDate: string;
  endDate: string;
  completedAt?: string | null;
};

/**
 * The dates a drag of `days` whole days gives a cycle, or null when its state
 * forbids it: upcoming bars move and resize freely, an active bar only moves
 * its end edge to today or later, completed bars are fixed (09 "Cycles list").
 */
export function dragged(
  cycle: Dated,
  state: CycleState,
  mode: Drag,
  days: number,
  today: string,
): { startDate: string; endDate: string } | null {
  if (state === "COMPLETED" || days === 0) return null;
  if (state === "ACTIVE" && mode !== "end") return null;
  const startDate =
    mode === "end" ? cycle.startDate : addDays(cycle.startDate, days);
  const endDate =
    mode === "start" ? cycle.endDate : addDays(cycle.endDate, days);
  if (endDate < startDate) return null;
  if (state === "ACTIVE" && endDate < today) return null;
  return { startDate, endDate };
}

/** Whether the dragged dates would share a day with another cycle of the project. */
export function collides(
  others: readonly Dated[],
  moved: { startDate: string; endDate: string },
): boolean {
  return others.some((other) => overlaps(other, moved));
}
