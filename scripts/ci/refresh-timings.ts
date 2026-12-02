// Writes scripts/ci/timings.json from the per-file times of the newest
// successful push run on main (AGENTS.md, "CI under two minutes"), keeping
// the entries of files that run didn't time. Needs the GitHub CLI.
//
//   pnpm ci:timings
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mergeTimings, type Timings } from "./shards.ts";

const root = join(import.meta.dirname, "..", "..");
const seedFile = join(root, "scripts", "ci", "timings.json");
const gh = (...args: string[]) =>
  execFileSync("gh", args, { cwd: root, encoding: "utf8" }).trim();

const run = gh(
  "run",
  "list",
  "-w",
  "ci.yml",
  "-b",
  "main",
  "-e",
  "push",
  "-s",
  "success",
  "-L",
  "1",
  "--json",
  "databaseId",
  "--jq",
  ".[0].databaseId // empty",
);
if (!run) {
  throw new Error("no successful push run on main to read timings from");
}
const dir = mkdtempSync(join(tmpdir(), "ci-timings-"));
try {
  gh("run", "download", run, "-p", "timings-*", "-D", dir);
  const pieces: Timings[] = [
    JSON.parse(readFileSync(seedFile, "utf8")) as Timings,
  ];
  for (const name of readdirSync(dir, { recursive: true })
    .map(String)
    .sort((a, b) => a.localeCompare(b))) {
    if (name.endsWith(".json")) {
      pieces.push(
        (
          JSON.parse(readFileSync(join(dir, name), "utf8")) as {
            files: Timings;
          }
        ).files,
      );
    }
  }
  const merged = mergeTimings(pieces);
  const sorted = Object.fromEntries(
    Object.entries(merged).sort(([a], [b]) => a.localeCompare(b)),
  );
  writeFileSync(seedFile, `${JSON.stringify(sorted, null, 2)}\n`);
  console.log(
    `scripts/ci/timings.json now holds the times of run ${run} on main.`,
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
