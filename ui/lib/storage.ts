// Local storage that may be refused: a read then finds nothing and a write
// is lost.

export function readStored(key: string): string | undefined {
  try {
    return localStorage.getItem(key) ?? undefined;
  } catch {
    return undefined;
  }
}

export function writeStored(key: string, value: string | undefined) {
  try {
    if (value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Callers keep what they hold until the page closes.
  }
}

/** The parsed value of `key`, or undefined without a readable one. */
export function readJson(key: string): unknown {
  try {
    return JSON.parse(readStored(key) ?? "") ?? undefined;
  } catch {
    return undefined;
  }
}
