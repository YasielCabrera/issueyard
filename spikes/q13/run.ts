// Q13, browser part: do the Web Notification API and navigator.setAppBadge
// work in the target browsers? Run with
//   node --import ./tests/harness/register-native-ts.mjs spikes/q13/run.ts
//
// For each browser and mode (headless, headed), a page served from 127.0.0.1
// (a secure context) records what the page can see, once with the
// notifications permission granted through the context and once left at the
// browser's default. One JSON line per run, then results.json. A script
// cannot see the OS notification or the taskbar badge; README.md says what a
// person checks.
import { createServer } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  chromium,
  firefox,
  webkit,
  type BrowserType,
  type LaunchOptions,
  type Page,
} from "playwright-core";

const HERE = path.join(process.cwd(), "spikes", "q13");

type Target = { name: string; type: BrowserType; launch: LaunchOptions };

const TARGETS: Target[] = [
  { name: "chromium", type: chromium, launch: {} },
  { name: "chrome", type: chromium, launch: { channel: "chrome" } },
  { name: "msedge", type: chromium, launch: { channel: "msedge" } },
  { name: "firefox", type: firefox, launch: {} },
  { name: "webkit", type: webkit, launch: {} },
];

type Probe = {
  notificationInWindow: boolean;
  permission: string | null;
  show: "fired" | "error" | "timeout" | "not-run";
  showMs: number | null;
  showError: string | null;
  setAppBadgeInNavigator: boolean;
  clearAppBadgeInNavigator: boolean;
  setAppBadge: string;
  clearAppBadge: string;
  secureContext: boolean;
  userAgent: string;
};

function probe(page: Page): Promise<Probe> {
  return page.evaluate(async (): Promise<Probe> => {
    const out: Probe = {
      notificationInWindow: "Notification" in window,
      permission: null,
      show: "not-run",
      showMs: null,
      showError: null,
      setAppBadgeInNavigator: "setAppBadge" in navigator,
      clearAppBadgeInNavigator: "clearAppBadge" in navigator,
      setAppBadge: "not-run",
      clearAppBadge: "not-run",
      secureContext: window.isSecureContext,
      userAgent: navigator.userAgent,
    };
    const nav = navigator as Navigator & {
      setAppBadge?: (n?: number) => Promise<void>;
      clearAppBadge?: () => Promise<void>;
    };
    if (out.notificationInWindow) {
      out.permission = Notification.permission;
      const started = performance.now();
      out.show = await new Promise<Probe["show"]>((resolve) => {
        const timer = setTimeout(() => resolve("timeout"), 3000);
        try {
          const n = new Notification("q13", { body: "q13 spike" });
          n.addEventListener("show", () => {
            clearTimeout(timer);
            out.showMs = Math.round(performance.now() - started);
            resolve("fired");
            n.close();
          });
          n.addEventListener("error", () => {
            clearTimeout(timer);
            resolve("error");
          });
        } catch (e) {
          clearTimeout(timer);
          out.showError = String(e);
          resolve("error");
        }
      });
    }
    if (nav.setAppBadge) {
      try {
        await nav.setAppBadge(3);
        out.setAppBadge = "resolved";
      } catch (e) {
        out.setAppBadge = `threw ${String(e)}`;
      }
    } else out.setAppBadge = "missing";
    if (nav.clearAppBadge) {
      try {
        await nav.clearAppBadge();
        out.clearAppBadge = "resolved";
      } catch (e) {
        out.clearAppBadge = `threw ${String(e)}`;
      }
    } else out.clearAppBadge = "missing";
    return out;
  });
}

async function run(
  target: Target,
  headless: boolean,
  grant: boolean,
  url: string,
) {
  const row: Record<string, unknown> = {
    browser: target.name,
    headless,
    granted: grant,
  };
  let browser;
  try {
    browser = await target.type.launch({ ...target.launch, headless });
  } catch (e) {
    return { ...row, status: "not-launched", error: String(e).split("\n")[0] };
  }
  try {
    row.version = browser.version();
    const context = await browser.newContext();
    if (grant) {
      try {
        await context.grantPermissions(["notifications"], { origin: url });
        row.grantPermissions = "ok";
      } catch (e) {
        row.grantPermissions = `unsupported: ${String(e).split("\n")[0]}`;
      }
    }
    const page = await context.newPage();
    await page.goto(url);
    return { ...row, status: "ok", ...(await probe(page)) };
  } catch (e) {
    return { ...row, status: "error", error: String(e).split("\n")[0] };
  } finally {
    await browser.close();
  }
}

const server = createServer((_, res) => {
  res.setHeader("content-type", "text/html");
  res.end("<!doctype html><title>q13</title><body>q13</body>");
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
const { port } = server.address() as { port: number };
const url = `http://127.0.0.1:${port}/`;

const results: unknown[] = [];
for (const target of TARGETS) {
  for (const headless of [true, false]) {
    for (const grant of [true, false]) {
      const row = await run(target, headless, grant, url);
      results.push(row);
      console.log(JSON.stringify(row));
    }
  }
}
server.close();

mkdirSync(HERE, { recursive: true });
writeFileSync(
  path.join(HERE, "results.json"),
  `${JSON.stringify({ ranOn: new Date().toISOString().slice(0, 10), platform: process.platform, results }, null, 2)}\n`,
);
