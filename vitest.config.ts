import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  // The tsconfig's paths, e.g. document-models/*, which tests import.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    // Vetra Code sources kept as reference for packages/plan-anchors.
    // `*.staging.*` reach the GitHub sandbox; only `pnpm test:staging`
    // (the nightly job) runs them, so CI's other jobs never reach the network.
    exclude: [
      ...configDefaults.exclude,
      "tests/fixtures/plan-anchors/**",
      // node:test files the release workflow runs with `node --test`.
      ".github/**",
      ...(process.env.TICKET_LANDIA_STAGING ? [] : ["**/*.staging.*"]),
      // The perf suites time queries, so they run alone: `pnpm test:perf`
      // (the `perf` job) sets TICKET_LANDIA_PERF. The suite-duration test
      // runs `pnpm test` itself: `pnpm test:duration` (the `slow` job).
      ...(process.env.TICKET_LANDIA_PERF ? [] : ["tests/perf/server/**"]),
      ...(process.env.TICKET_LANDIA_SUITE_DURATION
        ? []
        : ["tests/duration/**"]),
    ],
    tags: [
      {
        name: "slow",
        description:
          'Too long for CI\'s two-minute budget (AGENTS.md, "CI under two minutes"). TICKET_LANDIA_SKIP_SLOW=1 skips it.',
      },
    ],
    ...(process.env.TICKET_LANDIA_SKIP_SLOW ? { tagsFilter: ["!slow"] } : {}),
    // GitHub's runners have two cores, where Vitest's default is one worker.
    // Two workers share them, so a test that does real work runs at half
    // speed there. `pnpm test` also runs two workers next to the stacks the
    // slow tests start, so both get 15 s instead of the 5 s default.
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
