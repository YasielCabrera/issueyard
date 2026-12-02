import { createServer } from "node:net";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";
import {
  REPO_ROOT,
  projectFeatureFlags,
} from "../../../tests/harness/switchboard/index.js";

const SPIKE_CONNECT_DIR = join(REPO_ROOT, "spikes/q18/connect");

export type ConnectSighting = {
  url: string;
  /** Each operation as useDocumentOperations returns it to a Connect page. */
  operations: Record<string, unknown>[];
  /** The text Connect's RevisionHistory view renders for the same operations. */
  revisionHistoryText: string;
  consoleErrors: string[];
};

type ConnectRunner = {
  hostSchema: { parse(host: unknown): unknown };
  dev(host: unknown, ctx: unknown): Promise<{ shutdown: () => Promise<void> }>;
};

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (typeof address === "object" && address) {
          resolve(address.port);
        } else {
          reject(new Error("no port"));
        }
      });
    });
  });
}

/**
 * Starts `ph run connect dev`'s own runner on a host defined here, not in
 * hosts/: this folder is its project, so Connect loads only the throwaway
 * model, and routes/ holds the page that prints the history. Connect points
 * at the Renown double through `connect.renown.url` and attaches the
 * Switchboard's drive as a default drive.
 */
export async function observeInConnect(options: {
  renownUrl: string;
  driveUrl: string;
  documentId: string;
  expectedOperations: number;
  timeoutMs?: number;
}): Promise<ConnectSighting> {
  const projectConfig = JSON.parse(
    readFileSync(join(REPO_ROOT, "powerhouse.config.json"), "utf8"),
  ) as { connect: Record<string, unknown> };
  const port = await freePort();
  const runner =
    (await import("@powerhousedao/ph-cli/runners/connect")) as unknown as ConnectRunner;
  const host = runner.hostSchema.parse({
    name: "q18-spike-connect",
    runner: {
      module: "@powerhousedao/ph-cli/runners/connect",
      port,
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
        defaultDrives: [{ url: options.driveUrl }],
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
      // The dev server finds no reactor worker bundle for a project outside
      // the root, so Connect runs its reactor on the page.
      backends: { main: { kind: "in-process" } },
    },
  });

  const previousCwd = process.cwd();
  process.chdir(SPIKE_CONNECT_DIR);
  let handle: Awaited<ReturnType<ConnectRunner["dev"]>> | undefined;
  const browser = await chromium.launch({ headless: true });
  try {
    handle = await runner.dev(host, {
      projectRoot: SPIKE_CONNECT_DIR,
      verb: "dev",
      env: { ...process.env },
    });
    const url = `http://127.0.0.1:${port}/q18/${options.documentId}`;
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
    page.on("response", (response) => {
      if (response.status() >= 500) {
        void response
          .text()
          .then((body) =>
            consoleErrors.push(
              `${response.status()} ${response.url()}: ${body.slice(0, 600)}`,
            ),
          )
          .catch(() => undefined);
      }
    });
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
        .waitForFunction(
          (expected) => {
            const pre = document.querySelector("#q18-operations");
            return Number(pre?.getAttribute("data-count") ?? 0) >= expected;
          },
          options.expectedOperations,
          { timeout: (options.timeoutMs ?? 180_000) / 3, polling: 500 },
        )
        .then(() => true)
        .catch(() => false);
    }
    if (!ready) {
      const body = (await page.innerText("body").catch(() => "")).slice(
        0,
        1500,
      );
      throw new Error(
        `Connect never showed ${options.expectedOperations} operations.\nPage: ${body}\nConsole: ${consoleErrors.slice(-8).join("\n")}`,
      );
    }
    const operations = JSON.parse(
      (await page.textContent("#q18-operations")) ?? "[]",
    ) as Record<string, unknown>[];
    await page
      .waitForFunction(
        () =>
          !document
            .querySelector("#q18-revision-history")
            ?.textContent?.includes("Loading operations"),
        undefined,
        { timeout: 20_000, polling: 500 },
      )
      .catch(() => undefined);
    const revisionHistoryText =
      (await page.innerText("#q18-revision-history").catch(() => "")) ?? "";
    return { url, operations, revisionHistoryText, consoleErrors };
  } finally {
    await browser.close();
    await handle?.shutdown();
    process.chdir(previousCwd);
  }
}
