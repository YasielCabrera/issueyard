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
    ...(process.env.TICKET_LANDIA_SKIP_SLOW ? { tagsFilter: ["!slow"] } : {}),
    exclude: ["tests/topology/images.test.ts"],
    fileParallelism: false,
    isolate: false,
    maxWorkers: 1,
    testTimeout: 120_000,
    hookTimeout: 300_000,
  },
});
