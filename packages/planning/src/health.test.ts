import { describe, expect, it } from "vitest";
import { initiativeHealth, type InitiativeHealthInput } from "./health.js";

const base: InitiativeHealthInput = {
  status: "ACTIVE",
  total: 10,
  completed: 5,
  canceled: 0,
  startDate: "2026-01-01",
  targetDate: "2026-04-10",
  createdAt: "2025-12-20T09:00:00.000Z",
  now: "2026-02-25T00:00:00.000Z",
};

const health = (input: Partial<InitiativeHealthInput>) =>
  initiativeHealth({ ...base, ...input });

describe("initiativeHealth", () => {
  // AC 09-11
  it("has no health without a target date", () => {
    expect(health({ targetDate: null })).toEqual({
      health: null,
      noHealth: "NO_TARGET_DATE",
      elapsed: null,
    });
  });

  // AC 09-11
  it("is On track when all open work is done", () => {
    expect(
      health({ completed: 10, now: "2026-04-01T00:00:00.000Z" }).health,
    ).toBe("ON_TRACK");
  });

  // AC 09-11
  it("is Off track when the target passed with work left", () => {
    expect(health({ now: "2026-04-11T00:00:00.000Z" })).toMatchObject({
      health: "OFF_TRACK",
      elapsed: 1,
    });
    expect(health({ now: "2026-04-10T00:00:00.000Z" }).health).not.toBeNull();
  });

  // AC 09-11
  it("is On track at 50% done and 55% elapsed", () => {
    const result = health({ now: "2026-02-25T00:00:00.000Z" });
    expect(result.health).toBe("ON_TRACK");
    expect(result.elapsed).toBeCloseTo(0.55);
  });

  it("measures elapsed time at the current instant, not at midnight", () => {
    const result = health({ now: "2026-02-25T12:00:00.000Z" });
    expect(result.elapsed).toBeCloseTo(0.555);
  });

  // AC 09-11
  it("is At risk at 50% done and 70% elapsed", () => {
    expect(health({ now: "2026-03-12T00:00:00.000Z" }).health).toBe("AT_RISK");
  });

  // AC 09-11
  it("is Off track at 50% done and 80% elapsed", () => {
    expect(health({ now: "2026-03-22T00:00:00.000Z" }).health).toBe(
      "OFF_TRACK",
    );
  });

  it("counts canceled tickets out and reports no open work when none remain", () => {
    expect(health({ total: 4, canceled: 4 })).toMatchObject({
      health: null,
      noHealth: "NO_OPEN_WORK",
    });
    expect(health({ total: 0, completed: 0 }).noHealth).toBe("NO_OPEN_WORK");
    expect(health({ total: 12, canceled: 2 }).health).toBe("ON_TRACK");
  });

  it("shows no health for completed and canceled initiatives", () => {
    for (const status of ["COMPLETED", "CANCELED"] as const) {
      expect(health({ status })).toEqual({
        health: null,
        noHealth: "STATUS",
        elapsed: null,
      });
    }
  });

  it("starts the clock at creation when there is no start date", () => {
    const result = health({
      startDate: null,
      createdAt: "2026-01-01T23:59:00.000Z",
    });
    expect(result.elapsed).toBeCloseTo(0.55);
  });

  it("clamps elapsed and treats a zero or negative span as fully elapsed", () => {
    expect(health({ now: "2025-12-01T00:00:00.000Z" }).elapsed).toBe(0);
    expect(
      health({ startDate: "2026-05-01", targetDate: "2026-04-10" }).elapsed,
    ).toBe(1);
  });
});
