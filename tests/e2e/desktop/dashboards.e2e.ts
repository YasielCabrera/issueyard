// The Dashboards page on the desktop stack (11 "Dashboards page"): the
// built-in Overview over the seeded workspace's real index, Edit layout, a
// burn-up widget added and saved as the "Overview" document, and the saved
// layout after a reload.
import { t } from "../../../ui/strings/index.js";
import { expect, openWorkspace, test } from "./views-world.js";

test(
  "shows the Overview, adds a burn-up widget, saves and keeps it after a reload",
  { tag: "@slow" },
  async ({ page, world }) => {
    await openWorkspace(page, world, "/dashboards");
    await page.waitForURL(/\/dashboards\/overview$/);

    const count = (name: string) =>
      page
        .getByRole("region", { name, exact: true })
        .getByTestId("ticket-count-value");
    await expect(count(t("dashboards.overview.open"))).toHaveText("26", {
      timeout: 60_000,
    });
    await expect(count(t("dashboards.overview.progress"))).toHaveText("6");
    await expect(count(t("dashboards.overview.overdue"))).toHaveText("0");
    await expect(count(t("dashboards.overview.completed"))).toHaveText("8");

    await page
      .getByRole("button", { name: t("dashboards.edit.start") })
      .click();
    await page
      .getByRole("button", { name: t("dashboards.edit.addWidget") })
      .click();
    await page
      .getByRole("button", {
        name: new RegExp(`^${t("dashboards.type.burnup")}`),
      })
      .click();
    await expect(
      page.getByRole("region", { name: t("dashboards.type.burnup") }),
    ).toBeVisible();
    await page.getByRole("button", { name: t("dashboards.edit.save") }).click();

    await page.waitForURL(/\/dashboards\/(?!overview$)[^/]+$/);
    await expect(
      page.getByRole("tab", { name: t("dashboards.overview.tab") }),
    ).toBeVisible();
    await expect(
      page.getByRole("region", { name: t("dashboards.type.burnup") }),
    ).toBeVisible();

    await page.reload();
    await expect(
      page.getByRole("region", { name: t("dashboards.type.burnup") }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(count(t("dashboards.overview.open"))).toHaveText("26");
  },
);
