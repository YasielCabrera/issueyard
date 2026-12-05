// The date arithmetic of dragging on the timeline and the calendar (06
// "Timeline", "Calendar"): whole days, and each drop is one `SET_DATES`.
import { addDays } from "../../../../packages/planning/src/index.js";

export type Dates = { startDate: string | null; dueDate: string | null };
export type DateField = "startDate" | "dueDate";

const DAY_MS = 86_400_000;
export const daysBetween = (from: string, to: string) =>
  Math.round(
    (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS,
  );

const shift = (day: string | null, days: number) =>
  day === null ? null : addDays(day, days);

/** Dragging a bar or a diamond: every date it has moves by the same number of days. */
export function moveBar(dates: Dates, days: number): Dates | null {
  if (days === 0 || (!dates.startDate && !dates.dueDate)) return null;
  return {
    startDate: shift(dates.startDate, days),
    dueDate: shift(dates.dueDate, days),
  };
}

/** Dragging one edge changes that date only, and it can't cross the other. */
export function dragEdge(
  dates: Dates,
  edge: DateField,
  days: number,
): Dates | null {
  if (days === 0 || !dates.startDate || !dates.dueDate) return null;
  const next = shift(dates[edge], days)!;
  if (edge === "startDate" && next > dates.dueDate) return null;
  if (edge === "dueDate" && next < dates.startDate) return null;
  return { ...dates, [edge]: next };
}

/**
 * Dropping a ticket on a calendar day: `dateField` becomes that day, and the
 * other date shifts with it so a start-to-due duration stays.
 */
export function dropOnDay(
  dates: Dates,
  dateField: DateField,
  day: string,
): Dates | null {
  const current = dates[dateField];
  if (current === day) return null;
  if (current === null) return { ...dates, [dateField]: day };
  return moveBar(dates, daysBetween(current, day));
}

/** Dropping on Unscheduled clears `dateField` and nothing else. */
export function dropOnUnscheduled(
  dates: Dates,
  dateField: DateField,
): Dates | null {
  return dates[dateField] === null ? null : { ...dates, [dateField]: null };
}

/** Dragging across an empty timeline track sets both dates, in order. */
export function paintDates(from: string, to: string): Dates {
  return from <= to
    ? { startDate: from, dueDate: to }
    : { startDate: to, dueDate: from };
}
