import { afterEach, beforeEach, vi } from "vitest";

/**
 * Pins `Date` to the day after the fixtures' `AT` for each test of the file.
 * The journal drops entries older than 14 days, so a test that records one
 * at a fixed date fails once the real date moves past that.
 */
export function pinClock(): void {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["Date"],
      now: new Date("2026-12-02T10:00:00.000Z"),
    });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
}
