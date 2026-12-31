import { describe, expect, it, vi } from "vitest";
import type { FilterSet } from "../../../packages/filters/src/index.js";
import type { BurnupResult } from "./api.js";
import { FakeDashboardsApi } from "./testing/fake-dashboards-api.js";
import {
  TREND_DAYS,
  completedDays,
  sharedBurnup,
  stateSeries,
  trendOf,
  trendSourceOf,
  windowSums,
} from "./trend.js";

const set = (
  match: "all" | "any",
  ...conditions: { field: string; op: string; values: unknown[] }[]
) =>
  ({
    version: 1,
    match,
    conditions: conditions.map((c, i) => ({ id: `c${i}`, ...c })),
  }) as FilterSet;

const open = {
  field: "statusCategory",
  op: "is_not",
  values: ["COMPLETED", "CANCELED"],
};

describe("trendSourceOf", () => {
  it.each([
    ["open issues", set("all", open), { kind: "OPEN" }],
    [
      "open issues in either order",
      set("all", { ...open, values: ["CANCELED", "COMPLETED"] }),
      { kind: "OPEN" },
    ],
    [
      "started issues",
      set("all", { field: "statusCategory", op: "is", values: ["STARTED"] }),
      { kind: "STARTED" },
    ],
    [
      "completed in the last 7 days",
      set("all", { field: "completed", op: "after", values: ["today-7"] }),
      { kind: "COMPLETED", days: 7 },
    ],
    [
      "completed in the last 30 days",
      set("all", { field: "completed", op: "after", values: ["today-30"] }),
      { kind: "COMPLETED", days: 30 },
    ],
  ])("draws %s from history", (_, filters, source) => {
    expect(trendSourceOf(filters)).toEqual(source);
  });

  it.each([
    ["no filters", set("all")],
    ["open matched with any", set("any", open)],
    [
      "overdue: a due date and open",
      set("all", { field: "dueDate", op: "before", values: ["today"] }, open),
    ],
    [
      "open with one category missing",
      set("all", { ...open, values: ["COMPLETED"] }),
    ],
    [
      "started and unstarted",
      set("all", {
        field: "statusCategory",
        op: "is",
        values: ["STARTED", "UNSTARTED"],
      }),
    ],
    [
      "completed over 31 days",
      set("all", { field: "completed", op: "after", values: ["today-31"] }),
    ],
    [
      "completed after a fixed date",
      set("all", { field: "completed", op: "after", values: ["2026-12-01"] }),
    ],
    [
      "a priority",
      set("all", { field: "priority", op: "is", values: ["HIGH"] }),
    ],
  ])("has no trend for %s", (_, filters) => {
    expect(trendSourceOf(filters)).toBeNull();
  });
});

const day = (scope: number, started: number, completed: number) => ({
  date: "",
  scope,
  started,
  completed,
});

describe("trendOf", () => {
  it("open: scope − completed, compared with 7 days earlier", () => {
    const days = Array.from({ length: 40 }, (_, i) => day(10 + i, 0, i % 3));
    const last = days.at(-1)!;
    const trend = trendOf(
      { kind: "OPEN" },
      stateSeries({ kind: "OPEN" }, days),
      last.scope - last.completed,
    );
    expect(trend?.points).toHaveLength(30);
    expect(trend?.points.at(-1)).toBe(last.scope - last.completed);
    const week = days[days.length - 8];
    expect(trend?.delta).toBe(
      last.scope - last.completed - (week.scope - week.completed),
    );
    expect(trend?.lookback).toBe(7);
  });

  it("started: started − completed", () => {
    const days = Array.from({ length: 30 }, (_, i) => day(50, 5 + i, 2));
    expect(
      trendOf({ kind: "STARTED" }, stateSeries({ kind: "STARTED" }, days), 32)
        ?.delta,
    ).toBe(7);
  });

  it("completed in N days: each window's completions, compared with the window before", () => {
    const completed = [0, 0, 0, 0, 0, 0, 3, 0, 0, 0, 0, 0, 0, 4];
    const series = windowSums(completed, 7);
    expect(series).toEqual([3, 3, 3, 3, 3, 3, 3, 4]);
    const trend = trendOf({ kind: "COMPLETED", days: 7 }, series, 4);
    expect(trend?.delta).toBe(1);
    expect(trend?.lookback).toBe(7);
  });

  it("asks for two windows of days, or 30 points of one", () => {
    expect(completedDays(7)).toBe(36);
    expect(completedDays(30)).toBe(60);
    expect(
      windowSums(new Array<number>(completedDays(7)).fill(1), 7),
    ).toHaveLength(30);
  });

  it("is null when the series' last point disagrees with the tile", () => {
    expect(
      trendOf({ kind: "OPEN" }, new Array<number>(30).fill(10), 11),
    ).toBeNull();
  });

  it("is null when the series is shorter than the lookback", () => {
    expect(trendOf({ kind: "OPEN" }, [10, 10, 10, 10, 10], 10)).toBeNull();
    expect(trendOf({ kind: "OPEN" }, [], 0)).toBeNull();
    expect(
      trendOf(
        { kind: "COMPLETED", days: 7 },
        windowSums([1, 1, 1, 1, 1, 1, 1], 7),
        7,
      ),
    ).toBeNull();
  });
});

describe("sharedBurnup", () => {
  const input = {
    query: { workspaceId: "w", today: "2026-12-04", timeZone: "UTC" },
    source: { kind: "ALL" as const },
    measure: "COUNT" as const,
    days: TREND_DAYS,
    forecastWeeks: 1,
  };

  it("asks once while the same request runs, and again once it settled", async () => {
    const api = new FakeDashboardsApi();
    const spy = vi.spyOn(api, "burnup");
    const [a, b] = await Promise.all([
      sharedBurnup(api, input),
      sharedBurnup(api, input),
    ]);
    expect(a).toBe(b);
    expect(spy).toHaveBeenCalledTimes(1);
    await sharedBurnup(api, input);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it("asks again after a failure", async () => {
    const api = new FakeDashboardsApi();
    api.failNext = "NETWORK";
    await expect(sharedBurnup(api, input)).rejects.toThrow("NETWORK");
    const result: BurnupResult = await sharedBurnup(api, input);
    expect(result.days).toEqual([]);
  });
});
