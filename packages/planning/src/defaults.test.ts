import { describe, expect, it } from "vitest";
import {
  addDays,
  cycleLength,
  lengthLabel,
  nextCycleName,
  nextCycleStart,
} from "./defaults.js";

const cycle = (
  name: string,
  startDate: string,
  endDate: string,
  completedAt: string | null = null,
) => ({ name, startDate, endDate, completedAt });

describe("new cycle defaults", () => {
  // AC 09-1
  it("names the next cycle after the last one's trailing number", () => {
    expect(
      nextCycleName([cycle("Sprint 12", "2026-12-01", "2026-12-14")]),
    ).toBe("Sprint 13");
    expect(nextCycleName([cycle("Q3 W4", "2026-12-01", "2026-12-07")])).toBe(
      "Q3 W5",
    );
    expect(
      nextCycleName([
        cycle("Sprint 9", "2026-12-15", "2026-12-28"),
        cycle("Sprint 8", "2026-12-01", "2026-12-14"),
      ]),
    ).toBe("Sprint 10");
  });

  // AC 09-1
  it("falls back to Cycle n without a trailing number or without cycles", () => {
    expect(nextCycleName([])).toBe("Cycle 1");
    expect(
      nextCycleName([
        cycle("Alpha", "2026-12-01", "2026-12-07"),
        cycle("Beta", "2026-12-08", "2026-12-14"),
      ]),
    ).toBe("Cycle 3");
  });

  // AC 09-1
  it("starts the day after the last occupied end when it is today or later", () => {
    const upcoming = [cycle("A", "2026-12-07", "2026-12-20")];
    expect(nextCycleStart(upcoming, "2026-12-09")).toBe("2026-12-21");
    expect(nextCycleStart(upcoming, "2026-12-20")).toBe("2026-12-21");
  });

  // AC 09-1
  it("uses the day after an early finish's occupied end and ignores earlier cycles", () => {
    const early = cycle(
      "A",
      "2026-12-07",
      "2026-12-20",
      "2026-12-10T08:00:00Z",
    );
    expect(nextCycleStart([early], "2026-12-09")).toBe("2026-12-10");
    expect(
      nextCycleStart(
        [
          cycle("Old", "2026-01-05", "2026-01-18"),
          cycle("B", "2026-12-07", "2026-12-20"),
        ],
        "2026-12-09",
      ),
    ).toBe("2026-12-21");
  });

  // AC 09-1
  it("starts on the next Monday after today when nothing is ahead", () => {
    // 2026-12-09 is a Wednesday; 2026-12-14 is a Monday.
    expect(nextCycleStart([], "2026-12-09")).toBe("2026-12-14");
    expect(nextCycleStart([], "2026-12-14")).toBe("2026-12-21");
    expect(nextCycleStart([], "2026-12-13")).toBe("2026-12-14");
    expect(
      nextCycleStart([cycle("A", "2026-11-02", "2026-11-15")], "2026-12-09"),
    ).toBe("2026-12-14");
  });

  // AC 09-1
  it("labels the length in weeks when the span is a multiple of 7, else days", () => {
    expect(lengthLabel("2026-12-14", "2026-12-27")).toBe("2 weeks");
    expect(lengthLabel("2026-12-14", "2026-12-20")).toBe("1 week");
    expect(lengthLabel("2026-12-14", "2026-12-23")).toBe("10 days");
    expect(lengthLabel("2026-12-14", "2026-12-14")).toBe("1 day");
    expect(cycleLength("2026-12-14", "2027-01-10")).toStrictEqual({
      unit: "weeks",
      count: 4,
    });
  });

  it("adds days across a month boundary", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  });
});
