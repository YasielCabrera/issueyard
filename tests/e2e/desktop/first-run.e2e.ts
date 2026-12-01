// The first run on the desktop host in CI mode (04 "First run", 15 "Desktop
// bootstrap", 12 §5.10), through Connect's redirect sign-in to the Renown
// double. The tests share one stack and run in order: the first sign-in
// claims the install.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { shortAddress } from "../../../ui/shell/account-menu.js";
import { backgroundOf, chooseTheme, main } from "../shell.js";
import { expect, signIn, test } from "./fixture.js";

test.describe.configure({ mode: "serial" });

const PAGE_BG = { light: "oklch(0.985 0 0)", dark: "oklch(0.185 0 0)" };
const SIDEBAR_BG = { light: "oklch(0.972 0 0)", dark: "oklch(0.145 0 0)" };
const POPOVER_BG = { light: "oklch(0.998 0 0)", dark: "oklch(0.24 0 0)" };

const installRecord = (dataDir: string) =>
  path.join(dataDir, ".ph", "ticket-landia", "install.json");

const isDark = (page: Page) =>
  page.evaluate(() => document.documentElement.classList.contains("dark"));

// AC 12-10
test("the desktop build's prerendered page is the shell skeleton in our theme", async ({
  page,
}) => {
  await page.route(/\/assets\/.*\.js$/, (route) => route.abort());
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto("/");
    await expect(page.locator("[data-slot=sidebar-wrapper]")).toBeAttached();
    await expect(
      page.getByRole("status", { name: t("loading.label") }),
    ).toBeVisible();
    expect(await isDark(page)).toBe(scheme === "dark");
    expect(await backgroundOf(page, "[data-slot=sidebar-inner]")).toBe(
      SIDEBAR_BG[scheme],
    );
    expect(await backgroundOf(page, "[data-slot=shell-content]")).toBe(
      PAGE_BG[scheme],
    );
  }
});

// AC 12-5. Core's BackendAuthGate never shows on the desktop: it renders only
// when the app's own backend refuses the caller, and the desktop's backend is
// its worker reactor (spikes/q33). The desktop's sign-in gate is this page.
test("a signed-out desktop shows the first-run page, not core's gate, in the dark theme", async ({
  page,
  desktop,
}, testInfo) => {
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/");
  await expect(page).toHaveURL(/\/onboarding$/);
  await expect(page.getByText(t("onboarding.where.thisDevice"))).toBeVisible();
  await expect(
    page.getByRole("button", { name: t("onboarding.signIn") }),
  ).toBeVisible();
  await expect(page.getByText("Sign in to continue")).toHaveCount(0);
  expect(await isDark(page)).toBe(true);
  expect(await backgroundOf(page, "main")).toBe(PAGE_BG.dark);
  expect(existsSync(installRecord(desktop.stack.dataDir))).toBe(false);
  await page.screenshot({ path: testInfo.outputPath("first-run-dark.png") });
  await page.emulateMedia({ colorScheme: "light" });
  await page.reload();
  await expect(
    page.getByRole("button", { name: t("onboarding.signIn") }),
  ).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("first-run.png") });
});

// AC 04-1, AC 15-3, AC 16-8
test("signs in through Renown's redirect, claims the install and shows the signed-in shell", async ({
  page,
  desktop,
}, testInfo) => {
  await signIn(page, "owner");
  await expect(page.getByText(t("onboarding.noWorkspace.title"))).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("first-run-done.png") });

  const record = JSON.parse(
    readFileSync(installRecord(desktop.stack.dataDir), "utf8"),
  ) as { address: string };
  expect(record.address).toBe(desktop.address.owner);
  expect(desktop.renown.signIns.map((s) => s.name)).toEqual(["owner"]);

  // The shell's account menu reads useRenownAuth(): the address and the
  // Renown profile's name.
  await page.goto("/nope/a/b/c");
  await expect(main(page).getByText(t("notFound.title"))).toBeVisible();
  await page
    .getByRole("button", { name: t("account.menu") })
    .first()
    .click();
  await expect(page.getByRole("menu")).toContainText(ACCOUNT_NAME);
  await expect(page.getByRole("menu")).toContainText(
    shortAddress(desktop.address.owner),
  );
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("signed-in-shell.png") });
});

const ACCOUNT_NAME = "Owner";

// AC 15-3
test("another account learns whose install this is, and the record stays", async ({
  browser,
  desktop,
}) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await signIn(page, "intruder");
    await expect(
      page.getByText(
        t("onboarding.taken.title", {
          owner: shortAddress(desktop.address.owner),
        }),
      ),
    ).toBeVisible();
    const record = JSON.parse(
      readFileSync(installRecord(desktop.stack.dataDir), "utf8"),
    ) as { address: string };
    expect(record.address).toBe(desktop.address.owner);
  } finally {
    await context.close();
  }
});

// AC 12-5
test("a core confirmation follows the dark theme", async ({ page }) => {
  await signIn(page, "owner");
  await page.goto("/nope/a/b/c");
  await expect(main(page).getByText(t("notFound.title"))).toBeVisible();
  await chooseTheme(page, "dark");
  // What showPHModal({ type: "deleteItem" }) does: the modal is held in the
  // PH store, which Connect binds to window.ph.
  await page.evaluate(() => {
    (window as { ph?: { modal?: unknown } }).ph!.modal = {
      type: "deleteItem",
      id: "none",
    };
  });
  const dialog = page.locator("dialog[open]");
  await expect(dialog).toBeVisible();
  expect(
    await dialog.evaluate((el) => getComputedStyle(el).backgroundColor),
  ).toBe(POPOVER_BG.dark);
});
