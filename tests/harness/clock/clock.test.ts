import { describe, expect, it } from "vitest";
import { TestClock } from "./index.js";

describe("TestClock", () => {
  it("runs due callbacks in order, each at its own time", () => {
    const clock = new TestClock("2026-03-01T09:00:00.000Z");
    const fired: string[] = [];
    clock.after(2_000, () => fired.push(`b ${clock.iso()}`));
    clock.after(1_000, () => fired.push(`a ${clock.iso()}`));
    const cancel = clock.after(1_500, () => fired.push("cancelled"));
    cancel();
    clock.advance(5_000);
    expect(fired).toEqual([
      "a 2026-03-01T09:00:01.000Z",
      "b 2026-03-01T09:00:02.000Z",
    ]);
    expect(clock.iso()).toBe("2026-03-01T09:00:05.000Z");
    expect(clock.pendingCount()).toBe(0);
  });

  it("refuses to go back", () => {
    const clock = new TestClock("2026-03-01T09:00:00.000Z");
    expect(() => {
      clock.set("2026-02-01T00:00:00.000Z");
    }).toThrow();
  });
});
