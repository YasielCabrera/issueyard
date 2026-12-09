// The ticket screens and the settings pages in the desktop Connect, over a
// workspace seeded on the Switchboard and delivered to Connect (./world.ts),
// and the reference captures of the ticket panel and Workspace → General
// (12 §8, 16 "Reference screenshots"). tests/e2e/references/README.md
// records their approval.
import type { Locator, Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { screen } from "../screens.js";
import { chooseTheme } from "../shell.js";
import { expect, test } from "./fixture.js";
import { expectPanel, expectSettings } from "./parity.js";
import { seedWorld, type World } from "./world.js";

test.use({ desktopOptions: { renownOnline: true, name: "ticket-screens" } });
test.describe.configure({ mode: "serial" });

let world: World;
let page: Page;
const panel = () => page.locator("[data-slot=ticket-panel]");
const exact = { exact: true };

/**
 * Timestamps and ticket keys, and not a control. A card under the panel still
 * has a box, and masking it paints over the panel; those stay out.
 */
async function panelMasks(root: Page): Promise<Locator[]> {
  const frame = panel();
  const bounds = await frame.boundingBox();
  const candidates = root.locator(
    "time, [data-updated], [data-testid=ticket-card] [data-ticket-key], [data-slot=ticket-panel] header [data-ticket-key]",
  );
  const masks: Locator[] = [frame.locator("dd").first()];
  if (!bounds) return masks;
  const count = await candidates.count();
  for (let i = 0; i < count; i++) {
    const item = candidates.nth(i);
    const box = await item.boundingBox();
    if (!box) continue;
    const inPanel = await item.evaluate(
      (el) => el.closest("[data-slot=ticket-panel]") !== null,
    );
    const covered =
      box.x >= bounds.x &&
      box.y >= bounds.y &&
      box.x + box.width <= bounds.x + bounds.width &&
      box.y + box.height <= bounds.y + bounds.height;
    if (inPanel || !covered) masks.push(item);
  }
  return masks;
}

const key = (title: string) => world.tickets[title].key;

async function pick(
  scope: Locator,
  property: string,
  option: string | RegExp,
  multi = false,
) {
  await scope
    .getByRole("button", { name: property, ...exact })
    .first()
    .click();
  await page.getByRole("option", { name: option }).first().click();
  if (multi) await page.keyboard.press("Escape");
  await expect(page.getByRole("option")).toHaveCount(0);
}

// One page for the file: Connect's reactor, which holds the workspace the
// Switchboard delivered, lives in the browser context's storage.
test.beforeAll(async ({ browser, desktop }) => {
  const context = await browser.newContext({
    baseURL: desktop.stack.connectUrl,
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  page = await context.newPage();
  world = await seedWorld(page, desktop, {
    name: "Acme",
    slug: "acme",
    projects: [
      {
        key: "TL",
        name: "Tracker",
        labels: ["bug"],
        tickets: [
          { title: "Fix login redirect", status: "Todo" },
          { title: "Write the docs", status: "Todo" },
          {
            title: "Fix label sync when the repository is archived",
            status: "In Progress",
          },
        ],
      },
      { key: "OPS", name: "Operations", labels: ["bug"] },
    ],
  });
});

test.afterAll(async () => {
  await page.context().close();
});

// The references come first, before any test edits the tickets.
// AC 12-1
for (const theme of ["light", "dark"] as const) {
  test(`the ticket panel and Workspace → General, ${theme}`, async () => {
    await page.goto(`/${world.slug}/settings/general`);
    await chooseTheme(page, theme);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: t("settings.general") }),
    ).toBeVisible();
    await expect(page.getByLabel(t("settings.workspace.name"))).toHaveValue(
      "Acme",
    );
    await page.evaluate(() =>
      (document.activeElement as HTMLElement | null)?.blur(),
    );
    await page.mouse.move(720, 450);
    await expectSettings(page);
    await expect(page).toHaveScreenshot(`settings-general-${theme}.png`, {
      animations: "disabled",
    });

    await page.goto(
      `/${world.slug}/TL?ticket=${key("Fix label sync when the repository is archived")}`,
    );
    await expect(panel().getByLabel(t("ticket.title"), exact)).toHaveValue(
      "Fix label sync when the repository is archived",
    );
    await page.evaluate(() =>
      (document.activeElement as HTMLElement | null)?.blur(),
    );
    await page.mouse.move(200, 450);
    await expect
      .poll(() =>
        panel().evaluate((el) => Math.round(el.getBoundingClientRect().width)),
      )
      .toBe(720);
    await expectPanel(page);
    // The parts that load after the panel: the first theme's capture
    // otherwise caught the screen without them, the second one with them.
    await expect(
      page.getByRole("link", {
        name: t("sidebar.nav.initiatives"),
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      panel().getByText(t("ticket.watch.watching"), exact),
    ).toBeVisible();
    await expect(
      panel().getByText(t("initiatives.picker.none"), exact),
    ).toBeVisible();
    await expect(page).toHaveScreenshot(`ticket-panel-${theme}.png`, {
      animations: "disabled",
      mask: await panelMasks(page),
    });
  });
}

// AC 05-25
test(
  "the panel opens from ?ticket=, is 720 px, closes on Escape, and Expand opens the page with the properties sidebar",
  { tag: "@slow" },
  async () => {
    await page.goto(`/${world.slug}/TL?ticket=${key("Fix login redirect")}`);
    const detail = panel();
    await expect(detail.getByLabel(t("ticket.title"), exact)).toHaveValue(
      "Fix login redirect",
    );
    await expect
      .poll(() =>
        detail.evaluate((el) => Math.round(el.getBoundingClientRect().width)),
      )
      .toBe(720);
    await page.locator("body").press("Escape");
    await expect(detail).toHaveCount(0);
    await expect(page).not.toHaveURL(/ticket=/);

    await page.goto(`/${world.slug}/TL?ticket=${key("Fix login redirect")}`);
    await expect(page).toHaveURL(/ticket=TL-/);
    await detail.getByRole("button", { name: t("ticket.expand") }).click();
    await expect(page).toHaveURL(/\/ticket\/TL-/);
    const sidebar = page.locator("[data-slot=ticket-properties]");
    await expect(sidebar).toBeVisible();
    await expect
      .poll(() =>
        sidebar.evaluate((el) => Math.round(el.getBoundingClientRect().width)),
      )
      .toBe(340);
    await screen(page, "ticket-page");
  },
);

test(
  "a ticket is edited in the panel: fields, sub-ticket, relation, comment with a reply and a reaction, undo, archive and move",
  { tag: "@slow" },
  async () => {
    await page.goto(`/${world.slug}/TL?ticket=${key("Write the docs")}`);
    const detail = panel();
    await expect(detail.getByLabel(t("ticket.title"), exact)).toHaveValue(
      "Write the docs",
    );

    const title = detail.getByLabel(t("ticket.title"), exact);
    await title.fill("Write the setup docs");
    await title.press("Enter");
    await pick(detail, t("ticket.property.status"), "In Progress");
    await pick(detail, t("ticket.property.priority"), t("priority.high"));
    await pick(
      detail,
      t("ticket.property.assignees"),
      t("ticket.assignee.me"),
      true,
    );
    await pick(detail, t("ticket.property.labels"), "bug", true);
    await detail
      .getByRole("textbox", { name: t("ticket.description.label") })
      .fill("Explain the redirect.");
    await detail
      .getByRole("textbox", { name: t("ticket.description.label") })
      .blur();
    const activity = detail.getByRole("region", {
      name: t("ticket.activity.title"),
    });
    await expect(activity).toContainText(
      t("ticket.activity.renamed", {
        old: "Write the docs",
        new: "Write the setup docs",
      }),
    );
    await expect(activity).toContainText(
      t("ticket.activity.moved", { from: "Todo", to: "In Progress" }),
    );
    await expect(activity).toContainText(t("ticket.activity.description"));

    // Undo: Urgent, then ⌘Z back to High.
    await pick(detail, t("ticket.property.priority"), t("priority.urgent"));
    await page.keyboard.press("ControlOrMeta+z");
    await expect(
      detail.getByRole("button", {
        name: t("ticket.property.priority"),
        ...exact,
      }),
    ).toContainText(t("priority.high"));

    // TL-1 as a sub-ticket, and blocked by TL-3.
    await detail
      .getByRole("button", { name: t("ticket.add.subTicket") })
      .click();
    await page
      .getByRole("menuitem", { name: t("ticket.subTickets.addExisting") })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: t("ticket.subTickets.chooseTicket") })
      .click();
    await page.getByRole("option", { name: /Fix login redirect/ }).click();
    await expect(
      detail.getByRole("region", { name: t("ticket.section.subTickets") }),
    ).toContainText("Fix login redirect");
    await detail
      .getByRole("button", { name: t("ticket.add.relation") })
      .click();
    await page
      .getByRole("menuitem", { name: t("ticket.relation.add") })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: t("ticket.relation.chooseTicket") })
      .click();
    await page.getByRole("option", { name: /Fix label sync/ }).click();
    await expect(detail.getByText(/Blocked by TL-/)).toBeVisible();

    // A comment, a reply and a reaction.
    await detail
      .getByLabel(t("ticket.comment.label"), { exact: true })
      .last()
      .fill("Draft is up.");
    await detail
      .getByLabel(t("ticket.comment.label"), { exact: true })
      .last()
      .press("ControlOrMeta+Enter");
    const comment = activity
      .locator("[data-comment]")
      .filter({ hasText: "Draft is up." });
    await comment
      .getByRole("button", { name: t("ticket.comment.reply") })
      .click();
    await detail
      .getByLabel(t("ticket.comment.label"), { exact: true })
      .first()
      .fill("Reviewing it now.");
    await detail
      .getByRole("button", { name: t("ticket.comment.reply") })
      .last()
      .click();
    await expect(activity).toContainText("Reviewing it now.");
    await comment
      .getByRole("button", { name: t("ticket.reaction.add") })
      .click();
    await page
      .getByRole("button", {
        name: t("ticket.reaction.react", { emoji: "🎉" }),
      })
      .click();
    await expect(
      comment.getByRole("button", {
        name: t("ticket.reaction.chip", { emoji: "🎉", count: 1 }),
      }),
    ).toBeVisible();
    await screen(page, "ticket-panel-edited-in-place");

    // Archive and restore, then move to OPS with its sub-ticket.
    await detail.getByRole("button", { name: t("ticket.menu") }).click();
    await page.getByRole("menuitem", { name: t("ticket.archive") }).click();
    await expect(detail.getByText(/Archived on/)).toBeVisible();
    await detail
      .getByRole("button", { name: t("ticket.restore") })
      .first()
      .click();
    await expect(detail.getByText(/Archived on/)).toHaveCount(0);
    await detail.getByRole("button", { name: t("ticket.menu") }).click();
    await page.getByRole("menuitem", { name: t("ticket.move.open") }).click();
    const move = page.getByRole("dialog").filter({
      has: page.getByRole("combobox", { name: t("ticket.move.target") }),
    });
    await expect(move).toContainText(t("ticket.move.subtree", { count: 1 }));
    await move.getByRole("combobox", { name: t("ticket.move.target") }).click();
    await page.getByRole("option", { name: /OPS/ }).click();
    await expect(move.getByTestId("move-status")).toContainText("In Progress");
    await move.getByRole("button", { name: t("ticket.move.submit") }).click();
    await expect(
      page.getByRole("combobox", { name: t("ticket.move.target") }),
    ).toHaveCount(0);
    await expect(
      detail.locator("header [data-ticket-key^='OPS-']"),
    ).toBeVisible();
    await expect(
      detail.getByRole("button", {
        name: t("ticket.property.status"),
        ...exact,
      }),
    ).toContainText("In Progress");
    await screen(page, "ticket-panel-moved");
  },
);

test(
  "the settings pages render and save in the desktop Connect",
  { tag: "@slow" },
  async () => {
    for (const [path, title] of [
      ["settings/general", t("settings.general")],
      ["settings/members", t("settings.members")],
      ["settings/projects", t("settings.projects")],
      ["settings/preferences", t("settings.preferences")],
      ["settings/about", t("settings.about")],
      ["TL/settings/general", t("settings.general")],
      ["TL/settings/statuses", t("settings.statuses")],
      ["TL/settings/labels", t("settings.labels")],
      ["TL/settings/features", t("settings.features")],
      ["TL/settings/automation", t("settings.automation")],
    ] as const) {
      await page.goto(`/${world.slug}/${path}`);
      await expect(
        page.getByRole("heading", { level: 1, name: title }),
      ).toBeVisible();
      await screen(page, `settings-${path.replaceAll("/", "-")}`);
    }
    await page.goto(`/${world.slug}/settings/general`);
    const name = page.getByLabel(t("settings.workspace.name"));
    await name.fill("Acme Labs");
    await name.press("Enter");
    await expect(page.getByText(t("settings.saved"))).toBeVisible();
    await name.fill("Acme");
    await name.press("Enter");
    await expect(page.getByText(t("settings.saved"))).toBeVisible();
  },
);
