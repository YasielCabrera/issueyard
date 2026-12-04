/**
 * The time every non-reducer piece of ticket-landia reads: automation timers,
 * cycle state, auto-archive, notification cutoffs, token refresh, credential
 * expiry. Reducers never read it; they take `at` from their input.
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
    return () => clearTimeout(timer);
  },
};

type Pending = { dueMs: number; seq: number; callback: () => void };

/** A clock that moves only when a test moves it. */
export class TestClock implements Clock {
  #nowMs: number;
  #pending: Pending[] = [];
  #seq = 0;

  constructor(start: string | number | Date = "2026-01-01T00:00:00.000Z") {
    this.#nowMs = new Date(start).getTime();
  }

  now(): Date {
    return new Date(this.#nowMs);
  }

  nowMs(): number {
    return this.#nowMs;
  }

  iso(): string {
    return this.now().toISOString();
  }

  after(delayMs: number, callback: () => void): () => void {
    const entry = { dueMs: this.#nowMs + delayMs, seq: this.#seq++, callback };
    this.#pending.push(entry);
    return () => {
      this.#pending = this.#pending.filter((pending) => pending !== entry);
    };
  }

  /** Moves the clock forward and runs every callback that falls due, in order. */
  advance(ms: number): void {
    this.set(this.#nowMs + ms);
  }

  /** Moves the clock to `time`. Refuses to go backwards. */
  set(time: string | number | Date): void {
    const target = new Date(time).getTime();
    if (target < this.#nowMs) {
      throw new Error(`TestClock can't go back from ${this.iso()}`);
    }
    for (;;) {
      const next = this.#pending
        .filter((pending) => pending.dueMs <= target)
        .sort((a, b) => a.dueMs - b.dueMs || a.seq - b.seq)[0];
      if (!next) break;
      this.#pending = this.#pending.filter((pending) => pending !== next);
      this.#nowMs = next.dueMs;
      next.callback();
    }
    this.#nowMs = target;
  }

  /** When the next waiting callback falls due, or null when none waits. */
  nextDueMs(): number | null {
    let next: number | null = null;
    for (const pending of this.#pending)
      if (next == null || pending.dueMs < next) next = pending.dueMs;
    return next;
  }

  /** The number of callbacks waiting to fall due. */
  pendingCount(): number {
    return this.#pending.length;
  }
}
