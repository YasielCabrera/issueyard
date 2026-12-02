/**
 * The time every non-reducer piece of ticket-landia reads (16 "Shared
 * harnesses"). Product code takes a `Clock`; tests pass the harness's
 * `TestClock` (tests/harness/clock), which has the same shape.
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
    return () => {
      clearTimeout(timer);
    };
  },
};
