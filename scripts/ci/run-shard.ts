// Runs one CI shard (AGENTS.md, "CI under two minutes"):
//
//   node scripts/ci/run-shard.ts <node|browser> <index> [--timings <dir>]
//
// NODE_SHARDS and BROWSER_SHARDS give the number of shards of each kind
// (ci.yml sets both). The shard plans the split of every test file from the
// timings in <dir> (pieces a run on main recorded) over scripts/ci/timings.json,
// checks that the split runs every file once, runs its own files, checks that
// the runners ran exactly those files, and writes its timings to
// .ph/ci/timings-<kind>-<index>.json.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { projectRoot } from "../../tests/desktop/stack.ts";
import type { FileReport } from "./vitest-reporter.ts";
import {
  coverageGaps,
  discover,
  inCoverageGroup,
  type Kind,
  mergeTimings,
  plan,
  type Shard,
  type TestFile,
  type Timings,
} from "./shards.ts";

const SEED_TIMINGS = join(projectRoot, "scripts", "ci", "timings.json");
const OUT = join(projectRoot, ".ph", "ci");

type Ran = {
  files: string[];
  timings: Timings;
  /** Seconds per test, by file, for deciding where to split a file. */
  tests: Record<string, Record<string, number>>;
};

function readTimings(dir: string | undefined): Timings {
  const pieces: Timings[] = [
    JSON.parse(readFileSync(SEED_TIMINGS, "utf8")) as Timings,
  ];
  if (dir && existsSync(dir)) {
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
  }
  return mergeTimings(pieces);
}

function count(name: string): number {
  const value = Number(process.env[name]);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(
      `${name} must be a whole number, and it is "${process.env[name]}"`,
    );
  }
  return value;
}

function run(
  label: string,
  command: string,
  args: string[],
  env: Record<string, string> = {},
): boolean {
  const started = Date.now();
  console.log(`\n$ ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, {
    cwd: projectRoot,
    stdio: "inherit",
    env: { ...process.env, ...env },
  });
  console.log(
    `${label}: ${result.status === 0 ? "passed" : `failed (${result.status ?? result.signal})`} in ${((Date.now() - started) / 1000).toFixed(1)} s`,
  );
  return result.status === 0;
}

/**
 * Waits for the build an earlier CI step started in the background, which
 * writes its output and then its exit status into `dir`.
 */
function awaitBuild(dir: string): boolean {
  const started = Date.now();
  const status = join(dir, "status");
  const pause = new Int32Array(new SharedArrayBuffer(4));
  while (!existsSync(status)) {
    Atomics.wait(pause, 0, 0, 200);
  }
  const code = readFileSync(status, "utf8").trim();
  console.log(
    "\n$ node tests/desktop/stack.ts --build-only (in the background)",
  );
  process.stdout.write(readFileSync(join(dir, "output"), "utf8"));
  console.log(
    `build: ${code === "0" ? "passed" : `failed (${code})`}, waited ${((Date.now() - started) / 1000).toFixed(1)} s`,
  );
  return code === "0";
}

const seconds = (ms: number) => Math.round(ms / 100) / 10;

/** The files a Vitest run loaded and ran (at least one test not skipped), with their times. */
function vitestRan(report: string): Ran {
  const parsed = JSON.parse(readFileSync(report, "utf8")) as Record<
    string,
    FileReport
  >;
  const ran: Ran = { files: [], timings: {}, tests: {} };
  for (const [path, file] of Object.entries(parsed)) {
    if (file.ran) {
      ran.files.push(path);
    }
    ran.timings[path] = file.seconds;
    ran.tests[path] = file.tests;
  }
  return ran;
}

type PlaywrightSuite = {
  file: string;
  suites?: PlaywrightSuite[];
  specs?: {
    title: string;
    tests: {
      results: { status: string; startTime: string; duration: number }[];
    }[];
  }[];
};

/**
 * The files a Playwright JSON report ran, with their times. One worker runs
 * the files one after another, so a file's time runs from the end of the
 * file before it (or the start of the run) to the end of its last test: it
 * includes starting the stack its fixture needs.
 */
function playwrightRan(report: string): Ran {
  const parsed = JSON.parse(readFileSync(report, "utf8")) as {
    suites: PlaywrightSuite[];
    stats: { startTime: string };
  };
  const ran: Ran = { files: [], timings: {}, tests: {} };
  const specs = (
    suite: PlaywrightSuite,
  ): NonNullable<PlaywrightSuite["specs"]> => [
    ...(suite.specs ?? []),
    ...(suite.suites ?? []).flatMap((child) => specs(child)),
  ];
  const spans: { path: string; start: number; end: number }[] = [];
  for (const suite of parsed.suites) {
    const path = `tests/e2e/${suite.file}`;
    const all = specs(suite).flatMap((spec) =>
      spec.tests.flatMap((test) => test.results),
    );
    if (all.some((result) => result.status !== "skipped")) {
      ran.files.push(path);
    }
    if (all.length === 0) {
      continue;
    }
    spans.push({
      path,
      start: Math.min(...all.map((r) => Date.parse(r.startTime))),
      end: Math.max(...all.map((r) => Date.parse(r.startTime) + r.duration)),
    });
    ran.tests[path] = Object.fromEntries(
      specs(suite).map((spec) => [
        spec.title,
        seconds(
          spec.tests
            .flatMap((test) => test.results)
            .reduce((sum, r) => sum + r.duration, 0),
        ),
      ]),
    );
  }
  spans.sort((a, b) => a.start - b.start);
  let previousEnd = Date.parse(parsed.stats.startTime);
  for (const span of spans) {
    ran.timings[span.path] = seconds(
      span.end - Math.min(previousEnd, span.start),
    );
    previousEnd = span.end;
  }
  return ran;
}

function describeShard(shard: Shard): string {
  return `${shard.kind} ${shard.index}: ${shard.files.length} file(s), about ${Math.round(shard.seconds)} s of tests${shard.coverage ? ", with coverage" : ""}`;
}

function main(): number {
  const [kindArg, indexArg] = process.argv.slice(2);
  const timingsAt = process.argv.indexOf("--timings");
  const timingsDir = timingsAt === -1 ? undefined : process.argv[timingsAt + 1];
  if (kindArg !== "node" && kindArg !== "browser") {
    throw new Error(
      "usage: run-shard.ts <node|browser> <index> [--timings <dir>]",
    );
  }
  const kind: Kind = kindArg;
  const index = Number(indexArg);
  const counts = {
    node: count("NODE_SHARDS"),
    browser: count("BROWSER_SHARDS"),
  };
  if (!(index >= 1 && index <= counts[kind])) {
    throw new Error(`${kind} shard ${indexArg} is outside 1..${counts[kind]}`);
  }
  const total = process.env.SHARD_TOTAL;
  if (total !== undefined && Number(total) !== counts[kind]) {
    throw new Error(
      `the matrix has ${total} ${kind} shards and ${kind === "node" ? "NODE" : "BROWSER"}_SHARDS says ${counts[kind]}`,
    );
  }

  const files = discover(projectRoot);
  const timings = readTimings(timingsDir);
  const shards = plan(files, timings, counts);
  console.log("The split of this run:");
  for (const shard of shards) {
    console.log(`  ${describeShard(shard)}`);
  }
  const split = coverageGaps(
    files.map((file) => file.path),
    shards.map((shard) => shard.files.map((file) => file.path)),
  );
  let ok = true;
  if (split.missing.length + split.extra.length + split.repeated.length > 0) {
    console.error(
      `::error::The split doesn't run every test file once. No shard runs: ${split.missing.join(", ") || "none"}. Repeated: ${split.repeated.join(", ") || "none"}. Unknown: ${split.extra.join(", ") || "none"}.`,
    );
    ok = false;
  }

  const shard = shards.find((s) => s.kind === kind && s.index === index)!;
  console.log(`\nThis shard, ${describeShard(shard)}:`);
  for (const file of shard.files) {
    console.log(`  ${file.path}`);
  }

  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  const bin = (name: string) => join(projectRoot, "node_modules", ".bin", name);
  const ran: Ran = { files: [], timings: {}, tests: {} };
  const vitestFiles = shard.files.filter((f) => f.runner === "vitest");
  const playwright = shard.files.filter((f) => f.runner === "playwright");

  if (kind === "browser") {
    const started = process.env.CI_BUILD_DIR;
    ok =
      (started
        ? awaitBuild(join(projectRoot, started))
        : run("build", process.execPath, [
            "tests/desktop/stack.ts",
            "--build-only",
          ])) && ok;
  }
  if (playwright.length > 0) {
    const report = join(OUT, "playwright.json");
    ok =
      run(
        "playwright",
        bin("playwright"),
        [
          "test",
          "-c",
          "tests/e2e",
          `--reporter=${process.env.CI ? "github" : "list"},json`,
          ...playwright.map((f) => f.path),
        ],
        { PLAYWRIGHT_JSON_OUTPUT_FILE: report },
      ) && ok;
    if (existsSync(report)) {
      const result = playwrightRan(report);
      ran.files.push(...result.files);
      Object.assign(ran.timings, result.timings);
      Object.assign(ran.tests, result.tests);
    }
  }
  // Coverage measures the reducers only (vitest.config.ts), and its
  // instrumentation slows every test in the process, so the reducer tests run
  // with it, by themselves, and the shard's other files run without it.
  const runVitest = (label: string, files: TestFile[], coverage: boolean) => {
    const report = join(OUT, `${label}.json`);
    const args = [
      "run",
      "--reporter=default",
      "--reporter=./scripts/ci/vitest-reporter.ts",
      "--reporter=./tests/harness/seed-reporter.ts",
    ];
    if (coverage) {
      args.push("--coverage", "--passWithNoTests");
    }
    if (kind === "browser") {
      args.push("--no-file-parallelism");
    } else {
      args.push(`--maxWorkers=${availableParallelism()}`);
    }
    // With no file named, Vitest would run every file; --dir keeps an empty
    // reducer group to the folder where reducer tests live.
    args.push(
      ...(files.length > 0
        ? files.map((f) => f.path)
        : ["--dir", "document-models"]),
    );
    ok =
      run(label, bin("vitest"), args, {
        CI_VITEST_REPORT: report,
        ...(kind === "browser" ? { TICKET_LANDIA_STACK_TESTS: "1" } : {}),
      }) && ok;
    if (existsSync(report)) {
      const result = vitestRan(report);
      ran.files.push(...result.files);
      Object.assign(ran.timings, result.timings);
      Object.assign(ran.tests, result.tests);
    }
  };
  const reducers = vitestFiles.filter((f) => inCoverageGroup(f.path));
  const others = vitestFiles.filter((f) => !inCoverageGroup(f.path));
  if (shard.coverage) {
    runVitest("vitest-coverage", reducers, true);
  }
  if (others.length > 0) {
    runVitest("vitest", others, false);
  }

  const own = coverageGaps(
    shard.files.map((f) => f.path),
    [ran.files],
  );
  if (own.missing.length + own.extra.length + own.repeated.length > 0) {
    console.error(
      `::error::This shard didn't run exactly its files. Not run (or every test skipped): ${own.missing.join(", ") || "none"}. Run but not assigned: ${own.extra.join(", ") || "none"}.`,
    );
    ok = false;
  }
  writeFileSync(
    join(OUT, `timings-${kind}-${index}.json`),
    `${JSON.stringify({ files: ran.timings, tests: ran.tests }, null, 2)}\n`,
  );
  console.log(`\n${kind} shard ${index}: ${ok ? "passed" : "failed"}`);
  return ok ? 0 : 1;
}

process.exitCode = main();
