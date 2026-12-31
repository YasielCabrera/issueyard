/**
 * Cycle date rules shared by the reducers, the index subgraph and Connect
 * (09 "Derived state", "Carry-over history"). Days are UTC `YYYY-MM-DD`
 * strings, so comparing two of them as text compares the days.
 */

export type CycleDates = {
  startDate: string;
  endDate: string;
  completedAt?: string | null;
};

export type CycleState = "UPCOMING" | "ACTIVE" | "COMPLETED";

export const DAY_MS = 86_400_000;

/** Midnight UTC of `day`. */
export const dayMs = (day: string) => Date.parse(`${day}T00:00:00.000Z`);

/** The UTC calendar day of a moment. */
export function utcDay(at: string | Date): string {
  return new Date(at).toISOString().slice(0, 10);
}

/** 09 "Derived state": completed, upcoming or active on `today`. */
export function cycleState(cycle: CycleDates, today: string): CycleState {
  if (cycle.completedAt != null || today > cycle.endDate) return "COMPLETED";
  return today < cycle.startDate ? "UPCOMING" : "ACTIVE";
}

/**
 * The last day a cycle occupies: the day before the UTC date of
 * `completedAt` when it was finished early, else `endDate`. A cycle finished
 * on its first day occupies nothing, so the result can precede `startDate`.
 */
export function occupiedEnd(cycle: CycleDates): string {
  if (cycle.completedAt == null) return cycle.endDate;
  return utcDay(new Date(dayMs(utcDay(cycle.completedAt)) - DAY_MS));
}

/**
 * The one moment a cycle ends (09 "Carry-over history"): `completedAt`, else
 * 24:00 UTC on `endDate`.
 */
export function cycleEndMoment(cycle: CycleDates): Date {
  if (cycle.completedAt != null) return new Date(cycle.completedAt);
  return new Date(dayMs(cycle.endDate) + DAY_MS);
}

/** Two cycles of one project may not occupy the same day. */
export function overlaps(a: CycleDates, b: CycleDates): boolean {
  const aEnd = occupiedEnd(a);
  const bEnd = occupiedEnd(b);
  if (aEnd < a.startDate || bEnd < b.startDate) return false;
  return a.startDate <= bEnd && b.startDate <= aEnd;
}
