// Q33, also observed: why does a second Connect tab in one browser profile
// stay on "Waiting for another Connect tab"?
//
// Usage: node --import ./tests/harness/register-native-ts.mjs spikes/q33/second-tab.ts
// Starts the desktop host in CI mode, opens Connect in one tab, waits for it
// to boot, opens a second tab in the same browser context, and prints for
// each tab: the worker lines of its console, its Web Locks (held and
// pending), its banner, and the browser's worker targets (CDP).
import { chromium, type Page } from "@playwright/test";
import {
  buildDesktopStack,
  startDesktopStack,
} from "../../tests/desktop/stack.ts";
import { RenownDouble } from "../../tests/harness/renown/index.ts";

const WAITING = "Waiting for another Connect tab";

async function snapshot(page: Page) {
  return page.evaluate(async (waiting) => {
    const locks = await navigator.locks.query();
    const names = (list: LockInfo[] | undefined) =>
      (list ?? []).map(
        (l) => `${l.name} (${l.mode}, ${l.clientId?.slice(0, 8)})`,
      );
    return {
      waiting: document.body.innerText.includes(waiting),
      held: names(locks.held),
      pending: names(locks.pending),
      gen: Object.keys(localStorage)
        .filter((k) => /gen|worker/i.test(k))
        .map((k) => `${k}=${localStorage.getItem(k)}`),
    };
  }, WAITING);
}

buildDesktopStack();
const renown = await RenownDouble.start();
const stack = await startDesktopStack({
  switchboardPort: 17_879,
  connectPort: 16_879,
  renownUrl: renown.url,
});
const browser = await chromium.launch({ channel: "chromium" });
try {
  const context = await browser.newContext();
  const lines: string[] = [];
  const open = async (label: string) => {
    const page = await context.newPage();
    page.on("console", (m) => {
      if (/worker|lock|storage|retir|gen/i.test(m.text())) {
        lines.push(`${label}: ${m.text().slice(0, 200)}`);
      }
    });
    await page.goto(`${stack.connectUrl}/onboarding`);
    return page;
  };
  const first = await open("tab1");
  await first.getByText(/Sign in with Renown|Sign-in needs/).waitFor();
  await first.waitForTimeout(3000);
  const alone = await snapshot(first);
  const second = await open("tab2");
  await second.waitForTimeout(15_000);
  const cdp = await browser.newBrowserCDPSession();
  const { targetInfos } = (await cdp.send("Target.getTargets")) as {
    targetInfos: { type: string; url: string; title: string }[];
  };
  console.log(
    JSON.stringify(
      {
        tab1Alone: alone,
        tab1: await snapshot(first),
        tab2: await snapshot(second),
        workers: targetInfos
          .filter((t) => t.type.includes("worker"))
          .map(
            (t) =>
              `${t.type} ${t.title} ${t.url.replace(stack.connectUrl, "")}`,
          ),
        console: lines,
      },
      null,
      2,
    ),
  );
  // What closing the first tab does to the second.
  await first.close();
  await second.waitForTimeout(8000);
  console.log("after closing tab1:", JSON.stringify(await snapshot(second)));
  // Every tab closed: the worker ends, and the next tab starts a new one.
  await second.close();
  const third = await open("tab3");
  await third.getByText(/Sign in with Renown|Sign-in needs/).waitFor();
  console.log(
    "a new tab after closing both:",
    JSON.stringify(await snapshot(third)),
  );
} finally {
  await browser.close();
  await stack.stop();
  await renown.stop();
}
