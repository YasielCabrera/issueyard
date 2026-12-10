import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { stampVersion } from "./stamp-version.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const VERSION_FILE = "packages/agent-client/src/version.ts";
const dirs: string[] = [];

/** A copy of the two files the script stamps, in the repository's layout. */
function copyRoot(eol = "\n"): string {
  const dir = mkdtempSync(join(tmpdir(), "iy-stamp-"));
  dirs.push(dir);
  mkdirSync(join(dir, dirname(VERSION_FILE)), { recursive: true });
  for (const file of ["package.json", VERSION_FILE]) {
    const text = readFileSync(join(ROOT, file), "utf8").replace(/\r\n/g, "\n");
    writeFileSync(join(dir, file), text.replace(/\n/g, eol));
  }
  return dir;
}

const read = (dir: string, file: string) =>
  readFileSync(join(dir, file), "utf8");

/** What a build reads as `CLIENT_VERSION` from the stamped file. */
const clientVersion = (dir: string) =>
  /^export const CLIENT_VERSION = "([^"]*)";/m.exec(
    read(dir, VERSION_FILE),
  )?.[1];

afterEach(() => {
  for (const dir of dirs.splice(0))
    rmSync(dir, { recursive: true, force: true });
});

describe("stamp-version", () => {
  // AC 10-59
  it("writes the release version into package.json and CLIENT_VERSION, and nothing else", () => {
    for (const eol of ["\n", "\r\n"]) {
      const dir = copyRoot(eol);
      const before = {
        pkg: read(dir, "package.json"),
        source: read(dir, VERSION_FILE),
      };
      stampVersion(dir, "9.8.7");
      const pkg = JSON.parse(read(dir, "package.json")) as { version: string };
      expect(pkg.version).toBe("9.8.7");
      expect(clientVersion(dir)).toBe("9.8.7");
      const original = JSON.parse(before.pkg) as { version: string };
      expect(read(dir, "package.json")).toBe(
        before.pkg.replace(
          `"version": ${JSON.stringify(original.version)}`,
          `"version": "9.8.7"`,
        ),
      );
      expect(read(dir, VERSION_FILE)).toBe(
        before.source.replace(
          /^(export const CLIENT_VERSION = )"[^"]*";/m,
          '$1"9.8.7";',
        ),
      );
    }
  });

  // AC 10-59
  it("refuses a version that isn't X.Y.Z or is below the minimum, or a version file it can't stamp, and writes nothing", () => {
    const dir = copyRoot();
    const pkg = read(dir, "package.json");
    expect(() => stampVersion(dir, "v9.8.7")).toThrow(RangeError);
    expect(() => stampVersion(dir, " 9.8.7")).toThrow(RangeError);
    expect(() => stampVersion(dir, "9.8.7-rc.1")).toThrow(RangeError);
    expect(() => stampVersion(dir, "1.0.4")).toThrow(/MIN_CLIENT_VERSION/);
    writeFileSync(
      join(dir, VERSION_FILE),
      'export const CLIENT_VERSION: string = "1.0.0";\n',
    );
    expect(() => stampVersion(dir, "9.8.7")).toThrow(/one string literal/);
    expect(read(dir, "package.json")).toBe(pkg);
  });

  // AC 10-59
  it("runs from the command line, as the release workflow runs it", () => {
    const dir = copyRoot();
    mkdirSync(join(dir, "scripts"));
    writeFileSync(
      join(dir, "scripts/stamp-version.ts"),
      read(ROOT, "scripts/stamp-version.ts"),
    );
    // The script imports compareVersions from the copied version file.
    const run = spawnSync(
      process.execPath,
      [join(dir, "scripts/stamp-version.ts"), "9.8.7"],
      { encoding: "utf8" },
    );
    expect(run.status, run.stderr).toBe(0);
    expect(clientVersion(dir)).toBe("9.8.7");
  });
});
