// The list half of the chunk 2 walk-through needs a workspace with tickets
// in two projects. It is built once per worker the way the walk-through
// builds one (./product.ts): the owner signs in, creates the workspace in
// onboarding, creates both projects, and creates every ticket in the
// new-ticket dialog. The tests share that page, whose Connect holds what the
// product wrote.
import type { BrowserContext, Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { expect, test as desktopTest } from "./fixture.js";
import {
  anotherProject,
  createTickets,
  firstProject,
  onboard,
  type TicketSpec,
} from "./product.js";

export const SLUG = "acme";

export type World = { context: BrowserContext; page: Page };

/** Ticket titles per project and status, in board order. */
export const TICKETS = {
  TL: {
    Backlog: [
      "Sketch the onboarding tour",
      "Collect feedback on filters",
      "Archive old views",
    ],
    Todo: Array.from(
      { length: 14 },
      (_, i) => `Todo item ${String(i + 1).padStart(2, "0")}`,
    ),
    "In Progress": [
      "Fix label sync",
      "Polish the board cards",
      "Speed up the palette",
    ],
    "In Review": ["Review drag and drop"],
    Done: Array.from({ length: 6 }, (_, i) => `Shipped thing ${i + 1}`),
  },
  OPS: {
    Todo: ["Rotate the bot key", "Renew certificates", "Back up the data dir"],
    "In Progress": ["Patch the Switchboard", "Upgrade Node"],
    Done: ["Set up monitoring", "Write the runbook"],
  },
} as const;

/**
 * The dialog puts each new ticket at the top of its status (06 "New
 * tickets"), so each status's titles are created last first to land in the
 * listed order. Every third ticket is High.
 */
function specs(key: "TL" | "OPS"): TicketSpec[] {
  const byStatus = TICKETS[key] as Record<string, readonly string[]>;
  return Object.entries(byStatus).flatMap(([status, titles]) =>
    titles.map((title, i) => ({ title, status, high: i % 3 === 0 })).reverse(),
  );
}

export const test = desktopTest.extend<{ page: Page }, { world: World }>({
  world: [
    async ({ desktop, browser }, provide) => {
      const context = await browser.newContext({
        baseURL: desktop.stack.connectUrl,
        viewport: { width: 1440, height: 900 },
        serviceWorkers: "block",
      });
      const page = await context.newPage();
      await onboard(page, "owner", "Acme");
      await firstProject(page, "Ticket Landia", "TL");
      await anotherProject(page, SLUG, "Operations", "OPS");
      await createTickets(page, SLUG, "TL", specs("TL"));
      await createTickets(page, SLUG, "OPS", specs("OPS"));
      await provide({ context, page });
      await context.close();
    },
    { scope: "worker", timeout: 600_000 },
  ],
  // Connect's reactor lives in the context's storage, so the tests use the
  // page that built the world.
  page: async ({ world }, provide) => {
    await provide(world.page);
  },
});

export { expect };

/** Opens `path` under the workspace in the world's page. */
export async function openWorkspace(page: Page, _world: World, path = "") {
  await page.goto(`/${SLUG}${path}`);
  await expect(
    page
      .getByRole("navigation", { name: t("sidebar.label") })
      .getByText("Ticket Landia"),
  ).toBeVisible({ timeout: 60_000 });
}

export const board = (page: Page) => page.getByTestId("board");
export const column = (page: Page, name: string) =>
  board(page)
    .getByTestId("board-column")
    .filter({ has: page.getByRole("heading", { name, exact: true }) });
export const card = (page: Page, title: string) =>
  page.getByTestId("ticket-card").filter({ hasText: title });
export const row = (page: Page, title: string) =>
  page.getByTestId("ticket-row").filter({ hasText: title });

/** Drags with the pointer past the 6 px activation distance (06 "Drag and drop"). */
export async function drag(
  page: Page,
  from: ReturnType<Page["locator"]>,
  to: ReturnType<Page["locator"]>,
  where: "top" | "center" = "center",
) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, {
    steps: 4,
  });
  const y = where === "top" ? b.y + 8 : b.y + b.height / 2;
  await page.mouse.move(b.x + b.width / 2, y, { steps: 12 });
  await page.mouse.up();
}
