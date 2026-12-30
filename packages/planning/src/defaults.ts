/**
 * What the New cycle dialog fills in so a cycle can be created without
 * typing (09 "Create and edit").
 */
import {
  DAY_MS,
  dayMs,
  occupiedEnd,
  utcDay,
  type CycleDates,
} from "./cycles.js";

export function addDays(day: string, days: number): string {
  return utcDay(new Date(dayMs(day) + days * DAY_MS));
}

/** Days from `from` to `to`, negative when `to` is earlier. */
export const daysBetween = (from: string, to: string) =>
  Math.round((dayMs(to) - dayMs(from)) / DAY_MS);

/** The first Monday strictly after `day`. */
function nextMonday(day: string): string {
  const weekday = new Date(dayMs(day)).getUTCDay();
  return addDays(day, (8 - weekday) % 7 || 7);
}

/** "Sprint 12" becomes "Sprint 13"; without a trailing number it is "Cycle n". */
export function nextCycleName(
  cycles: readonly (CycleDates & { name: string })[],
): string {
  const last = cycles.reduce<(typeof cycles)[number] | undefined>(
    (best, cycle) =>
      !best || cycle.startDate >= best.startDate ? cycle : best,
    undefined,
  );
  const trailing = last && /^(.*?)(\d+)\s*$/.exec(last.name);
  if (!trailing) return `Cycle ${cycles.length + 1}`;
  return `${trailing[1]}${Number(trailing[2]) + 1}`;
}

/** The day after the last occupied end when it is today or later, else the next Monday. */
export function nextCycleStart(
  cycles: readonly CycleDates[],
  today: string,
): string {
  const lastEnd = cycles
    .map(occupiedEnd)
    .reduce<string | undefined>(
      (best, end) => (best === undefined || end > best ? end : best),
      undefined,
    );
  return lastEnd !== undefined && lastEnd >= today
    ? addDays(lastEnd, 1)
    : nextMonday(today);
}

/** A cycle's span in whole weeks when it is a multiple of 7 days, else in days. */
export function cycleLength(
  startDate: string,
  endDate: string,
): { unit: "weeks" | "days"; count: number } {
  const days = daysBetween(startDate, endDate) + 1;
  return days % 7 === 0
    ? { unit: "weeks", count: days / 7 }
    : { unit: "days", count: days };
}

export function lengthLabel(startDate: string, endDate: string): string {
  const { unit, count } = cycleLength(startDate, endDate);
  const noun = unit === "weeks" ? "week" : "day";
  return `${count} ${noun}${count === 1 ? "" : "s"}`;
}
