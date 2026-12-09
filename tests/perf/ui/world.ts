// The seeded workspace of 06 "Performance budgets", once per worker: the
// desktop stack of the e2e fixture, the owner's first run, workspace `perf`
// with project TL and seven more, a few real tickets written from Connect
// (tests/e2e/desktop/world.ts), then the stack stopped while ./bulk-index.ts
// fills the index to 2,000 tickets in TL (1,500 Done) and 10,000 in all, and
// started again on the same data.
import type { BrowserContext, Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { expect, test as desktopTest } from "../../e2e/desktop/fixture.js";
import { seedWorld, type World } from "../../e2e/desktop/world.js";
import { bulkLoadIndex, type BulkProject } from "./bulk-index.js";

export const SLUG = "perf";

/** The real tickets: the drop moves the first, the side panel opens the second. */
export const DROP_TICKET = "Perf drop card";
export const PANEL_TICKET = "Perf panel ticket";

const STATUSES = [
  "Backlog",
  "Todo",
  "In Progress",
  "In Review",
  "Done",
  "Canceled",
];
const OTHER_KEYS = ["PA", "PB", "PC", "PD", "PE", "PF", "PG"];

export type PerfWorld = World & {
  context: BrowserContext;
  page: Page;
};

export const test = desktopTest.extend<{ page: Page }, { world: PerfWorld }>({
  world: [
    async ({ desktop, browser }, provide) => {
      const context = await browser.newContext({
        baseURL: desktop.stack.connectUrl,
        viewport: { width: 1440, height: 900 },
        serviceWorkers: "block",
      });
      const page = await context.newPage();
      const world = await seedWorld(page, desktop, {
        name: "Perf",
        slug: SLUG,
        projects: [
          {
            key: "TL",
            name: "Ticket Landia",
            tickets: [
              { title: DROP_TICKET, status: "Todo" },
              { title: PANEL_TICKET, status: "In Progress" },
            ],
          },
          ...OTHER_KEYS.map((key) => ({ key, name: `Project ${key}` })),
        ],
      });

      // TL: 2,000 across its 6 statuses, 1,500 Done; the real two count.
      const bulk: BulkProject[] = [
        {
          projectId: world.projects.TL.id,
          key: "TL",
          perStatus: {
            Backlog: 100,
            Todo: 99,
            "In Progress": 99,
            "In Review": 100,
            Done: 1500,
            Canceled: 100,
          },
        },
        // The other 8,000, spread over the other seven projects and statuses.
        ...OTHER_KEYS.map((key, p) => {
          const total = p < 6 ? 1143 : 8000 - 6 * 1143;
          return {
            projectId: world.projects[key].id,
            key,
            perStatus: Object.fromEntries(
              STATUSES.map((status, s) => [
                status,
                Math.floor(total / 6) + (s < total % 6 ? 1 : 0),
              ]),
            ),
          };
        }),
      ];
      await desktop.stack.stop();
      const loaded = await bulkLoadIndex(
        desktop.stack.dataDir,
        world.tickets[PANEL_TICKET].id,
        bulk,
      );
      console.log(`bulk index: ${loaded.added} rows in ${loaded.ms} ms`);
      await desktop.restart();
      await page.goto(`/${SLUG}/TL`);
      await expect(
        page.getByTestId("ticket-card").filter({ hasText: DROP_TICKET }),
      ).toBeVisible({ timeout: 60_000 });
      await provide({ ...world, context, page });
      await context.close();
    },
    { scope: "worker", timeout: 600_000 },
  ],
  page: async ({ world }, provide) => {
    await provide(world.page);
  },
});

export { expect };

export const sidebar = (page: Page) =>
  page.getByRole("navigation", { name: t("sidebar.label") });
