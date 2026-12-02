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

export default defineConfig({
  testDir: ".",
  testMatch: "**/*.e2e.ts",
  outputDir: "../../.ph/e2e-results",
  // References a person approves (16 "Reference screenshots"), one per name.
  snapshotPathTemplate: "{testDir}/references/{arg}{ext}",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  reporter: process.env.CI ? "github" : "list",
  // Connect's first paint in a new browser context takes about 3 s on a
  // developer machine and longer on a two-core CI runner, so the default 5 s
  // is too short for an assertion that waits for the shell.
  timeout: 90_000,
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
    { name: "connect", testIgnore: "desktop/**" },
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
