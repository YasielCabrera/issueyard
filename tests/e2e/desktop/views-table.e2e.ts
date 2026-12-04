// The table of 06: the layout switch, sorting from a column header, and
// grouping from the Display popover.
import { t } from "../../../ui/strings/index.js";
import { expect, openWorkspace, row, test } from "./views-world.js";

// AC 06-4
test(
  "sorts and groups the table, and switching back to the board keeps each layout's settings",
  { tag: "@slow" },
  async ({ page, world }) => {
    await openWorkspace(page, world, "/TL");
    await page.keyboard.press("2");
    await expect(page.getByTestId("ticket-table")).toBeVisible();
    await expect(row(page, "Sketch the onboarding tour")).toBeVisible();

    await page
      .getByRole("button", { name: t("views.toolbar.display") })
      .click();
    await page
      .getByLabel(t("views.display.group"), { exact: true })
      .selectOption("priority");
    await page.keyboard.press("Escape");
    await expect(
      page.getByTestId("table-group").filter({ hasText: t("priority.HIGH") }),
    ).toBeVisible();

    await page
      .getByRole("columnheader")
      .filter({ hasText: t("views.property.title") })
      .getByRole("button")
      .click();
    await page
      .getByRole("menuitem", { name: t("views.table.sortDesc") })
      .click();
    // The rows re-sort once the index answers the new query, after the click.
    const high = async () =>
      (await page.getByTestId("ticket-row").allInnerTexts())
        .filter((text) => /Todo item (01|04|07|10|13)/.test(text))
        .map((text) => /Todo item \d+/.exec(text)![0]);
    await expect
      .poll(high)
      .toEqual([
        "Todo item 13",
        "Todo item 10",
        "Todo item 07",
        "Todo item 04",
        "Todo item 01",
      ]);

    await page.keyboard.press("1");
    await expect(
      page.getByTestId("board-column").filter({ hasText: "Backlog" }),
    ).toBeVisible();
    await page.keyboard.press("2");
    await expect(
      page.getByTestId("table-group").filter({ hasText: t("priority.HIGH") }),
    ).toBeVisible();
  },
);
