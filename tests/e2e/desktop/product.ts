// Steps through the product's own screens that more than one desktop test
// takes: picking a property, the Create project dialog and the new-ticket
// dialog. A test that only needs data to exist seeds it (./world.ts).
import type { Locator, Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { expect } from "./fixture.js";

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
