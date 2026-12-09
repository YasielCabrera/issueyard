// Selection, the bulk bar and the context menu of 06 on the board.
import { t } from "../../../ui/strings/index.js";
import { card, column, expect, openWorkspace, test } from "./views-world.js";

// AC 06-17
test(
  "edits a selection from the bulk bar and from the context menu",
  { tag: "@slow" },
  async ({ page, world }) => {
    await openWorkspace(page, world, "/IY");
    const picks = ["Todo item 05", "Todo item 06", "Todo item 08"];
    for (const title of picks)
      await card(page, title).click({ modifiers: ["ControlOrMeta"] });
    const bar = page.getByTestId("bulk-bar");
    await expect(bar).toContainText(t("views.bulk.count", { count: 3 }));

    await bar.getByRole("button", { name: t("views.menu.priority") }).click();
    await page.getByRole("menuitem", { name: t("priority.URGENT") }).click();
    await expect(
      page.getByText(t("views.bulk.updated", { done: 3, total: 3 })),
    ).toBeVisible();
    for (const title of picks)
      await expect(
        card(page, title).locator("[data-priority=URGENT]"),
      ).toBeVisible();

    await card(page, "Todo item 06").click({ button: "right" });
    await page.getByRole("menuitem", { name: t("views.menu.status") }).click();
    await page.getByRole("menuitem", { name: "Done" }).click();
    for (const title of picks)
      await expect(column(page, "Done").getByText(title)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(bar).toHaveCount(0);
  },
);
