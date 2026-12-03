// The list half of the chunk 2 walk-through needs a workspace with tickets
// in two projects. It is seeded once per worker through the Switchboard's
// subgraphs (./world.ts), and Connect gets it the way the product delivers
// a workspace. The tests share the page that opened it, whose Connect
// holds what the Switchboard sent.
import type { BrowserContext, Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { expect, test as desktopTest } from "./fixture.js";
import { seedWorld, type TicketSeed, type World } from "./world.js";

export const SLUG = "acme";

export type ViewsWorld = World & { context: BrowserContext; page: Page };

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

/** Every third ticket of a status is High. */
function specs(key: "TL" | "OPS"): TicketSeed[] {
  const byStatus = TICKETS[key] as Record<string, readonly string[]>;
  return Object.entries(byStatus).flatMap(([status, titles]) =>
    titles.map((title, i) => ({
      title,
      status,
      priority: i % 3 === 0 ? ("HIGH" as const) : ("NONE" as const),
    })),
  );
}

export const test = desktopTest.extend<{ page: Page }, { world: ViewsWorld }>({
  world: [
    async ({ desktop, browser }, provide) => {
      const context = await browser.newContext({
        baseURL: desktop.stack.connectUrl,
        viewport: { width: 1440, height: 900 },
        serviceWorkers: "block",
      });
      const page = await context.newPage();
      const world = await seedWorld(page, desktop, {
        name: "Acme",
        slug: SLUG,
        projects: [
          { key: "TL", name: "Ticket Landia", tickets: specs("TL") },
          // OPS has no In Review, for All tickets' merged column (06).
          {
            key: "OPS",
            name: "Operations",
            tickets: specs("OPS"),
            without: ["In Review"],
          },
        ],
      });
      await provide({ ...world, context, page });
      await context.close();
    },
    { scope: "worker", timeout: 600_000 },
  ],
  // Connect's reactor lives in the context's storage, so the tests use the
  // page that opened the world.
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
  // Centre the target in the board first: a column past the viewport's edge
  // would put the pointer in dnd-kit's autoscroll band, which scrolls the
  // board under it and drops the card on the next column over.
  await to.evaluate((el) =>
    el.scrollIntoView({ block: "nearest", inline: "center" }),
  );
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
