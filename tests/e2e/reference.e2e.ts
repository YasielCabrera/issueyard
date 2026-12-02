// The empty shell's reference captures (16 "Reference screenshots"), at the
// 1440×900 of 12 §8 criterion 1. tests/e2e/references/README.md records
// their approval.
import { test, expect } from "@playwright/test";
import { chooseTheme, openShell } from "./shell.js";

for (const theme of ["light", "dark"] as const) {
  // AC 16-7
  test(`the empty shell, ${theme}`, async ({ page }) => {
    await openShell(page);
    await chooseTheme(page, theme);
    // The menu returns focus to its trigger once closed; a reference shows no
    // focus ring.
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.evaluate(() =>
      (document.activeElement as HTMLElement | null)?.blur(),
    );
    await page.mouse.move(720, 450);
    await expect(page).toHaveScreenshot(`shell-${theme}.png`, {
      animations: "disabled",
    });
  });
}
