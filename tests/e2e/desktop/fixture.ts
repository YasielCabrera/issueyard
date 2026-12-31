// The desktop host in CI mode (16 "Layers"), for the `desktop` project: one
// Renown double and one stack per Playwright worker, both sides pointed at the
// double. A describe block that needs another stack sets `desktopOptions`,
// which starts a new worker.
import type { Browser, Page } from "@playwright/test";
import { expect, test as base } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  buildDesktopStack,
  type DesktopStack,
  freshDataDir,
  startDesktopStack,
} from "../../desktop/stack.js";
import { RenownDouble } from "../../harness/renown/index.js";

/** The stack's ports, which ISSUEYARD_TEST_SWITCHBOARD_PORT and ISSUEYARD_TEST_CONNECT_PORT move. */
export const SWITCHBOARD_PORT = Number(
  process.env.ISSUEYARD_TEST_SWITCHBOARD_PORT ?? 17879,
);
export const CONNECT_PORT = Number(
  process.env.ISSUEYARD_TEST_CONNECT_PORT ?? 16879,
);

/** The accounts the double's sign-in page offers. */
export const ACCOUNTS = {
  owner: { username: "Owner" },
  intruder: {},
} as const;
export type AccountName = keyof typeof ACCOUNTS;

/**
 * Restarts the stack as a start finds it once the host key's 7 days are over:
 * Renown no longer answers for the key, and the SDK has logged it out. Returns
 * the key.
 */
export async function lapseHostKey(desktop: Desktop): Promise<string> {
  const { address, appKey } = desktop.renown.consoleApprovals[0];
  await desktop.stack.stop();
  desktop.renown.revoke(address, appKey);
  writeFileSync(path.join(desktop.stack.dataDir, ".ph", ".renown.json"), "{}");
  await desktop.restart();
  return appKey;
}

/** The name each account gives in the first run's name step. */
export const DISPLAY_NAMES: Record<AccountName, string> = {
  owner: "Olive Owner",
  intruder: "Ivan Intruder",
};

export type Desktop = {
  renown: RenownDouble;
  /** The running stack; `restart()` replaces it. */
  stack: DesktopStack;
  /** Stops the stack and starts it again on the same data dir. */
  restart(): Promise<DesktopStack>;
  /** The lowercase address of each account. */
  address: Record<AccountName, `0x${string}`>;
};

export type DesktopOptions = {
  /** False starts the stack with the double unreachable, a machine without a network. */
  renownOnline: boolean;
  /** Names a stack of its own, for a file whose tests need a fresh install. */
  name?: string;
};

export const test = base.extend<
  object,
  { desktopOptions: DesktopOptions; desktop: Desktop }
>({
  desktopOptions: [{ renownOnline: true }, { scope: "worker", option: true }],
  desktop: [
    async ({ desktopOptions }, provide) => {
      buildDesktopStack();
      const renown = await RenownDouble.start();
      const address = {
        owner: renown.account("owner", ACCOUNTS.owner),
        intruder: renown.account("intruder", ACCOUNTS.intruder),
      };
      const renownUrl = renown.url;
      if (!desktopOptions.renownOnline) await renown.goOffline();
      const dataDir = freshDataDir(desktopOptions.name ?? "e2e");
      const start = () =>
        startDesktopStack({
          switchboardPort: SWITCHBOARD_PORT,
          connectPort: CONNECT_PORT,
          renownUrl,
          dataDir,
        });
      const desktop: Desktop = {
        renown,
        stack: await start(),
        address,
        async restart() {
          await desktop.stack.stop();
          desktop.stack = await start();
          return desktop.stack;
        },
      };
      try {
        await provide(desktop);
      } finally {
        await desktop.stack.stop();
        await renown.stop();
        rmSync(dataDir, { recursive: true, force: true });
      }
    },
    { scope: "worker", timeout: 600_000 },
  ],
  baseURL: async ({ desktop }, provide) => {
    await provide(desktop.stack.connectUrl);
  },
});

export { expect };

/** Opens a page on the stack's Connect in a browser context of its own. */
export async function openDesktopPage(browser: Browser, desktop: Desktop) {
  const context = await browser.newContext({
    baseURL: desktop.stack.connectUrl,
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  return context.newPage();
}

/**
 * Signs `account` in through Connect's redirect: the first-run page's button
 * opens the double's sign-in page, which returns to Connect with the user's
 * DID. Ends on the first-run page as Connect shows it after sign-in.
 */
export async function signIn(page: Page, account: AccountName) {
  await page.goto("/onboarding");
  await page.getByRole("button", { name: t("onboarding.signIn") }).click();
  await page.getByRole("button", { name: `Sign in as ${account}` }).click();
  await page.waitForURL((url) => url.port === String(CONNECT_PORT));
  await expect(
    page.getByText(t("onboarding.signingIn")).or(page.getByRole("main")),
  ).toBeVisible();
}

/**
 * Approves the local Switchboard's key on the double's console page, which
 * the first-run page's link opens in a new tab, as `account`'s wallet.
 */
export async function approveHostKey(page: Page, account: AccountName) {
  const [renownTab] = await Promise.all([
    page.context().waitForEvent("page"),
    page.getByRole("link", { name: t("onboarding.hostKey.approve") }).click(),
  ]);
  await renownTab
    .getByRole("button", { name: `Approve as ${account}` })
    .click();
  await expect(
    renownTab.getByRole("heading", { name: "Approved" }),
  ).toBeVisible();
  await renownTab.close();
}

/**
 * Signs `account` in and finishes the first run: the claim, the host key's
 * approval unless an earlier test approved it on this stack, and the name
 * step. Ends on the create-workspace page, or in the workspace for an
 * account that has one.
 */
export async function finishFirstRun(page: Page, account: AccountName) {
  await signIn(page, account);
  const done = page.getByText(t("onboarding.workspace.title"));
  const naming = page.getByText(t("onboarding.name.title"));
  const existing = page.getByText(t("onboarding.name.existing.title"));
  const approve = page.getByRole("link", {
    name: t("onboarding.hostKey.approve"),
  });
  await expect(done.or(naming).or(existing).or(approve)).toBeVisible({
    timeout: 30_000,
  });
  if (await approve.isVisible()) await approveHostKey(page, account);
  await expect(done.or(naming).or(existing)).toBeVisible({ timeout: 30_000 });
  if (await existing.isVisible()) {
    await giveName(page, account);
    await expect(existing).toBeHidden({ timeout: 30_000 });
    return;
  }
  if (await naming.isVisible()) await giveName(page, account);
  await expect(done).toBeVisible();
}

export async function giveName(page: Page, account: AccountName) {
  const field = page.getByLabel(t("onboarding.name.label"));
  await field.fill(DISPLAY_NAMES[account]);
  await field.press("Enter");
}
