// The theme across open tabs and from the OS (AC 12-5).
import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { chooseTheme, openShell } from "./shell.js";

const isDark = (page: Page) =>
  page.evaluate(() => document.documentElement.classList.contains("dark"));

// AC 12-5
test.describe("AC 12-5 dark mode", () => {
  test("an open tab follows a choice made in another tab", async ({ page }) => {
    await openShell(page);
    // Another tab's choice reaches this one as a storage event on ph:theme.
    const fromOtherTab = (theme: string) =>
      page.evaluate((value) => {
        localStorage.setItem("ph:theme", value);
        window.dispatchEvent(
          new StorageEvent("storage", { key: "ph:theme", newValue: value }),
        );
      }, theme);
    await fromOtherTab("dark");
    await expect.poll(() => isDark(page)).toBe(true);
    await fromOtherTab("light");
    await expect.poll(() => isDark(page)).toBe(false);
  });

  test("system follows the OS", async ({ page }) => {
    await openShell(page);
    await chooseTheme(page, "system");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => isDark(page)).toBe(true);
    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(() => isDark(page)).toBe(false);
  });
});
