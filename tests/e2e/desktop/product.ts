// Steps through the product's own screens that more than one desktop test
// takes: onboarding, projects, the switcher, new issues, properties and
// relations.
// A test that only needs data to exist seeds it (./world.ts).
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
 * Opens the new-issue dialog from the header's New issue. The name is
 * matched exactly: a board column's "New issue here" shares its start.
 */
export async function openNewIssue(page: Page) {
  await page
    .getByRole("button", { name: t("header.newIssue"), exact: true })
    .click();
}

/** Types `title` into the open new-issue dialog and creates it with Enter. */
export async function newIssue(page: Page, title: string) {
  const dialog = page.getByRole("dialog", { name: t("issue.new.title") });
  await dialog.getByLabel(t("issue.title"), { exact: true }).fill(title);
  await dialog.getByLabel(t("issue.title"), { exact: true }).press("Enter");
  await expect(dialog).toHaveCount(0);
}

/** Creates an issue from the header and returns its key once numbered. */
export async function createIssue(page: Page, title: string) {
  await openNewIssue(page);
  await newIssue(page, title);
  const toast = page.locator("[data-created-toast]").last();
  const key = toast.locator("[data-issue-key^=IY-]").first();
  await expect(key).toHaveAttribute("data-issue-key", /^IY-\d+$/);
  return (await key.getAttribute("data-issue-key"))!;
}

/** Relates the issue open in `detail` to the issue `key`, from the add bar. */
export async function relateTo(page: Page, detail: Locator, key: string) {
  await detail.getByRole("button", { name: t("issue.add.relation") }).click();
  await page.getByRole("menuitem", { name: t("issue.relation.add") }).click();
  const dialog = page.getByRole("dialog", { name: t("issue.relation.add") });
  await dialog
    .getByRole("combobox", { name: t("issue.relation.kind") })
    .click();
  await page.getByRole("option", { name: t("issue.relation.relates") }).click();
  await dialog
    .getByRole("button", { name: t("issue.relation.chooseIssue") })
    .click();
  await page.getByRole("option", { name: new RegExp(`${key}\\b`) }).click();
}

/** Opens the workspace switcher and returns its popover. */
export async function openSwitcher(page: Page) {
  await page.getByRole("button", { name: t("switcher.open") }).click();
  const popover = page.getByRole("dialog");
  await expect(popover).toBeVisible();
  return popover;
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
