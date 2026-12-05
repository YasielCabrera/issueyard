// Starts `ph run desktop dev`, the native window around the desktop stack
// that `pnpm exec ph-cli run desktop dev` opens, with WebView2's DevTools
// protocol on a local port so a probe can read and drive the window's page
// with Playwright. Used by the window-*.ts probes.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chromium, type Browser, type Page } from "playwright-core";
import {
  httpStatus,
  killByImage,
  killTree,
  root,
  shellDir,
  waitFor,
} from "./window-lib.ts";

export const SWITCHBOARD_URL = "http://127.0.0.1:7879";
export const CONNECT_URL = "http://127.0.0.1:6879";
const CDP_PORT = 9222;

export type DevWindow = {
  /** The page the window shows, at Connect's origin. */
  page: Page;
  browser: Browser;
  output: () => string;
  stop: () => void;
};

/** Node processes of the shell's own sidecar (`target\...\node.exe`) outlive a killed shell only briefly; this removes them by path. */
export function killSidecars() {
  spawnSync(
    "powershell",
    [
      "-NoProfile",
      "-Command",
      `Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -like '${shellDir.replaceAll("\\", "\\\\")}\\\\target\\\\*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }`,
    ],
    { stdio: "ignore" },
  );
}

export async function startDevWindow(
  env: Record<string, string | undefined> = {},
): Promise<DevWindow> {
  const chunks: string[] = [];
  const child: ChildProcess = spawn(
    "pnpm",
    ["exec", "ph-cli", "run", "desktop", "dev"],
    {
      cwd: root,
      shell: true,
      windowsHide: true,
      env: {
        ...process.env,
        WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${CDP_PORT}`,
        ...env,
      },
    },
  );
  for (const stream of [child.stdout, child.stderr]) {
    stream?.on("data", (chunk) => chunks.push(String(chunk)));
  }
  const stop = () => {
    killByImage("ticket-landia.exe");
    killTree(child.pid);
    killSidecars();
  };
  try {
    await waitFor(
      "the Switchboard's /health",
      async () => (await httpStatus(`${SWITCHBOARD_URL}/health`)) === 200,
      600_000,
      3000,
    );
    const browser = await chromium.connectOverCDP(
      `http://127.0.0.1:${CDP_PORT}`,
    );
    const page = await waitFor(
      "the window's page on Connect's origin",
      () =>
        browser
          .contexts()
          .flatMap((context) => context.pages())
          .find((candidate) => candidate.url().startsWith(CONNECT_URL)),
      120_000,
      1000,
    );
    return { page, browser, output: () => chunks.join(""), stop };
  } catch (error) {
    stop();
    throw error;
  }
}
