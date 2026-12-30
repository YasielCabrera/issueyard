// @vitest-environment happy-dom
// 06 "Calendar": a `byWeek` calendar shows week columns, split into day
// sections only while `splitByDay` is on.
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { CalendarLayout } from "../../ui/screens/views/calendar.js";
import type { CalendarDisplay } from "../../ui/screens/views/model/display.js";
import type { ViewsWorkspace } from "../../ui/screens/views/model/workspace.js";

afterEach(cleanup);

const display = (splitByDay: boolean): CalendarDisplay => ({
  mode: "byWeek",
  days: 7,
  weeks: 2,
  splitByDay,
  showUnscheduled: false,
  dateField: "dueDate",
});

function show(splitByDay: boolean) {
  render(
    <CalendarLayout
      rows={[]}
      unscheduled={[]}
      moreUnscheduled={false}
      truncated={false}
      data={{} as ViewsWorkspace}
      display={display(splitByDay)}
      weekStart={1}
      anchor="2026-12-02"
      today="2026-12-02"
      canEdit={false}
      onDates={() => undefined}
      onOpen={() => undefined}
      onNewIssue={() => undefined}
      onAnchor={() => undefined}
      onShowUnscheduled={() => undefined}
      onMoreUnscheduled={() => undefined}
    />,
  );
}

const count = (prefix: string) =>
  screen.queryAllByTestId((id) => id.startsWith(prefix)).length;

describe("calendar byWeek", () => {
  it("splits each week into its days while splitByDay is on", () => {
    show(true);
    expect(count("calendar-day-")).toBe(14);
    expect(count("calendar-week-")).toBe(0);
  });

  it("keeps one section per week while splitByDay is off", () => {
    show(false);
    expect(count("calendar-day-")).toBe(0);
    expect(count("calendar-week-")).toBe(2);
  });
});
