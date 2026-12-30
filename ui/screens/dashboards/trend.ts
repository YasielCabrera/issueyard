// A stat tile's trend (11 "Widget catalog", issue_count): the index keeps
// history only for status category and creation, so a tile gets a delta and
// a sparkline only when its filters are one condition that history answers
// exactly: `burnup` ALL for open and started, `throughputDays` for completed.
import type { FilterSet } from "../../../packages/filters/src/index.js";
import type { BurnupResult, DashboardsApi } from "./api.js";

export type TrendSource =
  | { kind: "OPEN" }
  | { kind: "STARTED" }
  | { kind: "COMPLETED"; days: number };

/** Points in a tile's sparkline. */
export const TREND_POINTS = 30;
/** The days a state tile asks `burnup` for: 30 points, the week its delta looks back, and one. */
export const TREND_DAYS = TREND_POINTS + 7 + 1;
/** The days a completed-in-`window` tile asks `throughputDays` for: two windows, or 30 points of one. */
export const completedDays = (window: number) =>
  Math.max(2 * window, TREND_POINTS + window - 1);

const sameSet = (values: readonly unknown[], expected: readonly string[]) =>
  values.length === expected.length &&
  expected.every((value) => values.includes(value));

/** The series a tile's filters can be drawn from, or null when no series matches them exactly. */
export function trendSourceOf(filters: FilterSet): TrendSource | null {
  if (filters.conditions.length !== 1) return null;
  const [condition] = filters.conditions;
  if (
    filters.match === "all" &&
    condition.field === "statusCategory" &&
    condition.op === "is_not" &&
    sameSet(condition.values, ["COMPLETED", "CANCELED"])
  )
    return { kind: "OPEN" };
  if (
    condition.field === "statusCategory" &&
    condition.op === "is" &&
    sameSet(condition.values, ["STARTED"])
  )
    return { kind: "STARTED" };
  if (
    condition.field === "completed" &&
    condition.op === "after" &&
    condition.values.length === 1
  ) {
    const days = Number(/^today-(\d+)$/.exec(condition.values[0])?.[1]);
    if (Number.isInteger(days) && days >= 1 && days <= 30)
      return { kind: "COMPLETED", days };
  }
  return null;
}

export type Trend = {
  points: number[];
  delta: number;
  /** Days the delta looks back: 7 for a week, else the tile's own window. */
  lookback: number;
  source: TrendSource;
};

/** Open or started issues at the end of each `burnup` day. */
export const stateSeries = (
  source: Exclude<TrendSource, { kind: "COMPLETED" }>,
  days: BurnupResult["days"],
) =>
  days.map((day) =>
    source.kind === "OPEN"
      ? day.scope - day.completed
      : day.started - day.completed,
  );

/**
 * Completions in the `window` days ending on each day, from the completions
 * of each day. A completion counts on the day the issue was last completed,
 * as the `completed` filter reads it, so a reopened issue leaves every window.
 */
export const windowSums = (completed: readonly number[], window: number) =>
  completed
    .slice(window - 1)
    .map((_, i) =>
      completed.slice(i, i + window).reduce((sum, n) => sum + n, 0),
    );

/**
 * A tile's sparkline points and delta from its series, or null when the
 * series is too short or its last point isn't the tile's own value.
 */
export function trendOf(
  source: TrendSource,
  series: readonly number[],
  value: number,
): Trend | null {
  const lookback = source.kind === "COMPLETED" ? source.days : 7;
  if (series.length < lookback + 1 || series.at(-1) !== value) return null;
  return {
    points: series.slice(-TREND_POINTS),
    delta: value - series[series.length - 1 - lookback],
    lookback,
    source,
  };
}

const inFlight = new WeakMap<
  DashboardsApi,
  Map<string, Promise<BurnupResult>>
>();

/** `api.burnup`, shared by every caller that asks the same while the first ask is still running. */
export function sharedBurnup(
  api: DashboardsApi,
  input: Parameters<DashboardsApi["burnup"]>[0],
): Promise<BurnupResult> {
  let pending = inFlight.get(api);
  if (!pending) {
    pending = new Map();
    inFlight.set(api, pending);
  }
  const key = JSON.stringify(input);
  const running = pending.get(key);
  if (running) return running;
  const request = api.burnup(input).finally(() => pending.delete(key));
  pending.set(key, request);
  return request;
}
