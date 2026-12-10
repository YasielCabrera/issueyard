/**
 * The release this build belongs to. `packages/` can't import the root
 * `package.json`, so version.test.ts holds this equal to its version, and
 * the release workflow stamps both with `scripts/stamp-version.ts`, which
 * rewrites this line: keep it one string literal.
 */
export const CLIENT_VERSION = "1.0.5";

/**
 * The oldest client a server of this build accepts by default; the server's
 * `ISSUEYARD_MIN_CLIENT_VERSION` overrides it (15 "Upgrades and version
 * skew"). Raise it by hand, only in a release whose server breaks older
 * clients, never with each release: docs/operations/release.md says when.
 * 1.0.5 is the first release whose bridge signs `iy_issue_create_many`'s
 * batches (`_meta["issueyard/sign-many"]`); v1.0.4 shipped before it. Keep
 * it at or below CLIENT_VERSION, which this package's version.test.ts checks.
 */
export const MIN_CLIENT_VERSION = "1.0.5";

/** Sent by Connect, the bridge and this package on every call (17 "Naming"). */
export const CLIENT_VERSION_HEADER = "X-Issueyard-Client-Version";

/** A tool call refused with CLIENT_TOO_OLD while the bridge runs (10 "Errors"). */
export const OUTDATED_CLIENT_MESSAGE = `The server needs a newer issueyard-mcp than ${CLIENT_VERSION}. Update Issueyard if it hasn't updated itself, then restart the issueyard MCP server in your MCP client.`;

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
