// End-to-end tests (16 "Layers"). The `connect` project runs against the
// built Connect that the standalone connect host serves. The `desktop`
// project runs tests/e2e/desktop/ against the desktop host in CI mode, which
// its fixture (desktop/fixture.ts) starts with the Renown double. `pnpm e2e`
// builds both first (`tests/desktop/stack.ts --build-only`), so the fixture
// never rebuilds Connect under the running connect server.
import { readFileSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const config = JSON.parse(
  readFileSync(
    new URL("../../powerhouse.config.json", import.meta.url),
    "utf8",
  ),
) as { studio: { port: number } };
// TICKET_LANDIA_TEST_STANDALONE_PORT moves the standalone Connect, for a run
// beside another stack on the configured port.
const port = Number(
  process.env.TICKET_LANDIA_TEST_STANDALONE_PORT ?? config.studio.port,
);

// One folder of screenshots per run (tests/e2e/screens.ts). The runner
// loads this file first and its workers inherit the variable, so every
// worker writes to the runner's folder.
process.env.TICKET_LANDIA_SCREENS ??= `.ph/screens/${new Date().toISOString().replace(/[:.]/g, "-")}`;

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.e2e.ts",
  outputDir: "../../.ph/e2e-results",
  // References a person approves (16 "Reference screenshots"), one per name.
  snapshotPathTemplate: "{testDir}/references/{arg}{ext}",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  // Tests tagged @slow are too long for CI's two-minute budget (AGENTS.md,
  // "CI under two minutes"); TICKET_LANDIA_SKIP_SLOW=1 skips them.
  grepInvert: process.env.TICKET_LANDIA_SKIP_SLOW ? /@slow/ : undefined,
  reporter: process.env.CI ? "github" : "list",
  // Connect's first paint in a new browser context takes about 3 s on a
  // developer machine and longer on a two-core CI runner, so the default 5 s
  // is too short for an assertion that waits for the shell.
  timeout: 90_000,
  // A run that hangs (a worker that never exits, a stack that never stops)
  // fails by itself instead of holding CI. The suite takes well under half
  // of this on a developer machine.
  globalTimeout: 60 * 60_000,
  expect: { timeout: 20_000, toHaveScreenshot: { maxDiffPixelRatio: 0.005 } },
  use: {
    baseURL: `http://localhost:${port}`,
    viewport: { width: 1440, height: 900 },
    // Playwright's Chromium in new headless mode (`playwright install chromium
    // --no-shell`), unless PW_CHROMIUM_PATH names another build.
    ...(process.env.PW_CHROMIUM_PATH
      ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } }
      : { channel: "chromium" }),
    // The service worker would serve a stale build between runs.
    serviceWorkers: "block",
    trace: "retain-on-failure",
  },
  projects: [
    // Each connect test opens its own page against the one static server, so
    // CI's shards can split these by test rather than by file.
    { name: "connect", testIgnore: "desktop/**", fullyParallel: true },
    { name: "desktop", testMatch: "desktop/**/*.e2e.ts" },
  ],
  webServer: {
    command: `pnpm exec ph-cli run connect serve --port ${port}`,
    cwd: "../..",
    url: `http://localhost:${port}/`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
