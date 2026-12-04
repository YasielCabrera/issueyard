// The table's default column widths (06 "Table"): a property's longest
// value shows whole in its column, not cut off with an ellipsis.
import { t } from "../../../ui/strings/index.js";
import { expect, openWorkspace, row, test } from "./views-world.js";

test(
  "the Priority column shows No priority whole",
  { tag: "@slow" },
  async ({ page, world }) => {
    await openWorkspace(page, world, "/TL");
    await page.keyboard.press("2");
    // Every third ticket is High, so the second in Backlog has no priority.
    const label = row(page, "Collect feedback on filters").getByText(
      t("priority.NONE"),
      { exact: true },
    );
    await expect(label).toBeVisible();
    const clipped = await label.evaluate(
      (el) => el.scrollWidth > el.clientWidth,
    );
    expect(clipped).toBe(false);
  },
);
