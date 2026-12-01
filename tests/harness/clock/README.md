# Clock seam

Everything except reducers reads time from a `Clock`: automation timers, cycle state, auto-archive, notification cutoffs, token refresh, credential expiry. Reducers take `at` from their input. Production code uses `systemClock`; a test passes a `TestClock` and moves it. No test sleeps.

```ts
const clock = new TestClock("2026-03-01T09:00:00.000Z");
const cancel = clock.after(60_000, () => fired.push(clock.iso())); // a timer the code under test sets
clock.advance(60_000); // runs it, with clock.now() at the due time
```

| Member                      | Does                                                                                        |
| --------------------------- | ------------------------------------------------------------------------------------------- |
| `now()`, `nowMs()`, `iso()` | The current time.                                                                           |
| `after(ms, callback)`       | Runs `callback` when the clock reaches the due time. Returns a cancel.                      |
| `advance(ms)`, `set(time)`  | Moves forward, running due callbacks in order, each at its own due time. Going back throws. |
| `pendingCount()`            | Callbacks still waiting.                                                                    |

The `Clock` interface lives here until M1 gives product code a shared module; then it moves there.

Powerhouse's own timers (sync polling, push retry) run on real time and are out of the seam. The two-reactor harness drives sync by triggering pulls instead.
