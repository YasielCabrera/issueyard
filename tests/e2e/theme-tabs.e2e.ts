// The theme in Connect's own pages and in a new tab (AC 12-5).
import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { t } from "../../ui/strings/index.js";
import {
  backgroundOf,
  chooseTheme,
  main,
  openShell,
  WORKSPACE,
} from "./shell.js";

// The spec's values (12 §3.1), as Chromium serializes them.
const PAGE_BG = { light: "oklch(0.985 0 0)", dark: "oklch(0.185 0 0)" };
const POPOVER_BG = { light: "oklch(0.998 0 0)", dark: "oklch(0.24 0 0)" };

const isDark = (page: Page) =>
  page.evaluate(() => document.documentElement.classList.contains("dark"));

// AC 12-5
test.describe("AC 12-5 dark mode", () => {
  test("the 404 page and Connect's login modal follow the theme", async ({
    page,
  }) => {
    await openShell(page, "/nope/a/b/c/d/e");
    await chooseTheme(page, "dark");
    await expect(main(page).getByText(t("notFound.title"))).toBeVisible();
    expect(await backgroundOf(page, "[data-slot=shell-content]")).toBe(
      PAGE_BG.dark,
    );

    await page
      .getByRole("button", { name: t("account.menu") })
      .first()
      .click();
    await page.getByRole("menuitem", { name: t("account.signIn") }).click();
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toBeVisible();
    expect(
      await dialog.evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe(POPOVER_BG.dark);
  });

  test("a tab opened after the choice starts in it", async ({ context }) => {
    const first = await context.newPage();
    await openShell(first);
    await chooseTheme(first, "dark");
    // Connect 6.3.0-dev.17 holds a second tab on "Waiting for another
    // Connect tab" while the first owns the browser store (spikes/q01), so
    // this tab shows Connect's boot shell, themed by index.html's boot script.
    const second = await context.newPage();
    await second.goto(`${WORKSPACE}/my`);
    expect(await isDark(second)).toBe(true);
  });
});
