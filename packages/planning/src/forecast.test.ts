import { describe, expect, it } from "vitest";
import { forecast } from "./forecast.js";

const row = (day: string, scope: number, completed: number) => ({
  day,
  scope,
  started: completed,
  completed,
});

describe("forecast", () => {
  it("drops windows that lie wholly before the start", () => {
    const days = [row("2026-03-02", 4, 0), row("2026-03-03", 4, 2)];
    const options = { start: "2026-03-02", today: "2026-03-03" };
    expect(forecast(days, { ...options, weeks: 8 })).toEqual(
      forecast(days, { ...options, weeks: 1 }),
    );
  });

  it("handles an empty series", () => {
    const result = forecast([], {
      start: "2026-03-02",
      today: "2026-03-02",
      weeks: 4,
    });
    expect(result.none).toBe("NOTHING_LEFT");
  });

  describe("with work finished before the start", () => {
    const days = (start: string, count: number, done: number, scope: number) =>
      Array.from({ length: count }, (_, index) => {
        const day = new Date(Date.parse(start) + index * 86_400_000)
          .toISOString()
          .slice(0, 10);
        return row(day, scope + index, done + Math.floor(index / 3));
      });

    it("counts only the window's own completions on ALL over 30 days", () => {
      const series = days("2026-03-01", 30, 1_000, 1_010);
      const options = {
        start: "2026-03-01",
        today: "2026-03-30",
        baseline: { scope: 1_010, completed: 1_000 },
      };
      const four = forecast(series, { ...options, weeks: 4 });
      const eight = forecast(series, { ...options, weeks: 8 });
      expect(four.velocity).toBeCloseTo(1 / 3, 1);
      expect(eight.velocity).toBeCloseTo(1 / 3, 1);
      expect(Math.abs(four.velocity - eight.velocity)).toBeLessThan(0.1);
    });

    it("takes an initiative's earlier work as the baseline, not as completions", () => {
      const series = days("2026-03-21", 10, 20, 40);
      const result = forecast(series, {
        start: "2026-03-21",
        today: "2026-03-30",
        weeks: 4,
        baseline: { scope: 40, completed: 20 },
      });
      expect(result.velocity).toBeLessThan(1);
      expect(result.velocity).toBeGreaterThan(0.2);
    });

    it("uses the first day's scope and no completions when nothing exists before it", () => {
      const series = [row("2026-03-02", 10, 0), row("2026-03-03", 10, 1)];
      const options = { start: "2026-03-02", today: "2026-03-03", weeks: 4 };
      expect(forecast(series, { ...options, baseline: null })).toEqual(
        forecast(series, options),
      );
    });
  });
});
