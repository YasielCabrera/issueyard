// The board of 06 on the desktop stack: columns with counts, a card moved
// to another column, a reorder in manual ordering, and the merged In Review
// column of All tickets.
import { t } from "../../../ui/strings/index.js";
import {
  card,
  column,
  drag,
  expect,
  openWorkspace,
  test,
} from "./views-world.js";

test("moves a card across columns and reorders one within a column", async ({
  page,
  world,
}) => {
  await openWorkspace(page, world, "/TL");
  await expect(
    column(page, "Todo").getByText("14", { exact: true }),
  ).toBeVisible();

  await drag(page, card(page, "Todo item 01"), column(page, "In Progress"));
  await expect(
    column(page, "In Progress").getByText("Todo item 01"),
  ).toBeVisible();
  await expect(page.getByText(/ to In Progress$/)).toBeVisible();

  await drag(
    page,
    card(page, "Todo item 04"),
    card(page, "Todo item 02"),
    "top",
  );
  const order = async () =>
    (
      await column(page, "Todo").getByTestId("ticket-card").allInnerTexts()
    ).join("\n");
  await expect
    .poll(
      async () =>
        (await order()).indexOf("Todo item 04") <
        (await order()).indexOf("Todo item 02"),
    )
    .toBe(true);

  await page.reload();
  await expect(
    column(page, "In Progress").getByText("Todo item 01"),
  ).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(
      async () =>
        (await order()).indexOf("Todo item 04") <
        (await order()).indexOf("Todo item 02"),
    )
    .toBe(true);
});

// AC 06-3
test("All tickets merges In Review across projects and refuses a project without it", async ({
  page,
  world,
}) => {
  await openWorkspace(page, world, "/all");
  const review = column(page, "In Review");
  await expect(review).toHaveCount(1);
  await expect(review.getByText("Review drag and drop")).toBeVisible();
  await drag(page, card(page, "Upgrade Node"), review);
  await expect(
    page.getByText(
      t("views.drop.missingStatus", { project: "OPS", status: "In Review" }),
    ),
  ).toBeVisible();
  await expect(
    column(page, "In Progress").getByText("Upgrade Node"),
  ).toBeVisible();
  await drag(page, card(page, "Polish the board cards"), review);
  await expect(review.getByText("Polish the board cards")).toBeVisible();
});
