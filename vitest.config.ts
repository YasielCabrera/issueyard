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
      ...(process.env.TICKET_LANDIA_STAGING ? [] : ["**/*.staging.*"]),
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
    // speed there: the 5 s default timeout becomes 15 s.
    ...(process.env.CI ? { maxWorkers: 2, testTimeout: 15_000 } : {}),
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
