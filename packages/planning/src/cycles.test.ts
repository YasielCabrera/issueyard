import { describe, expect, it } from "vitest";
import {
  cycleEndMoment,
  cycleState,
  occupiedEnd,
  overlaps,
  utcDay,
} from "./cycles.js";

const cycle = (
  startDate: string,
  endDate: string,
  completedAt: string | null = null,
) => ({ startDate, endDate, completedAt });

describe("cycle dates", () => {
  it("takes the UTC day of a moment", () => {
    expect(utcDay("2026-03-04T23:59:59.999Z")).toBe("2026-03-04");
    expect(utcDay(new Date("2026-03-05T00:00:00.000Z"))).toBe("2026-03-05");
    expect(utcDay("2026-03-04T23:30:00-05:00")).toBe("2026-03-05");
  });

  it("derives upcoming, active and completed", () => {
    const sprint = cycle("2026-03-02", "2026-03-15");
    expect(cycleState(sprint, "2026-03-01")).toBe("UPCOMING");
    expect(cycleState(sprint, "2026-03-02")).toBe("ACTIVE");
    expect(cycleState(sprint, "2026-03-15")).toBe("ACTIVE");
    expect(cycleState(sprint, "2026-03-16")).toBe("COMPLETED");
    expect(
      cycleState(
        cycle("2026-03-02", "2026-03-15", "2026-03-05T10:00:00Z"),
        "2026-03-04",
      ),
    ).toBe("COMPLETED");
  });

  it("ends the occupied days the day before an early finish", () => {
    expect(occupiedEnd(cycle("2026-03-02", "2026-03-15"))).toBe("2026-03-15");
    expect(
      occupiedEnd(cycle("2026-03-02", "2026-03-15", "2026-03-05T10:00:00Z")),
    ).toBe("2026-03-04");
    expect(
      occupiedEnd(cycle("2026-02-27", "2026-03-15", "2026-03-01T00:00:00Z")),
    ).toBe("2026-02-28");
  });

  it("ends a cycle at completion or at midnight after its last day", () => {
    expect(
      cycleEndMoment(cycle("2026-03-02", "2026-03-15")).toISOString(),
    ).toBe("2026-03-16T00:00:00.000Z");
    expect(
      cycleEndMoment(
        cycle("2026-03-02", "2026-03-15", "2026-03-05T10:00:00.000Z"),
      ).toISOString(),
    ).toBe("2026-03-05T10:00:00.000Z");
    expect(
      cycleEndMoment(cycle("2026-12-31", "2026-12-31")).toISOString(),
    ).toBe("2027-01-01T00:00:00.000Z");
  });

  it("finds overlaps on occupied days", () => {
    const sprint = cycle("2026-03-02", "2026-03-15");
    expect(overlaps(sprint, cycle("2026-03-15", "2026-03-22"))).toBe(true);
    expect(overlaps(sprint, cycle("2026-03-16", "2026-03-22"))).toBe(false);
    expect(overlaps(cycle("2026-03-16", "2026-03-22"), sprint)).toBe(false);
    expect(overlaps(sprint, cycle("2026-03-05", "2026-03-06"))).toBe(true);
  });

  it("lets a cycle finished early share its finish day with the next start", () => {
    const early = cycle("2026-03-02", "2026-03-15", "2026-03-05T10:00:00Z");
    expect(overlaps(early, cycle("2026-03-05", "2026-03-20"))).toBe(false);
    expect(overlaps(early, cycle("2026-03-04", "2026-03-20"))).toBe(true);
  });

  it("never overlaps a cycle that occupies no day", () => {
    const empty = cycle("2026-03-02", "2026-03-15", "2026-03-02T08:00:00Z");
    expect(overlaps(empty, cycle("2026-03-01", "2026-03-30"))).toBe(false);
  });
});
