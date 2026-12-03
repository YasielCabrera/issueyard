// Sort keys of 06 "Drag and drop": fractional-indexing base-62 keys that
// compare as plain strings, generated between two neighbours, never rebalanced.
import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/**
 * A string strictly between `a` and `b` in plain string order, for neighbours
 * that aren't valid fractional-indexing keys (a key typed by another client).
 */
function midpoint(a: string, b: string | null): string {
  let prefix = "";
  for (let i = 0; ; i++) {
    const da = i < a.length ? DIGITS.indexOf(a[i]) : 0;
    const db =
      b !== null && i < b.length ? DIGITS.indexOf(b[i]) : DIGITS.length;
    if (da === db) {
      prefix += DIGITS[da];
      continue;
    }
    const mid = Math.floor((da + db) / 2);
    if (mid > da) return prefix + DIGITS[mid];
    // Adjacent digits: keep a's digit and go one deeper, above a's rest.
    return prefix + DIGITS[da] + midpoint(a.slice(i + 1), null);
  }
}

/** One key after `before` and before `after`; either may be null (an end). */
export function keyBetween(
  before: string | null,
  after: string | null,
): string {
  try {
    return generateKeyBetween(before, after);
  } catch {
    if (before === null) return midpoint("", after);
    return midpoint(before, after);
  }
}

/** `n` ordered keys between two neighbours, for a dragged selection. */
export function keysBetween(
  before: string | null,
  after: string | null,
  n: number,
): string[] {
  try {
    return generateNKeysBetween(before, after, n);
  } catch {
    const keys: string[] = [];
    let previous = before;
    for (let i = 0; i < n; i++) {
      previous = keyBetween(previous, after);
      keys.push(previous);
    }
    return keys;
  }
}
