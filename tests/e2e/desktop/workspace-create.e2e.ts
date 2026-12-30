// Create workspace in the switcher (12 §4.1) on the desktop host: a second
// workspace made through the product joins the list, each row shows the
// role its rosters give the user, and hovering a workspace that isn't open
// lists that workspace's projects. It runs on a stack of its own because a
// browser starts signed out and onboarding needs an account with no workspace.
import { t } from "../../../ui/strings/index.js";
import { screen } from "../screens.js";
import { expect, test } from "./fixture.js";
import {
  anotherProject,
  firstProject,
  onboard,
  openSwitcher,
} from "./product.js";

test.use({ desktopOptions: { renownOnline: true, name: "switcher-create" } });

test(
  "Create workspace adds a second workspace, and each row shows its role",
  { tag: "@slow" },
  async ({ page }) => {
    await onboard(page, "owner", "Acme");
    await firstProject(page, "Tracker", "IY");
    await anotherProject(page, "acme", "Operations", "OPS");
    await (
      await openSwitcher(page)
    )
      .getByRole("button", { name: t("switcher.create") })
      .click();
    const dialog = page.getByRole("dialog", {
      name: t("switcher.createTitle"),
    });
    await dialog.getByLabel(t("onboarding.workspace.name")).fill("Beta");
    await dialog
      .getByRole("button", { name: t("onboarding.workspace.create") })
      .click();
    await page.waitForURL(/\/beta$/);
    await expect(page.getByText(t("project.first.title"))).toBeVisible();

    const popover = await openSwitcher(page);
    for (const slug of ["acme", "beta"])
      await expect(
        popover.locator(`[data-workspace-row=${slug}]`),
      ).toContainText(t("role.owner"));
    // Acme is attached but not open: its projects come from its own drive.
    await popover.locator("[data-workspace-row=acme]").hover();
    await expect(
      popover
        .getByRole("region", { name: t("switcher.group.all") })
        .locator("[data-project-row]"),
    ).toHaveText([/IY/, /OPS/]);
    await screen(page, "switcher-two-workspaces");
    await popover.locator("[data-workspace-row=acme]").click();
    await page.waitForURL(/\/acme(\/|$)/);
  },
);
