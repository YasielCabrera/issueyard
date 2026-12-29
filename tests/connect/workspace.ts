import type { Locator, Page } from "@playwright/test";
import { expect } from "vitest";
import { t } from "../../ui/strings/index.js";

/** Exercise the same controls in a generic Connect, the standalone site and
 * desktop. Only the outer Connect has another navigation landmark. */
export function workspaceNav(page: Page) {
  return page.getByRole("navigation", {
    name: t("sidebar.label"),
    exact: true,
  });
}

// Compare computed styles in the application subtree. The host rail and
// browser chrome legitimately change the available width of the workspace.
function appearance(element: Locator) {
  return element.evaluate(
    (node) => {
      const style = getComputedStyle(node);
      return {
        // A position that falls between pixels adds a rounding error.
        width: Math.round(node.getBoundingClientRect().width * 100) / 100,
        color: style.color,
        background: style.backgroundColor,
        padding: style.padding,
        border: style.borderTopWidth,
        radius: style.borderRadius,
        shadow: style.boxShadow,
        font: style.fontFamily,
        features: style.fontFeatureSettings,
        fontSize: style.fontSize,
        lineHeight: style.lineHeight,
      };
    },
    undefined,
    { timeout: 10000 },
  );
}

export async function issuePanelAppearance(page: Page) {
  const panel = await appearance(page.locator('[data-slot="issue-panel"]'));
  expect(panel.width).toBe(720);
  return panel;
}

export async function checkWorkspace(page: Page, installed = false) {
  const app = page.locator(installed ? ".iy-workspace" : "body");
  const { pathname } = new URL(page.url());
  const nav = workspaceNav(page);
  await nav.waitFor({ timeout: 20000 });
  const sidebar = app.locator("[data-slot=sidebar-container]");
  expect((await sidebar.boundingBox())?.width).toBe(256);
  expect(
    (await app.locator("[data-slot=shell-content] > header").boundingBox())
      ?.height,
  ).toBe(48);
  for (const name of [
    "Inbox",
    "My issues",
    "Dashboards",
    "Initiatives",
    "All issues",
  ]) {
    const link = nav.getByRole("link", { name, exact: true });
    await link.click();
    await expect
      .poll(() => app.locator('[data-slot="shell-content"]').innerText(), {
        timeout: 6000,
      })
      .toContain(
        name === "Dashboards"
          ? "Overview"
          : name === "Initiatives"
            ? "No initiatives yet"
            : name,
      );
    await expect
      .poll(() => app.locator("main").innerText(), { timeout: 8000 })
      .not.toBe("");
    if (installed) expect(new URL(page.url()).pathname).toBe(pathname);
  }
  const card = app.getByTestId("issue-card").locator("article").first();
  await card.waitFor({ timeout: 16000 });
  const board = {
    sidebar: await appearance(app.locator("[data-slot=sidebar-inner]")),
    column: await appearance(app.getByTestId("board-column").first()),
    card: await appearance(card),
  };
  expect(board.column.width).toBe(348);
  expect(board.card).toMatchObject({
    padding: "12px",
    radius: "8px",
    border: "0px",
  });
  return board;
}

export async function allIssues(page: Page) {
  await workspaceNav(page)
    .getByRole("link", { name: t("sidebar.nav.allIssues"), exact: true })
    .click({ timeout: 25000 });
}

export async function firstProject(page: Page, name = "Application") {
  await page
    .getByRole("button", { name: t("project.first.action"), exact: true })
    .click({ timeout: 22000 });
  const project = page.getByRole("dialog", { name: t("project.create.title") });
  await project.getByLabel(t("project.create.name")).fill(name);
  await project.getByLabel(t("project.create.key")).fill("APP");
  await project
    .getByRole("button", { name: t("project.create.submit"), exact: true })
    .click();
  await project.waitFor({ state: "hidden", timeout: 16000 });
  await workspaceNav(page)
    .getByText(name, { exact: true })
    .first()
    .waitFor({ timeout: 22000 });
}

export async function startIssue(page: Page, title: string) {
  await page
    .getByRole("button", { name: t("header.newIssue"), exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: t("issue.new.title") });
  const field = dialog.getByLabel(t("issue.title"), { exact: true });
  await field.fill(title);
  return field;
}

export async function createIssue(page: Page, title: string, open = true) {
  const field = await startIssue(page, title);
  await field.press("Enter");
  await field.waitFor({ state: "hidden", timeout: 18000 });
  if (open) {
    // The newest toast comes first and covers the older ones.
    const toast = page.locator("[data-created-toast]").first();
    await toast
      .getByRole("button", { name: t("issue.new.open"), exact: true })
      .click({ timeout: 15000 });
    await expect
      .poll(() => issueTitle(page).inputValue({ timeout: 1200 }), {
        timeout: 16000,
      })
      .toBe(title);
  }
}
export const issueTitle = (page: Page) =>
  page.getByLabel(t("issue.title"), { exact: true }).first();
export const card = (page: Page, title: string) =>
  page
    .locator('[data-slot="shell-content"] main')
    .getByText(title, { exact: true })
    .first();

export async function openIssue(page: Page, title: string) {
  await card(page, title).click({ timeout: 22000 });
  await expect
    .poll(() => issueTitle(page).inputValue({ timeout: 1200 }), {
      timeout: 16000,
    })
    .toBe(title);
}

export async function closePanel(page: Page) {
  const panel = page.locator('[data-slot="issue-panel"]');
  if (!(await panel.isVisible())) return;
  await panel
    .getByRole("button", { name: t("issue.close"), exact: true })
    .first()
    .click();
  await panel.waitFor({ state: "hidden", timeout: 5000 });
}

export async function renameIssue(page: Page, title: string) {
  const field = issueTitle(page);
  await field.fill(title);
  await field.press("Enter");
}

/** The edits that this browser keeps until its server confirms them. */
export const pendingChanges = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage)
      .filter((key) => key.startsWith("issueyard:pending:v1:"))
      .map(
        (key) =>
          JSON.parse(localStorage.getItem(key)!) as {
            documentId: string;
            actionId: string;
            refused?: boolean;
            input: { title: string };
          },
      ),
  );
