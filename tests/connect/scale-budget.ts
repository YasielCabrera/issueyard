// Include signing, replication, exact comparisons and reopening. Increasing the
// fixture size must never turn a stalled run into an overnight wait.
export function scaleBudgetMs(count: number) {
  if (!Number.isInteger(count) || count < 2 || count > 10_000)
    throw new Error("Choose a fixture size between 2 and 10000");
  return count <= 100 ? 180_000 : count <= 500 ? 480_000 : 900_000;
}

export function scaleBudget(count: number, now = () => performance.now()) {
  const end = now() + scaleBudgetMs(count);
  function remaining(stage: string, maxMs = 60_000) {
    const left = Math.ceil(end - now());
    if (left <= 0)
      throw new Error(`Scale run exceeded its budget during ${stage}`);
    return Math.min(maxMs, left);
  }

  // Reset the stall timer only for new progress. Fail incorrect rows and
  // unexpected exceptions directly. A retry is only for missing records.
  async function until<T>(
    stage: string,
    read: () => Promise<T>,
    pending: (value: T) => number,
    interval = 500,
  ): Promise<T> {
    let best = Infinity;
    let lastProgress = now();
    for (;;) {
      const wait = remaining(stage, Math.max(1, lastProgress + 60_000 - now()));
      let timer: ReturnType<typeof setTimeout> | undefined;
      const expiry = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(new Error(`${stage} did not respond before its deadline`)),
          wait,
        );
      });
      const result = await Promise.race([
        Promise.resolve().then(read),
        expiry,
      ]).finally(() => clearTimeout(timer));
      remaining(stage);
      const missing = pending(result);
      if (missing === 0) return result;
      if (!Number.isSafeInteger(missing) || missing < 0)
        throw new Error(
          `${stage} returned an invalid count (${missing} missing)`,
        );
      if (missing < best) {
        lastProgress = now();
        best = missing;
      } else if (now() - lastProgress >= 60_000) {
        throw new Error(`${stage} stalled for 60 seconds (${missing} pending)`);
      }
      await new Promise<void>((resolve) =>
        setTimeout(resolve, remaining(stage, interval)),
      );
    }
  }
  return { remaining, until };
}

export type ScaleBudget = ReturnType<typeof scaleBudget>;
