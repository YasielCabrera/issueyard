// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { BurnupResult } from "./api.js";
import { BurnupFigure } from "./burnup-chart.js";
import { t } from "../../strings/index.js";

afterEach(cleanup);

const result: BurnupResult = {
  measure: "COUNT",
  days: [
    { date: "2026-03-02", scope: 10, started: 2, completed: 0 },
    { date: "2026-03-03", scope: 10, started: 4, completed: 1 },
    { date: "2026-03-04", scope: 12, started: 6, completed: 3 },
  ],
  unestimated: 0,
  endDate: "2026-03-15",
  forecast: {
    velocity: 1,
    growth: 0.5,
    projected: "2026-03-12",
    optimistic: "2026-03-10",
    pessimistic: "2026-03-16",
  },
  noForecast: null,
};

const mark = (name: string) =>
  document.querySelector(`[data-series="${name}"]`)!;

describe("the burn-up figure", () => {
  // AC 12-17
  it("draws each series with the weight, dash and token of the chart table", () => {
    render(<BurnupFigure result={result} forecast="RANGE" capFuture={false} />);
    expect(mark("scope").getAttribute("stroke-width")).toBe("1.5");
    expect(mark("scope").getAttribute("class")).toContain(
      "stroke-muted-foreground",
    );
    expect(mark("started").getAttribute("stroke-width")).toBe("1.5");
    expect(mark("started").getAttribute("class")).toContain("stroke-chart-2");
    expect(mark("started-area").getAttribute("class")).toContain(
      "fill-chart-2/15",
    );
    expect(mark("completed").getAttribute("stroke-width")).toBe("2");
    expect(mark("completed").getAttribute("class")).toContain(
      "stroke-foreground",
    );
    expect(mark("completed-area").getAttribute("class")).toContain(
      "fill-foreground/12",
    );
    expect(mark("projection").getAttribute("stroke-width")).toBe("1.5");
    expect(mark("projection").getAttribute("stroke-dasharray")).toBe("4 4");
    expect(mark("projection").getAttribute("class")).toContain(
      "stroke-foreground/60",
    );
    expect(mark("range").getAttribute("class")).toContain("fill-foreground/8");
    expect(mark("today").getAttribute("stroke-width")).toBe("1");
    expect(mark("today").getAttribute("class")).toContain("stroke-primary");
    expect(mark("end").querySelector("line")!.getAttribute("class")).toContain(
      "stroke-border",
    );
  });

  // AC 12-17
  it("uses theme tokens only, so both themes recolor it without a redraw", () => {
    render(<BurnupFigure result={result} forecast="RANGE" capFuture={false} />);
    const svg = screen.getByRole("img", { name: t("dashboards.burnup.label") });
    expect(svg.outerHTML).not.toMatch(/#[0-9a-f]{3,6}|rgb\(|oklch\(|hsl\(/i);
  });

  it("draws no range band for a plain line forecast", () => {
    render(<BurnupFigure result={result} forecast="LINE" capFuture={false} />);
    expect(document.querySelector('[data-series="range"]')).toBeNull();
    expect(mark("projection")).toBeTruthy();
  });

  it("captions a projection after the end date with the off-track dot", () => {
    render(
      <BurnupFigure
        result={{ ...result, endDate: "2026-03-09" }}
        forecast="RANGE"
        capFuture={false}
      />,
    );
    expect(
      screen.getByText(
        t("dashboards.burnup.late", { date: "Mar 12", days: 3 }),
      ),
    ).toBeTruthy();
    expect(screen.getByTestId("burnup-dot").className).toContain(
      "bg-health-off-track",
    );
  });

  it("captions an on-pace projection with the on-track dot", () => {
    render(<BurnupFigure result={result} forecast="RANGE" capFuture={false} />);
    expect(
      screen.getByText(t("dashboards.burnup.onPace", { date: "Mar 12" })),
    ).toBeTruthy();
    expect(screen.getByTestId("burnup-dot").className).toContain(
      "bg-health-on-track",
    );
  });

  it("says so instead of drawing a projection when there is none", () => {
    render(
      <BurnupFigure
        result={{ ...result, forecast: null, noForecast: "NO_COMPLETIONS" }}
        forecast="RANGE"
        capFuture={false}
      />,
    );
    expect(screen.getByText(t("dashboards.burnup.noCompletions"))).toBeTruthy();
    expect(document.querySelector('[data-series="projection"]')).toBeNull();
  });

  it("says how many tickets count as 0 points", () => {
    render(
      <BurnupFigure
        result={{ ...result, unestimated: 2 }}
        forecast="RANGE"
        capFuture={false}
      />,
    );
    expect(
      screen.getByText(t("dashboards.burnup.unestimated", { count: 2 })),
    ).toBeTruthy();
  });

  describe("the day axis of an initiative or all-tickets chart", () => {
    const attr = (name: string, key: string) =>
      Number(mark(name).getAttribute(key));
    const RIGHT = 600 - 12;

    it("ends at the projected date, not the pessimistic one", () => {
      const days = Array.from({ length: 10 }, (_, index) => ({
        date: `2026-03-${String(index + 2).padStart(2, "0")}`,
        scope: 12,
        started: 4,
        completed: index,
      }));
      render(
        <BurnupFigure
          result={{
            ...result,
            days,
            endDate: null,
            forecast: {
              velocity: 1,
              growth: 0,
              projected: "2026-03-20",
              optimistic: "2026-03-15",
              pessimistic: "2026-03-30",
            },
          }}
          forecast="LINE"
          capFuture
        />,
      );
      expect(attr("projection", "x2")).toBe(RIGHT);
    });

    it("cuts the projection line where it meets the capped axis end", () => {
      render(
        <BurnupFigure
          result={{
            ...result,
            endDate: null,
            forecast: {
              velocity: 0.1,
              growth: 0.5,
              projected: "2026-03-30",
              optimistic: "2026-03-20",
              pessimistic: "2026-04-10",
            },
          }}
          forecast="LINE"
          capFuture
        />,
      );
      // 3 days of history cap the axis at Mar 4 + 6 days; the line is cut
      // there, partway along the climb to the projected date.
      expect(attr("projection", "x2")).toBe(RIGHT);
      const reach = 26;
      const value = 3 + (6 / reach) * (12 + 0.5 * reach - 3);
      const peak = Math.max(12, value, 3 + (6 / 37) * (12 + 0.5 * 37 - 3));
      expect(attr("projection", "y2")).toBeCloseTo(
        280 - 24 - (value / (peak * 1.1)) * (280 - 12 - 24),
        5,
      );
    });
  });
});
