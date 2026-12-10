// Stamps a release version into the two places a build reads it: the root
// package.json (the installers, the feed, the Switchboard's serverInfo) and
// `CLIENT_VERSION` (the version Connect, the bridge and the server's default
// minimum use, 15 "Upgrades and version skew"). The release workflow runs it
// before any build; version.test.ts holds the two equal in every commit.
// `node scripts/stamp-version.ts <version>`
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  MIN_CLIENT_VERSION,
  compareVersions,
} from "../packages/agent-client/src/version.ts";

const VERSION_FILE = "packages/agent-client/src/version.ts";
// A Windows checkout may end lines with CRLF.
const LITERAL = /^export const CLIENT_VERSION = "[^"\r\n]*";(?=\r?$)/gm;

/** Writes `version` into `<root>/package.json` and `CLIENT_VERSION`. */
export function stampVersion(root: string, version: string): void {
  // Throws a RangeError for a version that isn't strict semver.
  compareVersions(version, version);
  // The release workflow numbers releases X.Y.Z only.
  if (!/^\d+\.\d+\.\d+$/.test(version))
    throw new RangeError(`Not an X.Y.Z version: ${JSON.stringify(version)}`);
  // Such a build would refuse its own Connect and bridge.
  if (compareVersions(version, MIN_CLIENT_VERSION) < 0)
    throw new RangeError(
      `${version} is below MIN_CLIENT_VERSION ${MIN_CLIENT_VERSION}.`,
    );
  const versionPath = join(root, VERSION_FILE);
  const source = readFileSync(versionPath, "utf8");
  const found = source.match(LITERAL)?.length ?? 0;
  if (found !== 1)
    throw new Error(
      `${VERSION_FILE} must declare CLIENT_VERSION as one string literal; found ${found}.`,
    );
  const packagePath = join(root, "package.json");
  const packageText = readFileSync(packagePath, "utf8");
  const pkg = JSON.parse(packageText) as { version?: string };
  pkg.version = version;
  const eol = packageText.includes("\r\n") ? "\r\n" : "\n";
  writeFileSync(
    packagePath,
    `${JSON.stringify(pkg, null, 2)}\n`.replace(/\n/g, eol),
  );
  writeFileSync(
    versionPath,
    source.replace(
      LITERAL,
      `export const CLIENT_VERSION = ${JSON.stringify(version)};`,
    ),
  );
}

if (import.meta.main) {
  const version = process.argv[2];
  if (!version) {
    process.stderr.write("usage: node scripts/stamp-version.ts <version>\n");
    process.exit(2);
  }
  stampVersion(join(dirname(fileURLToPath(import.meta.url)), ".."), version);
  process.stdout.write(`version: ${version}\n`);
}
