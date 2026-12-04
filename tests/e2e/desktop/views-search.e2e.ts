// Search and the command palette of 06: the view's search field, ⌘K with a
// key, and opening a ticket from the palette.
import { t } from "../../../ui/strings/index.js";
import { card, expect, openWorkspace, test } from "./views-world.js";

test(
  "narrows the view by search and finds a ticket by key in the palette",
  { tag: "@slow" },
  async ({ page, world }) => {
    await openWorkspace(page, world, "/TL");
    await page.keyboard.press("/");
    await page.keyboard.type("label sync");
    await expect(card(page, "Fix label sync")).toBeVisible();
    await expect(card(page, "Polish the board cards")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(card(page, "Polish the board cards")).toBeVisible();

    const key = (await card(page, "Fix label sync").getAttribute(
      "data-ticket",
    ))!;
    await expect
      .poll(() => card(page, "Fix label sync").getAttribute("data-ticket"))
      .toMatch(/^TL-\d+$/);
    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog", { name: t("palette.title") });
    await palette.getByRole("combobox").fill(key.toLowerCase());
    const first = palette.getByRole("option").first();
    await expect(first).toContainText("Fix label sync");
    await first.click();
    await expect(page).toHaveURL(new RegExp(`[?&]ticket=${key}`));
    await expect(palette).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+k");
    await palette.getByRole("option", { name: t("palette.cmd.table") }).click();
    await expect(page.getByTestId("ticket-table")).toBeVisible();
  },
);
