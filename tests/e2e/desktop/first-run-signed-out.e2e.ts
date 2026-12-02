// The first run's signed-out pages on the desktop host in CI mode (12 §5.10,
// 04 "First run"), on a stack of their own: first-run.e2e.ts claims its
// install, so these run on one nobody has claimed.
import { existsSync } from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { backgroundOf } from "../shell.js";
import { expect, test } from "./fixture.js";

test.use({
  desktopOptions: { renownOnline: true, name: "first-run-signed-out" },
});

const PAGE_BG = { light: "oklch(0.985 0 0)", dark: "oklch(0.185 0 0)" };
const SIDEBAR_BG = { light: "oklch(0.972 0 0)", dark: "oklch(0.145 0 0)" };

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
