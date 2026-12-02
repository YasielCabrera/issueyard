/** A small seeded PRNG (mulberry32): the same seed gives the same sequence on every machine. */
export type Rng = {
  /** A float in [0, 1). */
  next(): number;
  int(maxExclusive: number): number;
  pick<T>(items: readonly T[]): T;
  /** A 16-character lowercase id, for OIDs and nonces. */
  id(): string;
};

export function createRng(seed: number): Rng {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  return {
    next,
    int: (maxExclusive) => Math.floor(next() * maxExclusive),
    pick: (items) => {
      const item = items[Math.floor(next() * items.length)];
      if (item === undefined) {
        throw new Error("pick from an empty list");
      }
      return item;
    },
    id: () =>
      Array.from(
        { length: 16 },
        () => alphabet[Math.floor(next() * alphabet.length)],
      ).join(""),
  };
}
