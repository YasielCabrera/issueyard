// Q1 (12 §6.2): a root-level `_app/$workspace` beside Connect's routes.
// Checks 3 and 6 run at build time; spikes/q01/README.md records them.
// routes-unknown.e2e.ts and routes-shell.e2e.ts hold the other checks.
import { expect, test } from "@playwright/test";
import { t } from "../../ui/strings/index.js";
import { main, matchedRoutes, openShell } from "./shell.js";

const notFound = t("notFound.title");

test("check 1: /d/<slug> reaches our drive override", async ({ page }) => {
  await openShell(page, "/d/powerhouse");
  await expect(main(page).getByText(notFound)).toBeVisible();
  expect(await matchedRoutes(page)).toContain("/_app/d/$driveSlug:success");
});

for (const path of ["/settings", "/settings/packages"]) {
  test(`check 1: ${path} reaches our settings override`, async ({ page }) => {
    await page.goto(path);
    await expect(page).toHaveURL(/\/onboarding$/);
  });
}
