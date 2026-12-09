import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { t } from "../../ui/strings/index.js";

/** The standalone connect host's drive, which the M0 `$workspace` stub
 * treats as a workspace (ui/routes/_app/$workspace.tsx). */
export const WORKSPACE = "/powerhouse";

export const sidebar = (page: Page) =>
  page.getByRole("navigation", { name: t("sidebar.label") });
export const main = (page: Page) => page.getByRole("main");

/** Opens `path` and waits for the shell to leave its loading state. */
export async function openShell(page: Page, path = WORKSPACE) {
  await page.goto(path);
  await expect(sidebar(page).getByText(t("sidebar.nav.inbox"))).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
}

export async function chooseTheme(
  page: Page,
  choice: "light" | "dark" | "system",
) {
  await page
    .getByRole("button", { name: t("account.menu") })
    .first()
    .click();
  await page
    .getByRole("menuitemradio", { name: t(`header.theme.${choice}`) })
    .click();
  // Picking a theme keeps the account menu open.
  await page.keyboard.press("Escape");
}

export const backgroundOf = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => getComputedStyle(el).backgroundColor);

/** The ids of the routes the router matched, with their status, deepest last. */
export const matchedRoutes = (page: Page) =>
  page.evaluate(() => {
    type Router = { state: { matches: { routeId: string; status: string }[] } };
    const router = (window as { __TSR_ROUTER__?: Router }).__TSR_ROUTER__;
    return router?.state.matches.map((m) => `${m.routeId}:${m.status}`) ?? [];
  });
