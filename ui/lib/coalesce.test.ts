import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { coalesce } from "./coalesce.js";

describe("coalesce", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("runs a single change at once", () => {
    const run = vi.fn();
    coalesce(run, 250).change();
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("runs a burst once at its start and once when the window ends", () => {
    const run = vi.fn();
    const feed = coalesce(run, 250);
    feed.change();
    vi.advanceTimersByTime(50);
    feed.change();
    feed.change();
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(200);
    expect(run).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(1000);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("runs a steady stream once per window instead of never", () => {
    const run = vi.fn();
    const feed = coalesce(run, 250);
    for (let t = 0; t < 1000; t += 50) {
      feed.change();
      vi.advanceTimersByTime(50);
    }
    expect(run).toHaveBeenCalledTimes(5);
  });

  it("runs nothing after stop", () => {
    const run = vi.fn();
    const feed = coalesce(run, 250);
    feed.change();
    feed.change();
    feed.stop();
    vi.advanceTimersByTime(1000);
    expect(run).toHaveBeenCalledTimes(1);
  });
});
