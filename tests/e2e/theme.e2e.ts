import type { Page } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { t } from "../../ui/strings/index.js";
import {
  backgroundOf,
  chooseTheme,
  main,
  openShell,
  WORKSPACE,
} from "./shell.js";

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
test.describe("AC 12-5 dark mode", { tag: "@slow" }, () => {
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

    await page
      .getByRole("button", { name: t("account.menu") })
      .first()
      .click();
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

  test("the 404 page and Connect's login modal follow the theme", async ({
    page,
  }) => {
    await openShell(page, "/nope/a/b/c/d/e");
    await chooseTheme(page, "dark");
    await expect(
      main(page).getByText(t("notFound.signIn.title")),
    ).toBeVisible();
    expect(await backgroundOf(page, "[data-slot=shell-content]")).toBe(
      PAGE_BG.dark,
    );

    await page
      .getByRole("button", { name: t("account.menu") })
      .first()
      .click();
    await page.getByRole("menuitem", { name: t("account.signIn") }).click();
    const dialog = page.locator("dialog[open]");
    await expect(dialog).toBeVisible();
    expect(
      await dialog.evaluate((el) => getComputedStyle(el).backgroundColor),
    ).toBe(POPOVER_BG.dark);
  });

  test("a tab opened after the choice starts in it", async ({ context }) => {
    const first = await context.newPage();
    await openShell(first);
    await chooseTheme(first, "dark");
    // Connect 6.3.0-dev.17 holds a second tab on "Waiting for another
    // Connect tab" while the first owns the browser store (docs/spikes/q01), so
    // this tab shows Connect's boot shell, themed by index.html's boot script.
    const second = await context.newPage();
    await second.goto(`${WORKSPACE}/my`);
    expect(await isDark(second)).toBe(true);
  });

  test("an open tab follows a choice made in another tab", async ({ page }) => {
    await openShell(page);
    // Another tab's choice reaches this one as a storage event on ph:theme.
    const fromOtherTab = (theme: string) =>
      page.evaluate((value) => {
        localStorage.setItem("ph:theme", value);
        window.dispatchEvent(
          new StorageEvent("storage", { key: "ph:theme", newValue: value }),
        );
      }, theme);
    await fromOtherTab("dark");
    await expect.poll(() => isDark(page)).toBe(true);
    await fromOtherTab("light");
    await expect.poll(() => isDark(page)).toBe(false);
  });

  test("system follows the OS", async ({ page }) => {
    await openShell(page);
    await chooseTheme(page, "system");
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => isDark(page)).toBe(true);
    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(() => isDark(page)).toBe(false);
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
