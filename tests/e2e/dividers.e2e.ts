import { expect, test } from "@playwright/test";
import { chooseTheme, openShell } from "./shell.js";

// The hairline token (12 §3.1), as Chromium serializes it.
const BORDER = { light: "oklch(0.905 0 0)", dark: "oklch(1 0 0 / 0.12)" };

for (const theme of ["light", "dark"] as const) {
  test(`the shell's dividers are hairlines in the ${theme} theme`, async ({
    page,
  }) => {
    await openShell(page);
    await chooseTheme(page, theme);
    const color = (selector: string, side: "Bottom" | "Right") =>
      page
        .locator(selector)
        .first()
        .evaluate(
          (el, s) =>
            getComputedStyle(el)[
              s === "Bottom" ? "borderBottomColor" : "borderRightColor"
            ],
          side,
        );
    expect(await color("header", "Bottom")).toBe(BORDER[theme]);
    expect(await color('[data-slot="sidebar-container"]', "Right")).toBe(
      BORDER[theme],
    );
  });
}
