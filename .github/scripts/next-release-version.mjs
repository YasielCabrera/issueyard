import { readFileSync } from "node:fs";

const RELEASE_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
const VERSION = /^(\d+)\.(\d+)\.(\d+)$/;

const compare = (a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];

// The patch after the highest published release, or the package.json version
// when that is higher, so raising package.json cuts a minor or major release.
export function nextReleaseVersion({ releases, packageVersion }) {
  const floor = VERSION.exec(packageVersion);
  if (!floor)
    throw new Error(`package.json version ${packageVersion} is not X.Y.Z`);
  const published = releases
    .filter((release) => !release.isDraft)
    .map((release) => RELEASE_TAG.exec(release.tagName))
    .filter(Boolean)
    .map((match) => match.slice(1).map(Number))
    .sort(compare)
    .at(-1);
  const candidates = [floor.slice(1).map(Number)];
  if (published)
    candidates.push([published[0], published[1], published[2] + 1]);
  return candidates.sort(compare).at(-1).join(".");
}

// Usage: gh release list --json tagName,isDraft | node next-release-version.mjs <package.json version>
if (import.meta.main) {
  const releases = JSON.parse(readFileSync(0, "utf8"));
  process.stdout.write(
    `${nextReleaseVersion({ releases, packageVersion: process.argv[2] })}\n`,
  );
}
