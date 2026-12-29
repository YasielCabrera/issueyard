import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchLateChanges } from "./late-changes.js";

function setup(shown: unknown, stored: () => Promise<{ state: unknown }>) {
  let announce = (_id: string) => {};
  const refresh = vi.fn((_id: string) => Promise.resolve());
  const read = vi.fn((_id: string) => stored());
  const stop = watchLateChanges({
    subscribe: (onChange) => {
      announce = (id) =>
        onChange({ type: "updated", documents: [{ header: { id } }] });
      return () => (announce = () => {});
    },
    isShown: (id) => id === "issue",
    shown: () => Promise.resolve({ state: shown }),
    stored: read,
    refresh,
    pauses: [1000, 4000],
  });
  return { announce: (id: string) => announce(id), refresh, read, stop };
}

describe("watchLateChanges", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("refreshes a document whose last change was never announced", async () => {
    const w = setup({ number: null }, () =>
      Promise.resolve({ state: { number: 1 } }),
    );
    w.announce("issue");
    await vi.advanceTimersByTimeAsync(1000);
    expect(w.refresh).toHaveBeenCalledWith("issue");
  });

  it("leaves the screen alone when nothing is missing", async () => {
    const w = setup({ number: 1 }, () =>
      Promise.resolve({ state: { number: 1 } }),
    );
    w.announce("issue");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.read).toHaveBeenCalledTimes(2);
    expect(w.refresh).not.toHaveBeenCalled();
  });

  it("waits for a run of changes to end", async () => {
    const w = setup({}, () => Promise.resolve({ state: {} }));
    for (let i = 0; i < 5; i++) {
      w.announce("issue");
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(w.read).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(500);
    expect(w.read).toHaveBeenCalledTimes(1);
  });

  it("tries again after a failed read, and ignores other documents", async () => {
    const answers = [
      () => Promise.reject(new Error("offline")),
      () => Promise.resolve({ state: { number: 1 } }),
    ];
    const w = setup({ number: null }, () => answers.shift()!());
    w.announce("another workspace's issue");
    w.announce("issue");
    await vi.advanceTimersByTimeAsync(5000);
    expect(w.refresh).toHaveBeenCalledTimes(1);
  });

  it("reads nothing once stopped", async () => {
    const w = setup({}, () => Promise.resolve({ state: {} }));
    w.announce("issue");
    w.stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.read).not.toHaveBeenCalled();
  });
});
