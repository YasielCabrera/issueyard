// 05 "Sort keys": fractional-indexing base-62 keys, compared as plain strings.
import { generateKeyBetween } from "fractional-indexing";

const MAX = 64;

/**
 * A key before `first`, the smallest key of the column, for an issue at the
 * top of a status. Null `first` means the column is empty.
 */
export function keyAtTop(first: string | null | undefined): string {
  const key = generateKeyBetween(null, first ?? null);
  return key.length <= MAX ? key : generateKeyBetween(null, null);
}

/** The smallest key among `keys`, as the client knows them (05: when the index can't be reached). */
export function smallestKey(keys: Iterable<string>): string | null {
  let min: string | null = null;
  for (const key of keys) if (min === null || key < min) min = key;
  return min;
}
