/**
 * The burn-up forecast (11 "Widget catalog", burnup). Days are UTC
 * `YYYY-MM-DD` strings.
 */
import { DAY_MS } from "./cycles.js";

export type BurnupDayInput = {
  day: string;
  scope: number;
  started: number;
  completed: number;
};

export type ForecastResult = {
  velocity: number;
  growth: number;
  daysToGo: number | null;
  projected: string | null;
  optimistic: string | null;
  pessimistic: string | null;
  none: "NO_COMPLETIONS" | "NOTHING_LEFT" | null;
};

const WINDOW_DAYS = 7;
const OPTIMISTIC = 0.6;
const PESSIMISTIC = 1.4;
const EPSILON = 1e-9;

export const dayNumber = (day: string) => Math.floor(Date.parse(day) / DAY_MS);
export const dayText = (number: number) =>
  new Date(number * DAY_MS).toISOString().slice(0, 10);

/**
 * Forecasts completion from trailing 7-day windows that end `today`, newest
 * first and at most `weeks` of them. A window is clipped at `start`, and one
 * wholly before `start` is dropped. A window's change is the value at the end
 * of its last day minus the value at the end of the day before it; before the
 * first of `days`, the `baseline` (the real value at the end of the day before
 * `start`) stands in. With no `baseline` the first day's scope is taken as the
 * opening scope (not growth) and completed as 0. Window rates are weighted n (newest)
 * down to 1. Projected dates round the days to go up to whole days.
 */
export function forecast(
  days: BurnupDayInput[],
  options: {
    start: string;
    today: string;
    weeks: number;
    baseline?: { scope: number; completed: number } | null;
  },
): ForecastResult {
  const sorted = [...days].sort((a, b) => a.day.localeCompare(b.day));
  const first = sorted[0];
  const valueAt = (number: number) => {
    const text = dayText(number);
    let found: BurnupDayInput | undefined;
    for (const row of sorted) {
      if (row.day > text) break;
      found = row;
    }
    return (
      found ?? options.baseline ?? { scope: first?.scope ?? 0, completed: 0 }
    );
  };

  const today = dayNumber(options.today);
  const start = dayNumber(options.start);
  const now = valueAt(today);
  const remaining = now.scope - now.completed;

  const windows: { completionRate: number; scopeRate: number }[] = [];
  for (let index = 0; index < options.weeks; index += 1) {
    const end = today - index * WINDOW_DAYS;
    const from = Math.max(end - WINDOW_DAYS + 1, start);
    if (end < start) break;
    const length = end - from + 1;
    const before = valueAt(from - 1);
    const after = valueAt(end);
    windows.push({
      completionRate: (after.completed - before.completed) / length,
      scopeRate: (after.scope - before.scope) / length,
    });
  }

  const weights = windows.map((_, index) => windows.length - index);
  const weighted = (pick: (window: (typeof windows)[number]) => number) =>
    weights.reduce(
      (sum, weight, index) => sum + weight * pick(windows[index]),
      0,
    ) / (weights.reduce((sum, weight) => sum + weight, 0) || 1);
  const velocity = weighted((window) => window.completionRate);
  const growth = Math.max(
    0,
    weighted((window) => window.scopeRate),
  );

  const none =
    remaining <= 0 ? "NOTHING_LEFT" : velocity <= 0 ? "NO_COMPLETIONS" : null;
  if (none !== null) {
    return {
      velocity,
      growth,
      daysToGo: null,
      projected: null,
      optimistic: null,
      pessimistic: null,
      none,
    };
  }
  const extra = (growth * remaining) / velocity;
  const daysToGo = (remaining + extra) / velocity;
  const date = (factor: number) =>
    dayText(today + Math.ceil(daysToGo * factor - EPSILON));
  return {
    velocity,
    growth,
    daysToGo,
    projected: date(1),
    optimistic: date(OPTIMISTIC),
    pessimistic: date(PESSIMISTIC),
    none: null,
  };
}
