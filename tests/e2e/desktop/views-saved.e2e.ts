// Filters and saved views of 06: the filter bar, Save as new view (private
// by default), the unsaved-changes overlay, Make shared, and favorites.
import { t } from "../../../ui/strings/index.js";
import { card, expect, openWorkspace, SLUG, test } from "./views-world.js";

// AC 06-5, AC 06-6, AC 06-7
test(
  "saves a private view, keeps unsaved edits local, shares it and lists the favorite",
  { tag: "@slow" },
  async ({ page, world }) => {
    await openWorkspace(page, world, "/TL");
    await page.keyboard.press("f");
    await page.getByRole("option", { name: t("views.field.priority") }).click();
    await page.getByRole("option", { name: t("priority.HIGH") }).click();
    await expect(page.getByTestId("filter-pill")).toHaveCount(1);
    await expect(card(page, "Todo item 02")).toHaveCount(0);
    await expect(card(page, "Todo item 01")).toBeVisible();

    await page.getByRole("button", { name: t("views.edit.saveAs") }).click();
    await page.getByLabel(t("views.save.name"), { exact: true }).fill("Hot");
    await expect(page.getByLabel(t("views.save.shared"))).not.toBeChecked();
    await page.getByRole("button", { name: t("views.save.create") }).click();
    await expect(page).toHaveURL(new RegExp(`/${SLUG}/TL/view/`));
    const viewId = page.url().split("/view/")[1];
    const tab = page.getByRole("tab").filter({ hasText: "Hot" });
    await expect(tab.getByLabel(t("views.tabs.private"))).toBeVisible();

    const stored = await page.evaluate(async (id) => {
      const ph = (
        window as unknown as {
          ph: {
            reactorClient: {
              get(
                id: string,
              ): Promise<{ state: { global: { filters: string } } }>;
            };
          };
        }
      ).ph;
      return (await ph.reactorClient.get(id)).state.global.filters;
    }, viewId);
    await page
      .getByTestId("filter-pill")
      .getByRole("button", {
        name: t("views.filter.remove", { field: t("views.field.priority") }),
      })
      .click();
    await expect(card(page, "Todo item 02")).toBeVisible();
    await expect(tab.getByTestId("unsaved-dot")).toBeVisible();
    const during = await page.evaluate(async (id) => {
      const ph = (
        window as unknown as {
          ph: {
            reactorClient: {
              get(
                id: string,
              ): Promise<{ state: { global: { filters: string } } }>;
            };
          };
        }
      ).ph;
      return (await ph.reactorClient.get(id)).state.global.filters;
    }, viewId);
    expect(during).toBe(stored);
    await page.getByRole("button", { name: t("views.edit.discard") }).click();
    await expect(card(page, "Todo item 02")).toHaveCount(0);
    await expect(tab.getByTestId("unsaved-dot")).toHaveCount(0);

    // The options button is hidden until the pointer is over the tab.
    const openMenu = async () => {
      await tab.hover();
      await tab
        .getByRole("button", { name: t("views.tabs.menu", { name: "Hot" }) })
        .click();
    };
    await openMenu();
    await page
      .getByRole("menuitem", { name: t("views.tabs.favorite") })
      .click();
    const sidebar = page.getByRole("navigation", { name: t("sidebar.label") });
    await sidebar
      .getByRole("button", {
        name: t("sidebar.expandProject", { name: "Ticket Landia" }),
      })
      .click();
    await expect(sidebar.getByRole("link", { name: "Hot" })).toBeVisible();

    await openMenu();
    await page.getByRole("menuitem", { name: t("views.tabs.share") }).click();
    await expect(tab.getByLabel(t("views.tabs.private"))).toHaveCount(0);
    await openMenu();
    await expect(
      page.getByRole("menuitem", { name: t("views.tabs.share") }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");

    await page.goto(`/${SLUG}/TL/view/${viewId}`);
    await expect(page.getByTestId("filter-pill")).toHaveCount(1);
    await expect(card(page, "Todo item 01")).toBeVisible();
  },
);
