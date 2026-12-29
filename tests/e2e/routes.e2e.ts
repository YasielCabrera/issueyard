// Q1 (12 §6.2): a root-level `_app/$workspace` beside Connect's routes.
// Checks 3 and 6 run at build time; docs/spikes/q01/README.md records them.
import { expect, test } from "@playwright/test";
import { t } from "../../ui/strings/index.js";
import { main, matchedRoutes, openShell, sidebar, WORKSPACE } from "./shell.js";

// These pages open signed out, so a missing page asks for a sign-in first.
const notFound = t("notFound.signIn.title");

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

test("check 2: /nope reaches $workspace, whose notFound() shows our page in the shell", async ({
  page,
}) => {
  await openShell(page, "/nope");
  await expect(main(page).getByText(notFound)).toBeVisible();
  expect(await matchedRoutes(page)).toContain("/_app/$workspace:notFound");
});

test("check 2: a deep unknown path reaches _app/$.tsx", async ({ page }) => {
  await openShell(page, "/nope/a/b/c/d/e");
  await expect(main(page).getByText(notFound)).toBeVisible();
  expect((await matchedRoutes(page)).at(-1)).toBe("/_app/$:success");
});

test("check 4: a cold deep link waits for drives instead of showing not found", async ({
  page,
}) => {
  await page.addInitScript((text) => {
    new MutationObserver(() => {
      if (document.documentElement.innerText.includes(text))
        Object.assign(window, { sawNotFound: true });
    }).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  }, notFound);
  await openShell(page, `${WORKSPACE}/my`);
  await expect(main(page).getByText(t("screen.myIssues"))).toBeVisible();
  expect(await page.evaluate(() => "sawNotFound" in window)).toBe(false);
});

test("check 5: static segments match case-insensitively", async ({ page }) => {
  await openShell(page, `${WORKSPACE}/MY`);
  await expect(main(page).getByText(t("screen.myIssues"))).toBeVisible();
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
