// The table of 06: the layout switch, sorting from a column header, and
// grouping from the Display popover.
import { t } from "../../../ui/strings/index.js";
import { expect, openWorkspace, row, test } from "./views-world.js";

// AC 06-4
test("sorts and groups the table, and switching back to the board keeps each layout's settings", async ({
  page,
  world,
}) => {
  await openWorkspace(page, world, "/TL");
  await page.keyboard.press("2");
  await expect(page.getByTestId("ticket-table")).toBeVisible();
  await expect(row(page, "Sketch the onboarding tour")).toBeVisible();

  await page.getByRole("button", { name: t("views.toolbar.display") }).click();
  await page.getByLabel(t("views.display.group")).selectOption("priority");
  await page.keyboard.press("Escape");
  await expect(
    page.getByTestId("table-group").filter({ hasText: t("priority.HIGH") }),
  ).toBeVisible();

  await page
    .getByRole("columnheader")
    .filter({ hasText: t("views.property.title") })
    .getByRole("button")
    .click();
  await page.getByRole("menuitem", { name: t("views.table.sortDesc") }).click();
  const titles = await page.getByTestId("ticket-row").allInnerTexts();
  const high = titles
    .filter((text) => /Todo item (01|04|07|10|13)/.test(text))
    .map((text) => /Todo item \d+/.exec(text)![0]);
  expect(high).toEqual([...high].sort().reverse());

  await page.keyboard.press("1");
  await expect(
    page.getByTestId("board-column").filter({ hasText: "Backlog" }),
  ).toBeVisible();
  await page.keyboard.press("2");
  await expect(
    page.getByTestId("table-group").filter({ hasText: t("priority.HIGH") }),
  ).toBeVisible();
});
