import { afterEach, expect, it, vi } from "vitest";
import { scaleBudget, scaleBudgetMs } from "./scale-budget.js";

afterEach(() => {
  vi.useRealTimers();
});

it("limits a signed fixture including setup and restart", () => {
  for (const n of [0, 1, 1.5, 10_001, NaN])
    expect(() => scaleBudgetMs(n)).toThrow();
  expect(scaleBudgetMs(64)).toBe(180_000);
  expect(scaleBudgetMs(500)).toBe(480_000);
  expect(scaleBudgetMs(10_000)).toBe(900_000);
  let time = 0;
  const run = scaleBudget(64, () => time);
  time += 179_000;
  expect(run.remaining("browser")).toBe(1000);
  time += 1000;
  expect(() => run.remaining("restart")).toThrow(/budget during restart/);
});

it("accepts progress and returns the verified result without a second read", async () => {
  vi.useFakeTimers();
  const read = vi
    .fn()
    .mockResolvedValueOnce(2)
    .mockResolvedValueOnce(1)
    .mockResolvedValueOnce(0);
  const done = scaleBudget(64).until(
    "assignment",
    read,
    (n: number) => n,
    45_000,
  );
  await vi.advanceTimersByTimeAsync(90_000);
  expect(await done).toBe(0);
  expect(read).toHaveBeenCalledTimes(3);
  expect(vi.getTimerCount()).toBe(0);
});

it("fails a stalled or oscillating count within a minute", async () => {
  vi.useFakeTimers();
  let n = 0;
  const done = scaleBudget(10_000).until(
    "index",
    () => Promise.resolve(1 + (n++ % 2)),
    (x) => x,
    10_000,
  );
  const failed = expect(done).rejects.toThrow(/index stalled/);
  await vi.advanceTimersByTimeAsync(60_000);
  await failed;
});

it("bounds a stuck request and propagates errors immediately", async () => {
  vi.useFakeTimers();
  const run = scaleBudget(64);
  const read = vi.fn(() => Promise.reject(new Error("incorrect assignment")));
  await expect(run.until("index", read, () => 1)).rejects.toThrow(
    "incorrect assignment",
  );
  expect(read).toHaveBeenCalledTimes(1);
  const stuck = run.until(
    "browser",
    () => new Promise<never>(() => {}),
    () => 1,
  );
  const failed = expect(stuck).rejects.toThrow(/browser did not respond/);
  await vi.advanceTimersByTimeAsync(60_000);
  await failed;
  expect(vi.getTimerCount()).toBe(0);
});
