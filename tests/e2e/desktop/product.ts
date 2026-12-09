// Steps through the product's own screens that more than one desktop test
// takes: onboarding, projects, picking a property and the new-issue dialog.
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

export type IssueSpec = {
  title: string;
  /** The status's name, as the picker lists it. */
  status: string;
  high?: boolean;
};

/**
 * Creates each issue from the header's New issue on the project's page,
 * picking its status and priority in the dialog, and waits for its key.
 */
export async function createIssues(
  page: Page,
  slug: string,
  key: string,
  issues: IssueSpec[],
) {
  await page.goto(`/${slug}/${key}`);
  for (const issue of issues) {
    await page
      .getByRole("button", { name: t("header.newIssue"), exact: true })
      .click();
    const dialog = page.getByRole("dialog", { name: t("issue.new.title") });
    await pick(page, dialog, t("issue.property.status"), issue.status);
    if (issue.high)
      await pick(
        page,
        dialog,
        t("issue.property.priority"),
        t("priority.high"),
      );
    await newIssue(page, issue.title);
  }
}
