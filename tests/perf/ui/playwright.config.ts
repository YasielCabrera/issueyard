// The browser rows of 06 "Performance budgets" (AC 06-26), against the
// desktop host in CI mode with the seeded 2,000- and 10,000-ticket workspace
// (./world.ts). `pnpm test:perf:ui` builds first, like `pnpm e2e`.
import { defineConfig } from "@playwright/test";

// Its own ports, so a run beside `pnpm e2e` doesn't collide; the variables
// still move them.
process.env.TICKET_LANDIA_TEST_SWITCHBOARD_PORT ??= "17979";
process.env.TICKET_LANDIA_TEST_CONNECT_PORT ??= "16979";

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.e2e.ts",
  outputDir: "../../../.ph/perf-ui-results",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  timeout: 120_000,
  // Seeding and the six measurements fit well inside the perf job's
  // five-minute stop; a hang fails here first.
  globalTimeout: 8 * 60_000,
  expect: { timeout: 20_000 },
  use: {
    viewport: { width: 1440, height: 900 },
    ...(process.env.PW_CHROMIUM_PATH
      ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } }
      : { channel: "chromium" }),
    serviceWorkers: "block",
    trace: "retain-on-failure",
  },
});
