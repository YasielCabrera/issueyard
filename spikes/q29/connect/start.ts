import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import {
  REPO_ROOT,
  projectFeatureFlags,
} from "../../../tests/harness/switchboard/index.js";

const SPIKE_CONNECT_DIR = join(REPO_ROOT, "spikes/q29/connect");

type ConnectRunner = {
  hostSchema: { parse(host: unknown): unknown };
  dev(host: unknown, ctx: unknown): Promise<{ shutdown: () => Promise<void> }>;
};

export type SpikeConnect = {
  page: Page;
  backend: "worker" | "in-process";
  consoleErrors: string[];
  stop(): Promise<void>;
};

/**
 * Starts `ph run connect dev`'s own runner on a host defined here, with this
 * folder as the project (only the throwaway model, no default drive), opens
 * `/q29` in Playwright's Chromium and waits until Connect has a reactor
 * client. Connect boots with no drive; the spike attaches drives later.
 */
export async function startSpikeConnect(options: {
  port: number;
  renownUrl: string;
  backend: "worker" | "in-process";
  timeoutMs?: number;
}): Promise<SpikeConnect> {
  const projectConfig = JSON.parse(
    readFileSync(join(REPO_ROOT, "powerhouse.config.json"), "utf8"),
  ) as { connect: Record<string, unknown> };
  const runner =
    (await import("@powerhousedao/ph-cli/runners/connect")) as unknown as ConnectRunner;
  const host = runner.hostSchema.parse({
    name: "q29-spike-connect",
    runner: {
      module: "@powerhousedao/ph-cli/runners/connect",
      port: options.port,
      host: "127.0.0.1",
      strictPort: true,
      routes: "routes",
      plugins: [],
    },
    config: {
      ...projectConfig.connect,
      renown: {
        ...(projectConfig.connect.renown as object),
        url: options.renownUrl,
      },
      drives: {
        ...(projectConfig.connect.drives as object),
        defaultDrives: [],
      },
      app: {
        logLevel: "warn",
        basePath: "/",
        offline: false,
        studioMode: false,
      },
    },
    reactor: {
      protocol: { featureFlags: projectFeatureFlags() },
      backends: { main: { kind: options.backend } },
    },
  });

  const previousCwd = process.cwd();
  process.chdir(SPIKE_CONNECT_DIR);
  let handle: Awaited<ReturnType<ConnectRunner["dev"]>> | undefined;
  let browser: Browser | undefined;
  const stop = async () => {
    await browser?.close().catch(() => undefined);
    await handle?.shutdown().catch(() => undefined);
    process.chdir(previousCwd);
  };
  try {
    handle = await runner.dev(host, {
      projectRoot: SPIKE_CONNECT_DIR,
      verb: "dev",
      env: { ...process.env },
    });
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    const consoleErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error") {
        consoleErrors.push(message.text().slice(0, 400));
      }
    });
    page.on("pageerror", (error) =>
      consoleErrors.push(String(error).slice(0, 400)),
    );
    const url = `http://127.0.0.1:${options.port}/q29`;
    // Vite optimizes Connect's dependencies on the first visit and can fail
    // that visit's dynamic imports; a reload then loads the optimized ones.
    let ready = false;
    for (let attempt = 0; attempt < 3 && !ready; attempt++) {
      if (attempt === 0) {
        await page.goto(url, { waitUntil: "domcontentloaded" });
      } else {
        await page.reload({ waitUntil: "domcontentloaded" });
      }
      ready = await page
        .waitForSelector('#q29[data-ready="true"]', {
          timeout: (options.timeoutMs ?? 180_000) / 3,
        })
        .then(() => true)
        .catch(() => false);
    }
    if (!ready) {
      const body = (await page.innerText("body").catch(() => "")).slice(
        0,
        1500,
      );
      throw new Error(
        `Connect (${options.backend}) never got a reactor client.\nPage: ${body}\nConsole: ${consoleErrors.slice(-8).join("\n")}`,
      );
    }
    return { page, backend: options.backend, consoleErrors, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}
