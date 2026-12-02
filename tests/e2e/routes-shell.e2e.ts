// Q1 (12 §6.2), checks 5 and 7, and the M0 start page.
import { expect, test } from "@playwright/test";
import { t } from "../../ui/strings/index.js";
import { main, matchedRoutes, openShell, sidebar, WORKSPACE } from "./shell.js";

test("check 5: static segments match case-insensitively", async ({ page }) => {
  await openShell(page, `${WORKSPACE}/MY`);
  await expect(main(page).getByText(t("screen.myTickets"))).toBeVisible();
  expect((await matchedRoutes(page)).at(-1)).toBe(
    "/_app/$workspace/my:success",
  );
  await page.goto(`${WORKSPACE}/SETTINGS`);
  await expect(page).toHaveURL(
    new RegExp(`${WORKSPACE}/settings/general$`, "i"),
  );
  await expect(main(page).getByText(t("settings.general"))).toBeVisible();
});

test("check 7: the shell and the overrides come from ui/routes", async ({
  page,
}) => {
  await openShell(page);
  await expect(sidebar(page)).toBeVisible();
  await expect(page.locator("[data-slot=sidebar-wrapper]")).toBeVisible();
});

test("/ leads to onboarding in M0, a full page without the shell", async ({
  page,
}) => {
  await page.goto("/");
  await expect(page).toHaveURL(/\/onboarding$/);
  // Signed out, the first run's sign-in step; which one depends on whether
  // this host's Renown (the real service) answers. tests/e2e/desktop/ covers
  // both against the double.
  await expect(
    page
      .getByRole("button", { name: t("onboarding.signIn") })
      .or(page.getByText(t("onboarding.offline.title"))),
  ).toBeVisible();
  await expect(sidebar(page)).toHaveCount(0);
});
