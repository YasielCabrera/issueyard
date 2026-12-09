// The workspace switcher (12 §4.1, criterion 16) on the desktop host, over a
// workspace created through the product: a workspace row shows the role
// its rosters give the user and no last-active time, and in a workspace with
// more than three projects, a project opened from the switcher is first under
// Recently opened after a reload.
import type { Page } from "@playwright/test";
import path from "node:path";
import { t } from "../../../ui/strings/index.js";
import { projectRoot } from "../../desktop/stack.js";
import { expect, test } from "./fixture.js";
import { anotherProject, firstProject, onboard } from "./product.js";

test.use({ desktopOptions: { renownOnline: true, name: "switcher" } });

const SCREENS = path.join(projectRoot, ".ph", "screens", "switcher");

const switcher = (page: Page) => page.getByRole("dialog");

async function openSwitcher(page: Page) {
  await page.getByRole("button", { name: t("switcher.open") }).click();
  await expect(switcher(page)).toBeVisible();
  return switcher(page);
}

const recent = (page: Page) =>
  switcher(page)
    .getByRole("region", { name: t("switcher.group.recent") })
    .locator("[data-project-row]");

// AC 12-16
test(
  "a project opened from the switcher is first under Recently opened after a reload, and rows show roles, not times",
  { tag: "@slow" },
  async ({ page }) => {
    await onboard(page, "owner", "Acme");
    await firstProject(page, "Tracker", "TL");
    await anotherProject(page, "acme", "Operations", "OPS");
    // Up to three projects the switcher lists only All (12 §4.1).
    await anotherProject(page, "acme", "Design", "DES");
    await anotherProject(page, "acme", "Website", "WEB");

    // A fresh load that opens no project, so the next project opened is this
    // session's first write of recentProjects, which the once-a-minute limit
    // on churn keys (03 "Account preferences") sends at once.
    await page.goto("/acme/settings/projects");
    const popover = await openSwitcher(page);
    const row = popover.locator("[data-workspace-row=acme]");
    await expect(row).toContainText("Acme");
    await expect(row).toContainText(t("role.owner"));
    await expect(popover.locator("time")).toHaveCount(0);
    await expect(popover).not.toContainText(/ ago|yesterday|last active/i);
    await page.screenshot({ path: path.join(SCREENS, "switcher-open.png") });

    await popover
      .getByRole("region", { name: t("switcher.group.all") })
      .locator("[data-project-row=OPS]")
      .click();
    await page.waitForURL(/\/acme\/OPS$/);
    await openSwitcher(page);
    await expect(recent(page).first()).toHaveAttribute(
      "data-project-row",
      "OPS",
    );

    // A reload drops this session's own list, so the order now comes from the
    // account document. Connect holds one tab at a time, so the same tab
    // reloads until the local write has landed.
    await expect(async () => {
      await page.reload();
      await page.getByRole("button", { name: t("switcher.open") }).click();
      await expect(recent(page).first()).toHaveAttribute(
        "data-project-row",
        "OPS",
        { timeout: 5_000 },
      );
    }).toPass({ timeout: 60_000 });
    await page.screenshot({
      path: path.join(SCREENS, "switcher-after-reload.png"),
    });
  },
);
