// The shell below 768 px (12 §7): the sidebar is an 18rem sheet, and Mod+B
// opens and closes it as it collapses the sidebar on a wide window.
import type { Locator } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { expect, test } from "./fixture.js";
import { firstProject, onboard } from "./product.js";

test.use({ desktopOptions: { renownOnline: true, name: "shell-narrow" } });

/** The sheet has slid in: its left edge is at the window's, 18rem wide. */
async function expectOpen(sheet: Locator) {
  await expect(sheet).toBeVisible();
  await expect
    .poll(async () => {
      const box = await sheet.boundingBox();
      return box && [Math.round(box.x), Math.round(box.width)];
    })
    .toEqual([0, 288]);
  await expect(
    sheet.getByRole("button", { name: t("switcher.open") }),
  ).toBeVisible();
}

test(
  "Ctrl+B opens the sidebar sheet at 700 px and closes it again",
  { tag: "@slow" },
  async ({ page }) => {
    await onboard(page, "owner", "Acme");
    await firstProject(page, "Tracker", "TL");
    const sheet = page.locator("[data-mobile=true][data-sidebar=sidebar]");

    // A window narrowed after the app loaded.
    await page.setViewportSize({ width: 700, height: 900 });
    await expect(sheet).toHaveCount(0);
    await page.keyboard.press("Control+b");
    await expectOpen(sheet);
    await page.keyboard.press("Control+b");
    await expect(sheet).toHaveCount(0);

    // A window that is already narrow when the app loads.
    await page.reload();
    await expect(
      page.getByRole("button", { name: t("header.toggleSidebar") }),
    ).toBeVisible();
    await page.keyboard.press("Control+b");
    await expectOpen(sheet);
  },
);
