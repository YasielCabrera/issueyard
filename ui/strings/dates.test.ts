import { describe, expect, it } from "vitest";
import { formatElapsed } from "./dates.js";

describe("formatElapsed", () => {
  const now = new Date("2026-12-15T12:00:00Z");
  const after = (minutes: number) =>
    formatElapsed(new Date(now.getTime() - minutes * 60_000), now, "en");

  it("shows the largest unit and the next one down", () => {
    expect(after(1)).toBe("1m");
    expect(after(59.9)).toBe("59m");
    expect(after(60)).toBe("1h");
    expect(after(94)).toBe("1h 34m");
    expect(after(51 * 60 + 20)).toBe("2d 3h");
    expect(after(24 * 60 + 5)).toBe("1d");
  });

  it("is null under a minute and for a start still to come", () => {
    expect(after(0.9)).toBeNull();
    expect(after(-3)).toBeNull();
  });
});
