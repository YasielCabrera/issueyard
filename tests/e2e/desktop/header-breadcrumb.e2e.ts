// The header breadcrumb (12 §4.2) on a workspace made through the product:
// a project's list, a saved view, a ticket page under a parent, and
// workspace and project settings. A narrow window folds the earliest
// segments first and keeps the current page readable.
import { mkdirSync } from "node:fs";
import type { Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { expect, test } from "./fixture.js";
import { firstProject, newTicket, onboard } from "./product.js";

test.use({ desktopOptions: { renownOnline: true, name: "header-breadcrumb" } });

const PROJECT = "Customer onboarding";
const SHOTS = new URL(
  "../../../.ph/screens/header-breadcrumb/",
  import.meta.url,
).pathname;

const trail = (page: Page) =>
  page.getByRole("navigation", { name: t("breadcrumb.label") });
// The ellipsis is an item too; the segments are the others.
const segments = (page: Page) =>
  trail(page).locator(
    "ol:not([aria-hidden]) > [data-slot=breadcrumb-item]:not(:has([data-slot=breadcrumb-ellipsis]))",
  );
const header = (page: Page) =>
  page.locator("[data-slot=shell-content] > header");

async function shoot(page: Page, name: string) {
  await header(page).screenshot({ path: `${SHOTS}${name}.png` });
}

/** Creates a ticket from the header and returns its key once numbered. */
async function createTicket(page: Page, title: string) {
  await page
    .getByRole("button", { name: t("header.newTicket"), exact: true })
    .click();
  await newTicket(page, title);
  const key = page
    .locator("[data-created-toast]")
    .last()
    .locator("[data-ticket-key^=IY-]")
    .first();
  await expect(key).toHaveAttribute("data-ticket-key", /^IY-\d+$/);
  return (await key.getAttribute("data-ticket-key"))!;
}

test(
  "the breadcrumb follows the project, a saved view, a sub-ticket's page and settings",
  { tag: "@slow" },
  async ({ page }) => {
    mkdirSync(SHOTS, { recursive: true });
    await onboard(page, "owner", "Acme");
    await firstProject(page, PROJECT, "IY");
    // The New ticket dialog takes its project when it opens, so wait for the
    // project to come back from the Switchboard first.
    await page.goto("/acme/settings/projects");
    await expect(page.getByText(PROJECT)).toBeVisible();

    // Project › All on the project's list and board.
    await page.goto("/acme/IY");
    await expect(segments(page)).toHaveText([PROJECT, "All"]);
    await expect(
      trail(page).getByRole("link", { name: PROJECT }),
    ).toHaveAttribute("href", "/acme/IY");
    await shoot(page, "project-view");

    // Project › Bugs on a saved view.
    await page.getByRole("button", { name: t("views.tabs.new") }).click();
    const save = page.getByRole("dialog", { name: t("views.save.title") });
    await save
      .getByRole("textbox", { name: t("views.save.name") })
      .fill("Bugs");
    await save.getByRole("button", { name: t("views.save.create") }).click();
    await expect(page).toHaveURL(/\/acme\/IY\/view\//);
    await expect(segments(page)).toHaveText([PROJECT, "Bugs"]);
    await shoot(page, "saved-view");

    // Project › IY-1 › IY-2 on the page of a sub-ticket.
    await page.goto("/acme/IY");
    const parent = await createTicket(page, "Retire the old importer");
    await page.goto(`/acme/IY?ticket=${parent}`);
    const panel = page.locator("[data-slot=ticket-panel]");
    await panel
      .getByRole("button", { name: t("ticket.add.subTicket") })
      .click();
    await page
      .getByRole("menuitem", { name: t("ticket.subTickets.create") })
      .click();
    await newTicket(page, "Move the last customers off it");
    const childRow = panel
      .getByRole("region", { name: t("ticket.section.subTickets") })
      .locator("[data-ticket-row^=IY-]")
      .first();
    await expect(childRow).toHaveAttribute("data-ticket-row", /^IY-\d+$/);
    const child = (await childRow.getAttribute("data-ticket-row"))!;

    await page.goto(`/acme/ticket/${child}`);
    await expect(segments(page)).toHaveText([PROJECT, parent, child]);
    await expect(trail(page).locator("[aria-current=page]")).toHaveText(child);
    await shoot(page, "ticket-page");

    // At 800 px (sidebar as a rail) and 700 px (sidebar as a sheet) the trail
    // is narrower than it is long: what folds is always the start, the menu
    // offers it, and the current key stays whole. At 700 px the project's
    // name no longer fits.
    const full = [PROJECT, parent, child];
    for (const width of [800, 700]) {
      await page.setViewportSize({ width, height: 900 });
      const current = trail(page).locator("[aria-current=page]");
      await expect(current).toHaveText(child);
      await expect(current).toBeVisible();
      expect(
        await current.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
      const shown = await segments(page).allTextContents();
      const folded = full.length - shown.length;
      expect(shown).toEqual(full.slice(folded));
      if (width === 700) expect(folded).toBeGreaterThan(0);
      if (folded > 0) {
        await trail(page)
          .getByRole("button", { name: t("breadcrumb.earlier") })
          .click();
        await expect(page.getByRole("menuitem")).toHaveText(
          full.slice(0, folded),
        );
        await page.keyboard.press("Escape");
      }
      await shoot(page, `ticket-page-${width}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(segments(page)).toHaveText(full);

    // An ancestor is a link to its own page.
    await trail(page).getByRole("link", { name: parent }).click();
    await expect(page).toHaveURL(new RegExp(`/acme/ticket/${parent}$`));
    await expect(segments(page)).toHaveText([PROJECT, parent]);

    // Settings › Members, and the Settings segment leads to General.
    await page.goto("/acme/settings/members");
    await expect(segments(page)).toHaveText([
      t("breadcrumb.settings"),
      t("settings.members"),
    ]);
    await shoot(page, "workspace-settings");
    await trail(page)
      .getByRole("link", { name: t("breadcrumb.settings") })
      .click();
    await expect(page).toHaveURL(/\/acme\/settings\/general$/);
    await expect(segments(page)).toHaveText([
      t("breadcrumb.settings"),
      t("settings.general"),
    ]);

    // Project › Settings › Labels.
    await page.goto("/acme/IY/settings/labels");
    await expect(segments(page)).toHaveText([
      PROJECT,
      t("breadcrumb.settings"),
      t("settings.labels"),
    ]);
    await shoot(page, "project-settings");
  },
);
