import { expect, test } from "@playwright/test";
import { t } from "../../ui/strings/index.js";
import { main, WORKSPACE } from "./shell.js";

const WIDTH = 390;

test("at phone width the header keeps its buttons inside the page", async ({
  page,
}) => {
  await page.setViewportSize({ width: WIDTH, height: 844 });
  await page.goto(`${WORKSPACE}/inbox`);
  await expect(main(page).getByText(t("sidebar.nav.inbox"))).toBeVisible();

  const header = page.locator("header").first();
  const newIssue = header.getByRole("button", { name: t("header.newIssue") });
  await expect(newIssue).toBeVisible();
  const box = await newIssue.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(WIDTH);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(WIDTH);
});

test("at phone width the account menu opens from the sidebar sheet", async ({
  page,
}) => {
  await page.setViewportSize({ width: WIDTH, height: 844 });
  await page.goto(`${WORKSPACE}/inbox`);
  await expect(main(page).getByText(t("sidebar.nav.inbox"))).toBeVisible();
  await expect(
    page.getByRole("button", { name: t("account.menu") }),
  ).toHaveCount(0);

  await page.getByRole("button", { name: t("header.toggleSidebar") }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: t("account.menu") })
    .click();
  await expect(
    page.getByRole("menuitemradio", { name: t("header.theme.dark") }),
  ).toBeVisible();
});
