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

  const account = page
    .locator("header")
    .first()
    .getByRole("button", { name: t("account.menu") });
  await expect(account).toBeVisible();
  const box = await account.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(WIDTH);
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(WIDTH);
});
