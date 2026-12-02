/**
 * The clock seam of 16 "Shared harnesses": everything except reducers reads
 * time through a `Clock`, so a test moves time instead of sleeping. The
 * test harness's `TestClock` (tests/harness/clock/) implements this shape.
 */
export interface Clock {
  now(): Date;
  nowMs(): number;
  /** Runs `callback` once the clock reaches `nowMs() + delayMs`. Returns a cancel. */
  after(delayMs: number, callback: () => void): () => void;
}

export const systemClock: Clock = {
  now: () => new Date(),
  nowMs: () => Date.now(),
  after(delayMs, callback) {
    const timer = setTimeout(callback, delayMs);
    // A daily timer must not keep a process alive that is otherwise done.
    timer.unref?.();
    return () => clearTimeout(timer);
  },
};
