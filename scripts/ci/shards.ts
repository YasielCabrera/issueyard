// The test split of the CI shards (AGENTS.md, "CI under two minutes"). Every
// test file runs in exactly one shard of one run. A `browser` shard builds
// Connect and `dist/` and runs the Playwright files and the Vitest files that
// read the build; a `node` shard runs the other Vitest files.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { isTestFile, listFiles } from "../criteria/files.ts";

export type Kind = "node" | "browser";
export type Runner = "vitest" | "playwright";

export type TestFile = { path: string; runner: Runner; kind: Kind };

/** Seconds per test file, as recorded by the shards of a run. */
export type Timings = Record<string, number>;

export type Shard = {
  kind: Kind;
  /** 1-based, as the matrix numbers it. */
  index: number;
  files: TestFile[];
  /** Whether this shard runs Vitest with coverage, which the reducer thresholds need. */
  coverage: boolean;
  seconds: number;
};

/** A Vitest file that reads the build starts with this line. */
export const NEEDS_BUILD = "// ci: needs the build";

/**
 * Suites another job owns: the perf and topology layers run in the checks
 * job, and `.staging.` suites in the nightly job.
 */
const OWNED_ELSEWHERE = [/^tests\/perf\//, /^tests\/topology\//, /\.staging\./];

/**
 * Reducer coverage (vitest.config.ts) is a threshold over the reducer files,
 * so their tests run together, in node shard 1, with `--coverage`.
 */
const COVERAGE_GROUP = /^document-models\//;

/** Whether `path` is one of the reducer tests that run with coverage. */
export const inCoverageGroup = (path: string) => COVERAGE_GROUP.test(path);

/** Estimates for a file no run has timed yet. */
const DEFAULT_SECONDS: Record<Runner, number> = { vitest: 5, playwright: 20 };

/** Every test file under `root` that a CI shard runs. */
export function discover(root: string): TestFile[] {
  return listFiles(root, isTestFile)
    .filter((path) => !OWNED_ELSEWHERE.some((owned) => owned.test(path)))
    .map((path): TestFile => {
      if (path.endsWith(".e2e.ts")) {
        return { path, runner: "playwright", kind: "browser" };
      }
      const needsBuild = readFileSync(join(root, path), "utf8")
        .split("\n", 20)
        .includes(NEEDS_BUILD);
      return { path, runner: "vitest", kind: needsBuild ? "browser" : "node" };
    });
}

export function secondsOf(file: TestFile, timings: Timings): number {
  return timings[file.path] ?? DEFAULT_SECONDS[file.runner];
}

/**
 * Splits `files` into `counts[kind]` shards of each kind, longest first onto
 * the least loaded shard. The same inputs give the same split on every shard.
 */
export function plan(
  files: TestFile[],
  timings: Timings,
  counts: Record<Kind, number>,
): Shard[] {
  const shards: Shard[] = [];
  for (const kind of ["node", "browser"] as const) {
    const own = files.filter((file) => file.kind === kind);
    const units: TestFile[][] = [];
    const grouped = own.filter(
      (file) => kind === "node" && COVERAGE_GROUP.test(file.path),
    );
    if (grouped.length > 0) {
      units.push(grouped);
    }
    for (const file of own) {
      if (!grouped.includes(file)) {
        units.push([file]);
      }
    }
    const cost = (unit: TestFile[]) =>
      unit.reduce((sum, file) => sum + secondsOf(file, timings), 0);
    units.sort(
      (a, b) => cost(b) - cost(a) || a[0].path.localeCompare(b[0].path),
    );
    const kindShards: Shard[] = Array.from(
      { length: counts[kind] },
      (_, n) => ({
        kind,
        index: n + 1,
        files: [],
        coverage: kind === "node" && n === 0,
        seconds: 0,
      }),
    );
    if (kindShards.length === 0 && units.length > 0) {
      throw new Error(
        `${units.length} ${kind} test file(s) and no ${kind} shard`,
      );
    }
    for (const unit of units) {
      const target = unit === grouped ? kindShards[0] : leastLoaded(kindShards);
      target.files.push(...unit);
      target.seconds += cost(unit);
    }
    for (const shard of kindShards) {
      shard.files.sort((a, b) => a.path.localeCompare(b.path));
    }
    shards.push(...kindShards);
  }
  return shards;
}

/**
 * The files that no shard runs, and the files more than one shard runs,
 * against `expected`. Both are empty for a split that runs everything once.
 */
function leastLoaded(shards: Shard[]): Shard {
  let least = shards[0];
  for (const shard of shards) {
    if (shard.seconds < least.seconds) {
      least = shard;
    }
  }
  return least;
}

export function coverageGaps(
  expected: string[],
  ran: string[][],
): { missing: string[]; extra: string[]; repeated: string[] } {
  const all = ran.flat();
  const seen = new Set(all);
  const wanted = new Set(expected);
  return {
    missing: expected.filter((path) => !seen.has(path)).sort(),
    extra: [...seen].filter((path) => !wanted.has(path)).sort(),
    repeated: [
      ...new Set(all.filter((path, n) => all.indexOf(path) !== n)),
    ].sort(),
  };
}

/** Merges recorded timing pieces; a later piece wins for a file both name. */
export function mergeTimings(pieces: Timings[]): Timings {
  return Object.assign({}, ...pieces) as Timings;
}
