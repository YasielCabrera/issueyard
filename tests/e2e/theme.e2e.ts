// The theme (12 §3.1, §5.10): the loading screen, the theme menu and the
// font. theme-tabs.e2e.ts and theme-other-tab.e2e.ts hold the rest of AC 12-5.
import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { t } from "../../ui/strings/index.js";
import { backgroundOf, chooseTheme, openShell } from "./shell.js";

// The spec's values (12 §3.1), as Chromium serializes them.
const PAGE_BG = { light: "oklch(0.985 0 0)", dark: "oklch(0.185 0 0)" };
const SIDEBAR_BG = { light: "oklch(0.972 0 0)", dark: "oklch(0.145 0 0)" };
const POPOVER_BG = { light: "oklch(0.998 0 0)", dark: "oklch(0.24 0 0)" };

const isDark = (page: Page) =>
  page.evaluate(() => document.documentElement.classList.contains("dark"));

// AC 12-10
test.describe("AC 12-10 loading screen", () => {
  for (const scheme of ["light", "dark"] as const) {
    test(`the prerendered page shows the shell skeleton in our ${scheme} theme`, async ({
      page,
    }) => {
      // No module script runs: what shows is index.html as built, which is
      // the first paint, so these colors are the ones before Connect boots.
      await page.route(/\/assets\/.*\.js$/, (route) => route.abort());
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto("/");
      await expect(page.locator("[data-slot=sidebar-wrapper]")).toBeAttached();
      await expect(
        page.getByRole("status", { name: t("loading.label") }),
      ).toBeVisible();
      expect(await isDark(page)).toBe(scheme === "dark");
      expect(await backgroundOf(page, "[data-slot=sidebar-inner]")).toBe(
        SIDEBAR_BG[scheme],
      );
      expect(await backgroundOf(page, "[data-slot=shell-content]")).toBe(
        PAGE_BG[scheme],
      );
    });
  }
});

// AC 12-5
test.describe("AC 12-5 dark mode", () => {
  test("the theme menu changes every surface and survives a reload", async ({
    page,
  }) => {
    await openShell(page);
    await chooseTheme(page, "dark");
    expect(await isDark(page)).toBe(true);
    expect(await backgroundOf(page, "[data-slot=sidebar-inner]")).toBe(
      SIDEBAR_BG.dark,
    );
    expect(await backgroundOf(page, "[data-slot=shell-content]")).toBe(
      PAGE_BG.dark,
    );

    await page.getByRole("button", { name: t("header.theme") }).click();
    expect(await backgroundOf(page, "[data-slot=dropdown-menu-content]")).toBe(
      POPOVER_BG.dark,
    );
    await page.keyboard.press("Escape");

    await page.reload();
    await openShell(page);
    expect(await isDark(page)).toBe(true);

    await chooseTheme(page, "light");
    expect(await backgroundOf(page, "[data-slot=sidebar-inner]")).toBe(
      SIDEBAR_BG.light,
    );
  });
});

// AC 12-6
test.describe("AC 12-6 font", () => {
  test("Il1 0O renders with the open l, the flat-topped 1 and a slashed zero", async ({
    page,
  }) => {
    await openShell(page);
    const glyphs = await page.evaluate(() => {
      const p = document.createElement("p");
      p.id = "glyphs";
      p.textContent = "Il1 0O";
      Object.assign(p.style, {
        position: "fixed",
        inset: "0 auto auto 0",
        zIndex: "100",
        margin: "0",
        padding: "8px",
        fontSize: "64px",
        lineHeight: "1",
        background: "#fff",
        color: "#000",
      });
      document.body.append(p);
      return getComputedStyle(p).fontFamily;
    });
    expect(glyphs).toMatch(/^"?InterVariable/);
    const text = page.locator("#glyphs");
    // Rendered from the page's own font and font-feature-settings on <html>.
    await expect(text).toHaveScreenshot("font-il1-0o.png", {
      maxDiffPixelRatio: 0,
    });
    // The reference differs from Inter without the three features.
    const withFeatures = await text.screenshot();
    await text.evaluate((el) => (el.style.fontFeatureSettings = "normal"));
    expect((await text.screenshot()).equals(withFeatures)).toBe(false);
  });
});
