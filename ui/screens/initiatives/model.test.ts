import { describe, expect, it } from "vitest";
import {
  countOf,
  healthInputs,
  isOffered,
  openingTab,
  orderedTabs,
  progressPercent,
  tabStatuses,
  targetOverdue,
} from "./model.js";
import { initiativeRow, progress } from "./testing/fake-initiatives-api.js";

const counts = (active: number, planned: number, proposed: number) => [
  { status: "PROPOSED" as const, count: proposed },
  { status: "PLANNED" as const, count: planned },
  { status: "ACTIVE" as const, count: active },
  { status: "COMPLETED" as const, count: 0 },
  { status: "CANCELED" as const, count: 1 },
];

describe("tabs", () => {
  it("lists a tab's statuses, with Canceled only under All", () => {
    expect(tabStatuses("active")).toEqual(["ACTIVE"]);
    expect(tabStatuses("all")).toBeUndefined();
    expect(countOf(counts(1, 2, 3), "all")).toBe(7);
    expect(countOf(counts(1, 2, 3), "planned")).toBe(2);
  });

  it("keeps a saved order and appends the tabs it leaves out", () => {
    expect(orderedTabs(["completed", "all", "bogus", "all"])).toEqual([
      "completed",
      "all",
      "proposed",
      "planned",
      "active",
    ]);
    expect(orderedTabs(undefined)).toEqual([
      "all",
      "proposed",
      "planned",
      "active",
      "completed",
    ]);
  });

  it("opens on the URL's tab, then the last, then the first non-empty", () => {
    expect(
      openingTab({ explicit: "completed", last: "planned", counts: [] }),
    ).toBe("completed");
    expect(openingTab({ explicit: "bogus", last: "planned", counts: [] })).toBe(
      "planned",
    );
    expect(
      openingTab({ explicit: null, last: null, counts: counts(0, 2, 1) }),
    ).toBe("planned");
    expect(
      openingTab({ explicit: null, last: null, counts: counts(0, 0, 1) }),
    ).toBe("proposed");
    expect(
      openingTab({ explicit: null, last: null, counts: counts(0, 0, 0) }),
    ).toBe("all");
  });
});

describe("progress", () => {
  it("is completed over open, rounded, and 0 without open work", () => {
    expect(progressPercent(progress({ total: 3, completed: 1 }))).toBe(33);
    expect(
      progressPercent(progress({ total: 4, completed: 2, canceled: 2 })),
    ).toBe(100);
    expect(progressPercent(progress({ total: 2, canceled: 2 }))).toBe(0);
    expect(progressPercent(progress())).toBe(0);
  });

  it("reads the health inputs from a row that has a time frame", () => {
    expect(healthInputs(initiativeRow({ id: "a" }))).toBeNull();
    expect(
      healthInputs(
        initiativeRow({
          id: "a",
          elapsed: 0.7,
          progress: progress({ total: 100, completed: 62 }),
        }),
      ),
    ).toEqual({ done: 62, elapsed: 70, gap: -8 });
  });

  it("offers neither finished initiatives nor passes a future target", () => {
    expect(isOffered({ status: "ACTIVE" })).toBe(true);
    expect(isOffered({ status: "COMPLETED" })).toBe(false);
    expect(isOffered({ status: "CANCELED" })).toBe(false);
    const late = { targetDate: "2026-01-01", status: "ACTIVE" as const };
    expect(targetOverdue(late, "2026-01-02")).toBe(true);
    expect(targetOverdue(late, "2026-01-01")).toBe(false);
    expect(targetOverdue({ ...late, status: "COMPLETED" }, "2026-02-01")).toBe(
      false,
    );
    expect(targetOverdue({ ...late, targetDate: null }, "2026-02-01")).toBe(
      false,
    );
  });
});
