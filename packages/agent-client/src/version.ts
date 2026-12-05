import release from "../../../package.json" with { type: "json" };

/** The release this build belongs to: the root `package.json` version (15 "Upgrades and version skew"). */
export const CLIENT_VERSION: string = release.version;

/** Sent by Connect, the bridge and this package on every call (17 "Naming"). */
export const CLIENT_VERSION_HEADER = "X-Ticket-Landia-Client-Version";

/**
 * Orders `x.y.z` versions numerically. A prerelease (`1.0.0-rc.1`) is lower
 * than its release, and build metadata is ignored. Negative, zero or positive.
 */
export function compareVersions(a: string, b: string): number {
  const [coreA, preA] = split(a);
  const [coreB, preB] = split(b);
  for (let i = 0; i < 3; i++) {
    const diff = (coreA[i] ?? 0) - (coreB[i] ?? 0);
    if (diff !== 0) return diff;
  }
  if (preA === preB) return 0;
  if (preA === undefined) return 1;
  if (preB === undefined) return -1;
  return preA < preB ? -1 : 1;
}

function split(version: string): [number[], string | undefined] {
  const [rest = ""] = version.trim().split("+");
  const dash = rest.indexOf("-");
  const core = dash < 0 ? rest : rest.slice(0, dash);
  return [
    core.split(".").map((part) => Number.parseInt(part, 10) || 0),
    dash < 0 ? undefined : rest.slice(dash + 1),
  ];
}
