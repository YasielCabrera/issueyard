// The CI rows of 06 "Performance budgets" that a browser measures, on the
// seeded workspace of ./world.ts: the board of 2,000 tickets, the 1,500-card
// Done column, the table of 10,000, a drop, search and the palette, and the
// side panel. ./probe.ts says how each number is taken; ./budget.ts holds
// the three-runs rule.
import type { Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { signIn } from "../../e2e/desktop/fixture.js";
import { drag } from "../../e2e/desktop/views-world.js";
import { bulkTitle } from "./bulk-index.js";
import { withinBudget } from "./budget.js";
import { armDropFrame, armPaint, paintedAt, scrollColumn } from "./probe.js";
import {
  DROP_TICKET,
  expect,
  PANEL_TICKET,
  sidebar,
  SLUG,
  test,
} from "./world.js";

const BOARD = "[data-testid=board]";
const CARD = "[data-testid=ticket-card]";
const columnOf = (name: string) =>
  `${BOARD} [data-testid=board-column][aria-label="${name}"]`;

/** In-app navigation, so each measured screen mounts fresh. */
async function toInbox(page: Page) {
  await sidebar(page)
    .getByRole("link", { name: t("sidebar.nav.inbox"), exact: true })
    .click();
  await expect(page.getByTestId("board")).toHaveCount(0);
  await expect(page.getByTestId("ticket-table")).toHaveCount(0);
}

async function openBoard(page: Page) {
  await toInbox(page);
  await sidebar(page).getByText("Ticket Landia", { exact: true }).click();
  await expect(
    page.locator(columnOf("Done")).locator(CARD).first(),
  ).toBeVisible();
}

// AC 06-26
test("board of 2,000 tickets: first cards painted ≤ 400 ms after navigation", async ({
  page,
}) => {
  await withinBudget(
    "board first cards",
    { max: 400, unit: "ms" },
    async () => {
      await toInbox(page);
      const probe = await armPaint(page, {
        trigger: "click",
        shown: { selector: `${BOARD} ${CARD}` },
      });
      await sidebar(page).getByText("Ticket Landia", { exact: true }).click();
      const { ms, fetches } = await probe.painted();
      return { value: Math.round(ms), detail: { fetches } };
    },
  );
});

// AC 06-26
test("scrolling the 1,500-card Done column: no frame over 32 ms, at most 60 cards mounted", async ({
  page,
}) => {
  let maxMounted = 0;
  await withinBudget(
    "Done column scroll, longest frame",
    { max: 32, unit: "ms" },
    async () => {
      await openBoard(page);
      await expect(
        page.locator(columnOf("Done")).getByText("1500", { exact: true }),
      ).toBeVisible();
      const result = await scrollColumn(page, columnOf("Done"), 1500, 150);
      expect(result.reached, "scrolled to the last card").toBe(1499);
      maxMounted = Math.max(maxMounted, result.maxMounted);
      return {
        value: Math.round(result.longestFrameMs * 10) / 10,
        detail: {
          frames: result.frames,
          over32: result.slowFrames,
          maxMounted: result.maxMounted,
        },
      };
    },
  );
  expect(maxMounted, "card elements mounted in the column").toBeLessThanOrEqual(
    60,
  );
});

// AC 06-26
test("open the side panel: ≤ 150 ms from click, for a ticket in the local reactor", async ({
  page,
}) => {
  await openBoard(page);
  const panel = page.locator("[data-slot=ticket-panel]");
  await withinBudget("side panel", { max: 150, unit: "ms" }, async () => {
    const probe = await armPaint(page, {
      trigger: "click",
      shown: { selector: "[data-slot=ticket-panel]", value: PANEL_TICKET },
    });
    await page.locator(CARD).filter({ hasText: PANEL_TICKET }).click();
    const { ms, fetches } = await probe.painted();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
    return { value: Math.round(ms), detail: { fetches } };
  });
});

/** Numbers whose ticket is the only one in TL that a search for the number finds. */
const QUERIES = ["1234", "1567", "1890"];

// AC 06-26
test("view search: results ≤ 200 ms after the last keystroke, debounce included", async ({
  page,
}) => {
  await openBoard(page);
  await withinBudget(
    "view search",
    { max: 200, unit: "ms" },
    async (attempt) => {
      const query = QUERIES[attempt - 1];
      await page.keyboard.press("/");
      const probe = await armPaint(page, {
        trigger: "keydown",
        finalValue: query,
        shown: {
          selector: `${BOARD} ${CARD}`,
          count: 1,
          text: bulkTitle("TL", Number(query)),
        },
      });
      await page.keyboard.type(query, { delay: 40 });
      const { ms, fetches } = await probe.painted();
      await page.keyboard.press("Escape");
      await expect(
        page.locator(columnOf("Done")).locator(CARD).first(),
      ).toBeVisible();
      return { value: Math.round(ms), detail: { fetches } };
    },
  );
});

// AC 06-26
test("palette: ticket results ≤ 200 ms after the last keystroke, debounce included", async ({
  page,
}) => {
  await openBoard(page);
  const palette = page.getByRole("dialog", { name: t("palette.title") });
  await withinBudget("palette", { max: 200, unit: "ms" }, async (attempt) => {
    const query = QUERIES[attempt - 1];
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette).toBeVisible();
    const probe = await armPaint(page, {
      trigger: "keydown",
      finalValue: query,
      shown: {
        selector: "[role=dialog] [role=option]",
        text: bulkTitle("TL", Number(query)),
      },
    });
    await page.keyboard.type(query, { delay: 40 });
    const { ms, fetches } = await probe.painted();
    await page.keyboard.press("Escape");
    await expect(palette).toHaveCount(0);
    return { value: Math.round(ms), detail: { fetches } };
  });
});

// AC 06-26
test("table of 10,000 rows: first paint ≤ 500 ms", async ({ page }) => {
  const allTickets = () =>
    sidebar(page).getByRole("link", {
      name: t("sidebar.nav.allTickets"),
      exact: true,
    });
  await allTickets().click();
  await expect(page.getByTestId("board")).toBeVisible();
  // The view keeps its layout across navigation (06 "Saved views").
  await page.keyboard.press("ControlOrMeta+k");
  await page
    .getByRole("dialog", { name: t("palette.title") })
    .getByRole("option", { name: t("palette.cmd.table") })
    .click();
  await expect(page.getByTestId("ticket-row").first()).toBeVisible();
  await withinBudget(
    "table first paint",
    { max: 500, unit: "ms" },
    async () => {
      await toInbox(page);
      const probe = await armPaint(page, {
        trigger: "click",
        shown: {
          selector: "[data-testid=ticket-table] [data-testid=ticket-row]",
        },
      });
      await allTickets().click();
      const { ms, fetches } = await probe.painted();
      return { value: Math.round(ms), detail: { fetches } };
    },
  );
});

/** Drags the drop ticket to the other of Todo and In Progress, and returns that column. */
async function dropAcross(page: Page, card: string) {
  const inTodo = await page.locator(`${columnOf("Todo")} ${card}`).count();
  const to = inTodo ? "In Progress" : "Todo";
  return {
    to,
    drag: () =>
      drag(
        page,
        page.locator(card),
        page.locator(columnOf(to)).locator(CARD).first(),
        "top",
      ),
  };
}

// AC 06-26
test("drop on the board: the card is at its new place in the frame after the drop", async ({
  page,
  world,
}) => {
  const card = `${CARD}[data-ticket="${world.tickets[DROP_TICKET].key}"]`;
  await openBoard(page);
  await withinBudget(
    "drop, frames until the card is in place",
    { max: 1, unit: "frames" },
    async () => {
      const drop = await dropAcross(page, card);
      const probe = await armDropFrame(page, card, columnOf(drop.to));
      await drop.drag();
      const { frames } = await probe.frame();
      return { value: frames };
    },
  );
});

// AC 06-26
test("drop on the board: another open view updates ≤ 1 s", async ({
  page,
  world,
  browser,
  desktop,
}) => {
  const card = `${CARD}[data-ticket="${world.tickets[DROP_TICKET].key}"]`;
  // The other open view is another Connect on the same Switchboard: one
  // browser profile holds one Connect tab.
  const elsewhere = await browser.newContext({
    baseURL: desktop.stack.connectUrl,
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  const other = await elsewhere.newPage();
  await signIn(other, "owner");
  // Onboarding opens the workspace of an account that has one.
  await other.waitForURL(new RegExp(`/${SLUG}(/|$)`), { timeout: 90_000 });
  await sidebar(other)
    .getByText("Ticket Landia", { exact: true })
    .click({ timeout: 60_000 });
  await expect(other.locator(card)).toBeVisible({ timeout: 60_000 });
  await openBoard(page);
  try {
    await withinBudget(
      "drop, other view updated",
      { max: 1000, unit: "ms" },
      async () => {
        const drop = await dropAcross(page, card);
        const probe = await armDropFrame(page, card, columnOf(drop.to));
        const seen = paintedAt(other, {
          selector: `${columnOf(drop.to)} ${card}`,
        });
        await drop.drag();
        const { releasedAt } = await probe.frame();
        return { value: Math.round((await seen) - releasedAt) };
      },
    );
  } finally {
    await elsewhere.close();
  }
});
