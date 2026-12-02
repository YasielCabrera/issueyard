// Q1 (12 §6.2), checks 2 and 4: unknown and cold deep paths.
import { expect, test } from "@playwright/test";
import { t } from "../../ui/strings/index.js";
import { main, matchedRoutes, openShell, WORKSPACE } from "./shell.js";

const notFound = t("notFound.title");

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
      if (document.documentElement.innerText.includes(text)) {
        Object.assign(window, { sawNotFound: true });
      }
    }).observe(document, {
      subtree: true,
      childList: true,
      characterData: true,
    });
  }, notFound);
  await openShell(page, `${WORKSPACE}/my`);
  await expect(main(page).getByText(t("screen.myTickets"))).toBeVisible();
  expect(await page.evaluate(() => "sawNotFound" in window)).toBe(false);
});
