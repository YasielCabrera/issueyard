/**
 * The release this build belongs to. `packages/` can't import the root
 * `package.json`, so version.test.ts holds this equal to its version.
 */
export const CLIENT_VERSION = "1.0.0";

/** Sent by Connect, the bridge and this package on every call (17 "Naming"). */
export const CLIENT_VERSION_HEADER = "X-Ticket-Landia-Client-Version";

const SEMVER =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*)(?:\.(?:0|[1-9]\d*|\d*[A-Za-z-][0-9A-Za-z-]*))*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;

/**
 * Orders semver versions by precedence: the numbers first, a prerelease below
 * its release, prerelease identifiers one by one (numeric ones numerically
 * and below alphanumeric ones, a shorter list below a longer one it starts
 * with). Build metadata is ignored. Negative, zero or positive. Throws a
 * `RangeError` for a string that isn't valid semver, so a caller decides
 * what a malformed version means.
 */
export function compareVersions(a: string, b: string): number {
  const left = SEMVER.exec(a.trim());
  const right = SEMVER.exec(b.trim());
  if (!left || !right) {
    throw new RangeError(`Not a semver version: ${left ? b : a}`);
  }
  for (let i = 1; i <= 3; i++) {
    const diff = Number(left[i]) - Number(right[i]);
    if (diff !== 0) return diff;
  }
  const preA = left[4]?.split(".");
  const preB = right[4]?.split(".");
  if (!preA || !preB) return preA ? -1 : preB ? 1 : 0;
  for (let i = 0; i < Math.min(preA.length, preB.length); i++) {
    const x = preA[i];
    const y = preB[i];
    if (x === y) continue;
    const numX = /^\d+$/.test(x);
    const numY = /^\d+$/.test(y);
    if (numX && numY) return Number(x) - Number(y);
    if (numX !== numY) return numX ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return preA.length - preB.length;
}
