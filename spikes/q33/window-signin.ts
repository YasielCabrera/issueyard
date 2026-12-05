// Q33 items 1 and 4, in the native window: signs in through the Renown double
// without a manual step and checks that the claim lands. Starts `ph run
// desktop dev` with RENOWN_URL at the double and WebView2's DevTools port
// open, then drives the window's own page.
//
//   node --import ./tests/harness/register-native-ts.mjs spikes/q33/window-signin.ts
//
// The window's sign-in goes through `window.phDesktop.openExternal` (the
// shell opens the double's console page in the default browser) and the
// double's console session, so this opens a browser tab on the double's
// loopback page. The script approves the session through the double's HTTP
// API, as a person would on the page.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { t } from "../../ui/strings/index.ts";
import { RenownDouble } from "../../tests/harness/renown/index.ts";
import { CONNECT_URL, startDevWindow, SWITCHBOARD_URL } from "./window-dev.ts";
import {
  cleanup,
  keychainEntriesPresent,
  phDir,
  report,
  requireDevIdentifier,
  waitFor,
} from "./window-lib.ts";

requireDevIdentifier();
await cleanup();

type Shell = {
  openExternal: (url: string) => Promise<unknown>;
};
declare global {
  interface Window {
    phDesktop?: Shell;
    __opened?: { url: string; outcome: string }[];
  }
}

const renown = await RenownDouble.start();
const owner = renown.account("owner", { username: "Owner" });
const installRecord = path.join(phDir, "install.json");
const result: Record<string, unknown> = {};
let devWindow: Awaited<ReturnType<typeof startDevWindow>> | undefined;

try {
  devWindow = await startDevWindow({ RENOWN_URL: renown.url });
  const { page, browser } = devWindow;

  const origins = new Map<string, number>();
  page.on("request", (request) => {
    if (!request.url().startsWith(SWITCHBOARD_URL)) return;
    void request.allHeaders().then((headers) => {
      const origin = headers.origin || "(none)";
      origins.set(origin, (origins.get(origin) ?? 0) + 1);
    });
  });

  await page.goto(`${CONNECT_URL}/onboarding`);
  const signIn = page.getByRole("button", { name: t("onboarding.signIn") });
  await signIn.waitFor({ timeout: 60_000 });
  result.startedOn = page.url();
  result.offersOpenExternal = await page.evaluate(
    () => typeof window.phDesktop?.openExternal === "function",
  );
  await page.evaluate(() => {
    const shell = window.phDesktop;
    if (!shell) return;
    const original = shell.openExternal;
    window.__opened = [];
    shell.openExternal = async (url: string) => {
      const entry = { url, outcome: "pending" };
      window.__opened?.push(entry);
      try {
        const value = await original(url);
        entry.outcome = "resolved";
        return value;
      } catch (error) {
        entry.outcome = `rejected: ${String(error)}`;
        throw error;
      }
    };
  });
  const opened = () =>
    page.evaluate(() => (window.__opened ?? []).map((entry) => ({ ...entry })));

  await signIn.click();
  const consoleUrl = await waitFor(
    "the shell to open the console page",
    async () => (await opened())[0]?.url,
    30_000,
    500,
  );
  result.consoleUrlOrigin = new URL(consoleUrl).origin;
  result.consoleUrlIsTheDouble = consoleUrl.startsWith(renown.url);
  await renown.approveConsole(consoleUrl, "owner");

  await waitFor(
    "the claim to write install.json",
    () => existsSync(installRecord),
    90_000,
    1000,
  );
  const record = JSON.parse(readFileSync(installRecord, "utf8")) as {
    address?: string;
  };
  result.installRecord = record;
  result.claimedAddressIsTheDoublesOwner =
    record.address?.toLowerCase() === owner.toLowerCase();

  const done = page.getByText(t("onboarding.workspace.title"));
  const approve = page.getByRole("link", {
    name: t("onboarding.hostKey.approve"),
  });
  await done.or(approve).waitFor({ timeout: 60_000 });
  if (await approve.isVisible()) {
    await approve.click();
    const entries = await waitFor(
      "the shell to open the host-key approval",
      async () => {
        const all = await opened();
        return all.length > 1 ? all : undefined;
      },
      30_000,
      500,
    );
    const approveUrl = entries[1]?.url ?? "";
    await renown.approveConsole(approveUrl, "owner");
    await done.waitFor({ timeout: 90_000 });
    result.hostKeyDelegated = true;
  } else {
    result.hostKeyDelegated = "already delegated";
  }
  result.openExternalCalls = await opened();
  result.windowStayedOn = page.url();
  result.windowPages = browser
    .contexts()
    .flatMap((context) => context.pages())
    .map((candidate) => candidate.url());
  result.keychainItemsWhileRunning = keychainEntriesPresent();
  result.pageOrigin = await page.evaluate(() => location.origin);
  await new Promise((resolve) => setTimeout(resolve, 1500));
  result.originHeaderSeenBySwitchboard = Object.fromEntries(origins);
  result.consoleApprovals = renown.consoleApprovals.map((approval) => ({
    account: approval.name,
    address: approval.address,
  }));
  result.shellOutputTail = devWindow
    .output()
    .split(/\r?\n/)
    .filter((line) => /bootstrap|claim|host_key|host-key/i.test(line))
    .slice(-12);
} catch (error) {
  result.error = String(error);
  const page = devWindow?.browser.contexts()[0]?.pages()[0];
  result.pageTextOnFailure = await page
    ?.locator("body")
    .innerText({ timeout: 3000 })
    .catch(() => undefined);
} finally {
  devWindow?.stop();
  await renown.stop();
}
const cleaned = await cleanup();

report({
  probe: "q33-window-signin",
  pass:
    result.claimedAddressIsTheDoublesOwner === true &&
    result.offersOpenExternal === true &&
    (result.keychainItemsWhileRunning as string[] | undefined)?.length === 2 &&
    cleaned.leftovers.length === 0,
  powerhouse: "6.3.0-dev.17",
  shell: "ph-desktop-shell 0.1.2, tauri 2.13.0",
  date: new Date().toISOString().slice(0, 10),
  ...result,
  cleanup: cleaned,
});
