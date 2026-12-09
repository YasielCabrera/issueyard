// The Views screens in the desktop Connect over a workspace seeded on the
// Switchboard and delivered to Connect (./world.ts): the board references
// (12 §8, 16 "Reference screenshots"), a tour of every Views screen that
// saves a screenshot of each state under .ph/screens/, and the shell's
// chrome, keyboard, motion and width criteria.
// tests/e2e/references/README.md records approval.
import type { Locator, Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { screen } from "../screens.js";
import { chooseTheme } from "../shell.js";
import { expect, test } from "./fixture.js";
import { expectBoard } from "./parity.js";
import { seedWorld, type TicketSeed, type World } from "./world.js";

test.use({ desktopOptions: { renownOnline: true, name: "views-screens" } });
test.describe.configure({ mode: "serial", timeout: 240_000 });

// Numbered IY-1 to IY-6 in this order.
const TICKETS: TicketSeed[] = [
  { title: "Fix login redirect", status: "Todo", priority: "HIGH" },
  { title: "Write the docs", status: "Todo" },
  {
    title: "Fix label sync when the repository is archived",
    status: "In Progress",
  },
  {
    title: "Polish the board cards",
    status: "In Progress",
    priority: "URGENT",
  },
  { title: "Review drag and drop", status: "In Review" },
  { title: "Check the empty states", status: "In Review" },
];

let page: Page;
let world: World;
/** The saved view the board references are captured from. */
let boardView: string;
const board = () => page.getByTestId("board");
const columns = () => board().getByTestId("board-column");
const card = (title: string) =>
  page.getByTestId("ticket-card").filter({ hasText: title });
const panel = () => page.locator("[data-slot=ticket-panel]");
const shot = (name: string) => screen(page, `views-${name}`);

async function settle() {
  await page.evaluate(() =>
    (document.activeElement as HTMLElement | null)?.blur(),
  );
  await page.mouse.move(720, 880);
}

const discard = () =>
  page.getByRole("button", { name: t("views.edit.discard") });

/** Opens the saved IY board, which shows only the columns that hold tickets. */
async function openBoard() {
  await page.goto(boardView);
  await expect(page.getByTestId("ticket-card")).toHaveCount(6, {
    timeout: 60_000,
  });
  await expect(columns()).toHaveCount(3);
}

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
      { key: "IY", name: "Tracker", tickets: TICKETS },
      { key: "OPS", name: "Operations" },
    ],
    blocks: [
      {
        blocker: "Fix label sync when the repository is archived",
        blocked: "Review drag and drop",
      },
    ],
  });

  // A view nobody edited has no unsaved changes (06 "Unsaved changes stay
  // local"). Hiding the empty groups is one, which the board keeps by saving
  // it as a view of its own.
  await page.goto("/acme/IY");
  await expect(page.getByTestId("ticket-card")).toHaveCount(6, {
    timeout: 60_000,
  });
  await expect(discard()).toHaveCount(0);
  await page.getByRole("button", { name: t("views.toolbar.display") }).click();
  await page
    .getByRole("switch", { name: t("views.display.showEmpty") })
    .setChecked(false);
  await page.keyboard.press("Escape");
  await expect(columns()).toHaveCount(3);
  await page.getByRole("button", { name: t("views.edit.saveAs") }).click();
  await page.getByLabel(t("views.save.name"), { exact: true }).fill("Board");
  await page.getByRole("button", { name: t("views.save.create") }).click();
  await expect(page).toHaveURL(/\/acme\/IY\/view\//);
  boardView = new URL(page.url()).pathname;
  await expect(discard()).toHaveCount(0);
});

test.afterAll(async () => {
  await page.context().close();
});

// AC 12-1
for (const theme of ["light", "dark"] as const) {
  test(`the board with 3 columns and 6 cards, ${theme}`, async () => {
    await page.goto(boardView);
    await chooseTheme(page, theme);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.reload();
    await openBoard();
    // The saved view as saved: no edit bar, no tab dot.
    await expect(discard()).toHaveCount(0);
    await expect(page.getByTestId("unsaved-dot")).toHaveCount(0);
    await expect(card("Review drag and drop").locator("article")).toHaveClass(
      /bg-kanban-card-blocked/,
    );
    await settle();
    await expectBoard(page);
    // The cards' relative times change from run to run.
    await expect(page).toHaveScreenshot(`board-${theme}.png`, {
      animations: "disabled",
      mask: [page.locator("[data-updated]")],
    });
    await shot(`board-${theme}`);
  });
}

test(
  "every Views screen and state, from the board to the palette",
  { tag: "@slow" },
  async () => {
    await page.goto(boardView);
    await chooseTheme(page, "light");
    await openBoard();

    // A card opens the panel; ↑/↓ step through the view; Escape closes it.
    await card("Write the docs").click();
    await expect(page).toHaveURL(/[?&]ticket=IY-/);
    await expect(panel()).toBeVisible();
    await shot("panel-from-card");
    await page.keyboard.press("Escape");
    await expect(panel()).toHaveCount(0);

    // The table, grouped by status, then by priority.
    await page.keyboard.press("2");
    await expect(page.getByTestId("ticket-table")).toBeVisible();
    await expect(page.getByTestId("ticket-row")).toHaveCount(6);
    await shot("table");
    // The title, not the middle of the row, where a property's picker sits.
    await page
      .getByTestId("ticket-row")
      .getByText("Fix label sync when the repository is archived")
      .click();
    await expect(panel()).toBeVisible();
    await shot("panel-from-row");
    await page.keyboard.press("Escape");
    await page.keyboard.press("1");

    // The filter bar with a priority condition.
    await page.getByRole("button", { name: t("views.toolbar.filter") }).click();
    await page.getByRole("option", { name: t("views.field.priority") }).click();
    await shot("filter-picker");
    await page.getByRole("option", { name: t("priority.HIGH") }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("ticket-card")).toHaveCount(1);
    await shot("filtered-board");
    await page
      .getByRole("button", {
        name: t("views.filter.remove", { field: t("views.field.priority") }),
      })
      .click();
    await expect(page.getByTestId("ticket-card")).toHaveCount(6);

    // A column's + opens the dialog in that status.
    await columns()
      .filter({ hasText: "In Review" })
      .getByRole("button", { name: t("views.board.newTicket") })
      .click();
    const dialog = page.getByRole("dialog", { name: t("ticket.new.title") });
    await expect(
      dialog.getByRole("button", {
        name: t("ticket.property.status"),
        exact: true,
      }),
    ).toContainText("In Review");
    await shot("new-ticket-from-column");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    // Selection and the bulk bar.
    await card("Fix login redirect").click({ modifiers: ["ControlOrMeta"] });
    await card("Write the docs").click({ modifiers: ["ControlOrMeta"] });
    await expect(page.getByTestId("bulk-bar")).toBeVisible();
    await shot("bulk-bar");
    await page.keyboard.press("Escape");

    // The palette finds a ticket by its key and opens it.
    await page.keyboard.press("ControlOrMeta+k");
    const palette = page.getByRole("dialog", { name: t("palette.title") });
    await palette.getByRole("combobox").fill("IY-1");
    await expect(palette.getByRole("option").first()).toContainText("IY-1");
    await shot("palette-ref");
    await palette.getByRole("option").first().click();
    await expect(page).toHaveURL(/[?&]ticket=IY-1\b/);
    await expect(panel()).toBeVisible();
    await panel()
      .getByRole("button", { name: t("ticket.close") })
      .click();

    // Search in the palette, then All tickets and My tickets.
    await expect(panel()).toHaveCount(0);
    await page.getByRole("button", { name: t("header.search") }).click();
    await palette.getByRole("combobox").fill("label sync");
    await expect(
      palette.getByRole("option").filter({ hasText: "Fix label sync" }),
    ).toBeVisible();
    await shot("palette-search");
    await page.keyboard.press("Escape");
    await page.goto(`/${world.slug}/all`);
    await expect(page.getByTestId("ticket-card").first()).toBeVisible({
      timeout: 60_000,
    });
    await shot("all-tickets");
    await page.goto(`/${world.slug}/my`);
    await expect(page.getByRole("main")).toContainText(
      t("views.tabs.assigned"),
    );
    await shot("my-tickets");

    // Dark theme, the board and the panel.
    await chooseTheme(page, "dark");
    await openBoard();
    await card("Review drag and drop").click();
    await expect(panel()).toBeVisible();
    await shot("panel-dark");
    await page.keyboard.press("Escape");
  },
);

// AC 12-7
test(
  "shows none of Connect's chrome, and /d/ and /settings lead to the workspace",
  { tag: "@slow" },
  async () => {
    await page.goto(`/d/${world.driveId}`);
    // /d/ lands on /$workspace, and that URL opens the last project (12 §6).
    await expect(page).toHaveURL(new RegExp(`/${world.slug}/IY$`));
    const sidebar = page.getByRole("navigation", { name: t("sidebar.label") });
    await expect(sidebar).toContainText("Tracker");
    // One sidebar, ours, and no Connect home cards or drive views.
    await expect(page.locator("[data-slot=sidebar]")).toHaveCount(1);
    await expect(page.getByText("Drives", { exact: true })).toHaveCount(0);
    await expect(page.locator("[data-testid*=drive-view]")).toHaveCount(0);
    for (const path of ["/settings", "/settings/packages"]) {
      await page.goto(path);
      // Home is the last workspace.
      await expect(page).toHaveURL(new RegExp(`/${world.slug}(/[A-Z]+)?$`));
      await expect(page.locator("[data-slot=sidebar]")).toHaveCount(1);
    }
  },
);

/** Tabs through the page until focus comes back, returning each stop's ring. */
async function tabStops(limit = 250) {
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
    window.getSelection()?.removeAllRanges();
  });
  const stops: { id: string; ring: boolean; visible: boolean; html: string }[] =
    [];
  for (let i = 0; i < limit; i += 1) {
    await page.keyboard.press("Tab");
    const stop = await page.evaluate(async () => {
      const el = document.activeElement as HTMLElement | null;
      if (!el || el === document.body) return null;
      // The ring fades in; read it once the transition has finished.
      await Promise.all(el.getAnimations().map((a) => a.finished));
      el.dataset.tabStop ??= String(Math.random());
      const style = getComputedStyle(el);
      const ring =
        (style.boxShadow !== "none" && style.boxShadow !== "") ||
        (style.outlineStyle !== "none" && style.outlineWidth !== "0px");
      const box = el.getBoundingClientRect();
      return {
        id: el.dataset.tabStop,
        ring,
        visible: box.width > 0 && box.height > 0,
        html: el.outerHTML.slice(0, 120),
      };
    });
    if (!stop) continue;
    if (stops.some((s) => s.id === stop.id)) break;
    stops.push(stop);
  }
  return stops;
}

/** The enabled controls on the page that a person could act on. */
const controls = (scope: Locator) =>
  scope.locator(
    "button:not([disabled]):visible, a[href]:visible, input:not([disabled]):visible, select:visible, textarea:visible, [role=switch]:visible, [role=checkbox]:visible",
  );

// AC 12-8
test(
  "reaches every control by Tab with a visible ring in both themes, and nothing moves under reduced motion",
  { tag: "@slow" },
  async () => {
    for (const theme of ["light", "dark"] as const) {
      await chooseTheme(page, theme);
      for (const path of ["/IY", "/IY?ticket=IY-2", "/settings/general"]) {
        await page.goto(`/${world.slug}${path}`);
        await expect(page.getByRole("main")).toBeVisible();
        if (path === "/IY")
          await expect(page.getByTestId("ticket-card")).toHaveCount(6);
        if (path.includes("ticket=")) await expect(panel()).toBeVisible();
        if (path.includes("settings"))
          await expect(
            page.getByLabel(t("settings.workspace.name")),
          ).toHaveValue("Acme");
        const stops = await tabStops();
        expect(stops.length).toBeGreaterThan(5);
        const unringed = stops
          .filter((s) => s.visible && !s.ring)
          .map((s) => s.html);
        expect(unringed, `${theme} ${path}: stops without a ring`).toEqual([]);
        const reached = new Set(stops.map((s) => s.id));
        const missed = await controls(page.locator("body")).evaluateAll(
          (els, ids) =>
            els
              .filter((el) => {
                const reached = (node: Element) =>
                  ids.includes((node as HTMLElement).dataset.tabStop ?? "");
                if (el.closest("[aria-hidden=true], [inert]") || reached(el))
                  return false;
                // A tab list is one Tab stop, its other tabs a roving tabindex
                // reached with the arrow keys (the WAI-ARIA tabs pattern).
                const group = el.closest("[role=tablist], [role=radiogroup]");
                return !(
                  group && [...group.querySelectorAll("*")].some(reached)
                );
              })
              .map((el) => el.outerHTML.slice(0, 120)),
          [...reached],
        );
        expect(missed, `${theme} ${path}: controls Tab never reached`).toEqual(
          [],
        );
      }
    }

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/${world.slug}/IY`);
    await card("Write the docs").click();
    await expect(panel()).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    const moving = await page.evaluate(() =>
      document
        .getAnimations()
        .filter((a) => {
          const effect = a.effect as KeyframeEffect | null;
          const timing = effect?.getComputedTiming();
          return (timing?.duration as number) > 0;
        })
        .map((a) =>
          (a.effect as KeyframeEffect).target?.outerHTML.slice(0, 80),
        ),
    );
    expect(moving).toEqual([]);
    await page.keyboard.press("Escape");
    await page.emulateMedia({ reducedMotion: null });
  },
);

// AC 12-9
test(
  "shows a rail at 800 px and a sheet at 700 px, with no horizontal page scroll",
  { tag: "@slow" },
  async () => {
    for (const width of [800, 700]) {
      await page.setViewportSize({ width, height: 900 });
      for (const path of ["/IY", "/my", "/settings/general"]) {
        await page.goto(`/${world.slug}${path}`);
        await expect(page.getByRole("main")).toBeVisible();
        if (width === 800)
          await expect(page.locator("[data-slot=sidebar]")).toHaveAttribute(
            "data-state",
            "collapsed",
          );
        else {
          await expect(page.locator("[data-slot=sidebar]:visible")).toHaveCount(
            0,
          );
          await page
            .getByRole("button", { name: t("header.toggleSidebar") })
            .click();
          await expect(page.locator("[data-mobile=true]")).toBeVisible();
          await page.keyboard.press("Escape");
        }
        // The board's track scrolls inside itself; the page never does.
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth),
        ).toBeLessThanOrEqual(width);
        await shot(`width-${width}${path.replace(/\//g, "-")}`);
      }
    }
    await page.setViewportSize({ width: 1440, height: 900 });
  },
);
