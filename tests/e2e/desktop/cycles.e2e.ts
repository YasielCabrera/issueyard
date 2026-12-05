// Cycles end to end (09): a cycle made from the dialog's defaults, tickets
// put in it from the board's bulk bar, Finish with Transfer, and the Progress
// tab kept across a reload.
import type { Page } from "@playwright/test";
import type { Action } from "document-model";
import { Project } from "../../../document-models/project/index.js";
import { t } from "../../../ui/strings/index.js";
import {
  card,
  expect,
  openWorkspace,
  test,
  type ViewsWorld,
} from "./views-world.js";
import type { Desktop } from "./fixture.js";

async function execute(desktop: Desktop, id: string, actions: Action[]) {
  const owner = await desktop.renown.identity("owner");
  const response = await fetch(`${desktop.stack.switchboardUrl}/graphql/r`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${await owner.bearerToken()}`,
    },
    body: JSON.stringify({
      query: `mutation ($id: String!, $actions: [ActionInput!]!) { execute(documentIdOrSlug: $id, actions: $actions) { id } }`,
      variables: {
        id,
        actions: actions.map((a) => ({
          id: a.id,
          type: a.type,
          timestampUtcMs: a.timestampUtcMs,
          input: a.input,
          scope: a.scope,
        })),
      },
    }),
  });
  const body = (await response.json()) as { errors?: unknown[] };
  if (body.errors?.length) throw new Error(JSON.stringify(body.errors));
}

const today = () => new Date().toISOString().slice(0, 10);
const rowOf = (page: Page, name: string) =>
  page.getByTestId(/^cycle-row-/).filter({ hasText: name });

async function newCycle(page: Page, starts?: string) {
  await page
    .getByRole("button", { name: t("cycles.new") })
    .first()
    .click();
  if (starts) await page.getByLabel(t("cycles.dialog.starts")).fill(starts);
  const name = await page.getByLabel(t("cycles.dialog.name")).inputValue();
  await page.getByRole("button", { name: t("cycles.dialog.create") }).click();
  await expect(rowOf(page, name)).toBeVisible({ timeout: 30_000 });
  return name;
}

async function showsInList(
  page: Page,
  world: ViewsWorld,
  name: string,
  text: string,
) {
  await expect(async () => {
    await openWorkspace(page, world, "/TL/cycles");
    await expect(rowOf(page, name).getByTestId(/^cycle-tickets-/)).toHaveText(
      text,
      { timeout: 5_000 },
    );
  }).toPass({ timeout: 90_000 });
}

test(
  "creates a cycle from the defaults, finishes it with a transfer and keeps the Progress tab on reload",
  { tag: "@slow" },
  async ({ page, world, desktop }) => {
    await execute(desktop, world.projects.TL.id, [
      Project.actions.setFeatures({
        features: {
          cycles: true,
          initiatives: true,
          estimates: false,
          subTickets: true,
        },
        at: new Date().toISOString(),
      }),
    ]);
    await openWorkspace(page, world, "/TL/cycles");
    await expect(
      page.getByRole("heading", { name: t("cycles.title") }),
    ).toBeVisible({ timeout: 60_000 });

    const first = await newCycle(page, today());
    const second = await newCycle(page);
    expect([first, second]).toEqual(["Cycle 1", "Cycle 2"]);

    await openWorkspace(page, world, "/TL");
    const picks = ["Todo item 01", "Todo item 02", "Todo item 03"];
    for (const title of picks)
      await card(page, title).click({ modifiers: ["ControlOrMeta"] });
    const bar = page.getByTestId("bulk-bar");
    await bar.getByRole("button", { name: t("views.menu.cycle") }).click();
    await page.getByRole("menuitem", { name: first }).click();
    await expect(
      page.getByText(t("views.bulk.updated", { done: 3, total: 3 })),
    ).toBeVisible();

    await showsInList(page, world, first, "3");
    await rowOf(page, first)
      .getByRole("button", { name: t("cycles.menu") })
      .click();
    await page
      .getByRole("menuitem", { name: t("cycles.action.finish") })
      .click();
    await page
      .getByRole("button", { name: t("cycles.finish.confirm") })
      .click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText(
      t("cycles.transfer.title", { count: 3 }),
    );
    await expect(dialog.getByLabel(t("cycles.transfer.target"))).toHaveValue(
      /.+/,
    );
    await dialog
      .getByRole("button", { name: t("cycles.transfer.confirm") })
      .click();
    await expect(
      page.getByText(t("cycles.transfer.done", { count: 3, target: second })),
    ).toBeVisible({ timeout: 30_000 });

    // AC 09-20
    // AC 12-17
    await rowOf(page, first).getByRole("link", { name: first }).click();
    await page.getByRole("tab", { name: t("cycles.detail.progress") }).click();
    await expect(page).toHaveURL(/tab=progress/);
    await page.reload();
    await expect(
      page.getByRole("tab", { name: t("cycles.detail.progress") }),
    ).toHaveAttribute("aria-selected", "true", { timeout: 60_000 });
    await expect(page).toHaveURL(/tab=progress/);
  },
);
