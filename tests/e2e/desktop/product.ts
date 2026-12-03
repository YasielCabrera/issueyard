// The steps of the chunk 2 walk-through that build a workspace through the
// product's own screens: sign in and finish the first run, create the
// workspace in onboarding, create projects, and create tickets in the
// new-ticket dialog. walkthrough.e2e.ts and the Views tests share them.
import type { Locator, Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { expect, finishFirstRun, type AccountName } from "./fixture.js";

/** Picks `option` from a property's picker inside `scope`. */
export async function pick(
  page: Page,
  scope: Locator,
  property: string,
  option: string | RegExp,
  multi = false,
) {
  await scope
    .getByRole("button", { name: property, exact: true })
    .first()
    .click();
  await page.getByRole("option", { name: option }).first().click();
  if (multi) await page.keyboard.press("Escape");
  await expect(page.getByRole("option")).toHaveCount(0);
}

/** Fills and submits the open Create project dialog. */
export async function createProject(page: Page, name: string, key: string) {
  const dialog = page.getByRole("dialog", { name: t("project.create.title") });
  await dialog.getByLabel(t("project.create.name")).fill(name);
  await dialog.getByLabel(t("project.create.key")).fill(key);
  await dialog
    .getByRole("button", { name: t("project.create.submit") })
    .click();
  await expect(dialog).toHaveCount(0);
}

/**
 * Opens the new-ticket dialog from the header's New ticket. The name is
 * matched exactly: a board column's "New ticket here" shares its start.
 */
export async function openNewTicket(page: Page) {
  await page
    .getByRole("button", { name: t("header.newTicket"), exact: true })
    .click();
}

/** Types `title` into the open new-ticket dialog and creates it with Enter. */
export async function newTicket(page: Page, title: string) {
  const dialog = page.getByRole("dialog", { name: t("ticket.new.title") });
  await dialog.getByLabel(t("ticket.title"), { exact: true }).fill(title);
  await dialog.getByLabel(t("ticket.title"), { exact: true }).press("Enter");
  await expect(dialog).toHaveCount(0);
}

/** Signs `account` in, finishes the first run and creates the workspace in onboarding. */
export async function onboard(page: Page, account: AccountName, name: string) {
  await finishFirstRun(page, account);
  await page.getByLabel(t("onboarding.workspace.name")).fill(name);
  await page
    .getByRole("button", { name: t("onboarding.workspace.create") })
    .click();
  await page.waitForURL(new RegExp(`/${name.toLowerCase()}$`));
  await expect(page.getByText(t("project.first.title"))).toBeVisible();
}

/** Creates the first project from the workspace's empty state. */
export async function firstProject(page: Page, name: string, key: string) {
  await page.getByRole("button", { name: t("project.first.action") }).click();
  await createProject(page, name, key);
  await page.waitForURL(new RegExp(`/${key}$`));
}

/** Creates another project from Settings → Projects. */
export async function anotherProject(
  page: Page,
  slug: string,
  name: string,
  key: string,
) {
  await page.goto(`/${slug}/settings/projects`);
  await page.getByRole("button", { name: t("project.create.open") }).click();
  await createProject(page, name, key);
  await expect(page.getByText(name)).toBeVisible();
}

export type TicketSpec = {
  title: string;
  /** The status's name, as the picker lists it. */
  status: string;
  high?: boolean;
};

/**
 * Creates each ticket from the header's New ticket on the project's page,
 * picking its status and priority in the dialog, and waits for its key.
 */
export async function createTickets(
  page: Page,
  slug: string,
  key: string,
  tickets: TicketSpec[],
) {
  await page.goto(`/${slug}/${key}`);
  for (const ticket of tickets) {
    await openNewTicket(page);
    const dialog = page.getByRole("dialog", { name: t("ticket.new.title") });
    await pick(page, dialog, t("ticket.property.status"), ticket.status);
    if (ticket.high)
      await pick(
        page,
        dialog,
        t("ticket.property.priority"),
        t("priority.high"),
      );
    await newTicket(page, ticket.title);
  }
}
