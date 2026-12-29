import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  // The tsconfig's paths, e.g. document-models/*, which tests import.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    // Let workers write directly to stdout/stderr. A reactor can still log
    // during shutdown, after Vitest closes its console RPC channel.
    disableConsoleIntercept: true,
    // Reuse transformed modules on local reruns. CI always starts fresh.
    fsModuleCache: !process.env.CI,
    // Vetra Code sources kept as reference for packages/plan-anchors.
    // `*.staging.*` reach the GitHub sandbox; only `pnpm test:staging`
    // (the nightly job) runs them, so CI's other jobs never reach the network.
    exclude: [
      ...configDefaults.exclude,
      "tests/fixtures/plan-anchors/**",
      // node:test files the release workflow runs with `node --test`.
      ".github/**",
      ...(process.env.ISSUEYARD_STAGING ? [] : ["**/*.staging.*"]),
      // The perf suites time queries, so they run alone: `pnpm test:perf`
      // (the `perf` job) sets ISSUEYARD_PERF. The suite-duration test
      // runs `pnpm test` itself: `pnpm test:duration` (the `slow` job).
      ...(process.env.ISSUEYARD_PERF ? [] : ["tests/perf/server/**"]),
      ...(process.env.ISSUEYARD_SUITE_DURATION ? [] : ["tests/duration/**"]),
    ],
    tags: [
      {
        name: "slow",
        description:
          'Too long for CI\'s two-minute budget (AGENTS.md, "CI under two minutes"). ISSUEYARD_SKIP_SLOW=1 skips it.',
      },
    ],
    ...(process.env.ISSUEYARD_SKIP_SLOW ? { tagsFilter: ["!slow"] } : {}),
    // CI runs two workers, one per core of the runner (4 vCPUs on a public
    // repository's ubuntu-latest, 2 cores with SMT). The suites are
    // CPU-bound: four workers ran them 0-12% faster but made the longest
    // file, tests/api/members.test.ts, take twice as long (48 s to 106 s).
    // A test that does real work there shares its core, and `pnpm test`
    // runs two workers next to the stacks the slow tests start, so both get
    // 15 s instead of the 5 s default.
    testTimeout: 15_000,
    // An afterAll that stops several reactors one by one ran past the 10 s
    // default under a loaded `pnpm test` (tests/sync/numbers.test.ts).
    hookTimeout: 30_000,
    ...(process.env.CI ? { maxWorkers: 2 } : {}),
    coverage: {
      provider: "v8",
      include: [
        "document-models/**/src/reducers/**",
        "document-models/**/v*/modules/**",
      ],
      thresholds: {
        lines: 95,
        branches: 95,
        functions: 95,
        statements: 95,
      },
    },
  },
});
