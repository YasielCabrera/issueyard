import { defineConfig } from "vitest/config";

export default defineConfig({
  // The tsconfig's paths, e.g. document-models/*, which tests import.
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    // Files and the tests in each file run in a random order, so a test that
    // depends on another's state fails. The seed reporter prints the seed of
    // a failed run; --sequence.seed replays it.
    sequence: { shuffle: { files: true, tests: true } },
    reporters: ["default", "./tests/harness/seed-reporter.ts"],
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
