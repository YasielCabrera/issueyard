// Runs one verification journey (scripts/verify.sh sets the variables). Same
// browser and desktop fixture as tests/e2e/playwright.config.ts, with every
// screenshot, video and trace kept as evidence under the run's folder.
import path from "node:path";
import { defineConfig } from "@playwright/test";

const runDir = process.env.VERIFY_RUN_DIR;
if (!runDir)
  throw new Error("VERIFY_RUN_DIR is unset; start runs with scripts/verify.sh");
const runId = path.basename(runDir);

export default defineConfig({
  testDir: runDir,
  testMatch: "**/*.e2e.ts",
  outputDir: path.join(runDir, "results"),
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [
    ["list"],
    ["json", { outputFile: path.join(runDir, "report.json") }],
    ["html", { outputFolder: path.join(runDir, "report"), open: "never" }],
  ],
  // First run, host-key approval and seeding take most of a minute.
  timeout: 240_000,
  expect: { timeout: 20_000 },
  use: {
    viewport: { width: 1440, height: 900 },
    ...(process.env.PW_CHROMIUM_PATH
      ? { launchOptions: { executablePath: process.env.PW_CHROMIUM_PATH } }
      : { channel: "chromium" }),
    serviceWorkers: "block",
    screenshot: "on",
    video: "on",
    trace: "on",
  },
  projects: [
    {
      name: "verify",
      use: {
        // The fixture's data dir is .ph/ci-stacks/<name>-*, so cleanup.sh
        // can find this run's stack data after a hard stop.
        desktopOptions: { renownOnline: true, name: `verify-${runId}` },
      } as object,
    },
  ],
});
