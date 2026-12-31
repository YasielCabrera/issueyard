// The runner's Vitest config. The topology tests share one Renown double and
// one set of provisioned identities, so they run in one process, in order.
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    include: ["tests/topology/**/*.test.ts"],
    tags: [
      { name: "slow", description: "Too long for CI's two-minute budget" },
    ],
    exclude: ["tests/topology/images.test.ts"],
    fileParallelism: false,
    isolate: false,
    maxWorkers: 1,
  },
});
