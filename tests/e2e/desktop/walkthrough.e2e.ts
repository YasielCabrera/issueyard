// The chunk 2 walk-through on the desktop host in CI mode (roadmap "Chunk 2"):
// one person signs in, creates a workspace and two projects, creates a
// ticket and edits every field, adds a sub-ticket, a relation, a comment
// with a reply and a reaction and an attachment, undoes an edit, archives,
// moves and deletes. The steps share one stack and run in order.
import type { Locator, Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { expect, finishFirstRun, test } from "./fixture.js";

test.use({ desktopOptions: { renownOnline: true, name: "walkthrough" } });
test.describe.configure({ mode: "serial" });

const panel = (page: Page) => page.locator("[data-slot=ticket-panel]");

async function pick(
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

async function createProject(page: Page, name: string, key: string) {
  const dialog = page.getByRole("dialog", { name: t("project.create.title") });
  await dialog.getByLabel(t("project.create.name")).fill(name);
  await dialog.getByLabel(t("project.create.key")).fill(key);
  await dialog
    .getByRole("button", { name: t("project.create.submit") })
    .click();
  await expect(dialog).toHaveCount(0);
}

async function newTicket(page: Page, title: string) {
  const dialog = page.getByRole("dialog", { name: t("ticket.new.title") });
  await dialog.getByLabel(t("ticket.title"), { exact: true }).fill(title);
  await dialog.getByLabel(t("ticket.title"), { exact: true }).press("Enter");
  await expect(dialog).toHaveCount(0);
}

// AC 12-11, AC 05-1, AC 05-3, AC 05-25
test("one person creates a workspace, projects and a ticket, and edits it end to end", async ({
  page,
}, testInfo) => {
  await finishFirstRun(page, "owner");

  // The first workspace.
  await page.getByLabel(t("onboarding.workspace.name")).fill("Acme");
  await page
    .getByRole("button", { name: t("onboarding.workspace.create") })
    .click();
  await page.waitForURL(/\/acme$/);
  await expect(page.getByText(t("project.first.title"))).toBeVisible();

  // Two projects: TL from the empty state, OPS from Settings → Projects.
  await page.getByRole("button", { name: t("project.first.action") }).click();
  await createProject(page, "Tracker", "TL");
  await page.waitForURL(/\/acme\/TL$/);
  await page.goto("/acme/settings/projects");
  await page.getByRole("button", { name: t("project.create.open") }).click();
  await createProject(page, "Operations", "OPS");
  await expect(page.getByText("Operations")).toBeVisible();

  // A label to pick later, from Project → Labels.
  await page.goto("/acme/TL/settings/labels");
  await page
    .getByRole("button", { name: t("settings.project.labels.newLabel") })
    .click();
  const label = page.locator("[data-testid^=label-row-]").first();
  await label.getByLabel(t("settings.project.labels.name")).fill("bug");
  await label.getByLabel(t("settings.project.labels.name")).press("Enter");
  await expect(page.getByText(t("settings.saved"))).toBeVisible();

  // A ticket from the header's New ticket, with only a title and Enter.
  await page.goto("/acme/TL");
  await page.getByRole("button", { name: t("header.newTicket") }).click();
  await newTicket(page, "Fix login redirect");
  const toast = page.locator("[data-created-toast]");
  await expect(toast.locator("[data-ticket-key=TL-1]")).toBeVisible();
  await toast.getByRole("button", { name: t("ticket.new.open") }).click();
  await expect(page).toHaveURL(/[?&]ticket=TL-1/);
  const detail = panel(page);
  await expect(detail).toBeVisible();
  // The panel slides in, so its width is read once it has settled.
  await expect
    .poll(() => detail.evaluate((el) => el.getBoundingClientRect().width))
    .toBe(720);
  await expect(
    detail.getByRole("button", {
      name: t("ticket.property.status"),
      exact: true,
    }),
  ).toContainText("Todo");
  await expect(
    detail.getByRole("button", {
      name: t("ticket.property.priority"),
      exact: true,
    }),
  ).toContainText(t("priority.none"));

  // Every field.
  const title = detail.getByLabel(t("ticket.title"), { exact: true });
  await title.fill("Fix the login redirect");
  await title.press("Enter");
  await detail
    .getByRole("textbox", { name: t("ticket.description.label") })
    .fill("Steps: open /login, sign in, land on /.");
  await detail
    .getByRole("textbox", { name: t("ticket.description.label") })
    .blur();
  await pick(page, detail, t("ticket.property.status"), "In Progress");
  await pick(page, detail, t("ticket.property.priority"), t("priority.high"));
  await pick(
    page,
    detail,
    t("ticket.property.assignees"),
    t("ticket.assignee.me"),
    true,
  );
  await pick(page, detail, t("ticket.property.labels"), "bug", true);
  await detail.getByRole("button", { name: t("ticket.property.add") }).click();
  await page
    .getByRole("menuitem", { name: t("ticket.property.dueDate") })
    .click();
  await detail
    .getByRole("button", { name: t("ticket.property.dueDate"), exact: true })
    .click();
  await page.getByRole("button", { name: t("ticket.date.inTwoWeeks") }).click();
  await detail.getByRole("button", { name: t("ticket.watch.start") }).click();
  const activity = detail.getByRole("region", {
    name: t("ticket.activity.title"),
  });
  await expect(activity).toContainText(
    t("ticket.activity.moved", { from: "Todo", to: "In Progress" }),
  );
  await expect(activity).toContainText(
    t("ticket.activity.labelAdded", { label: "bug" }),
  );

  // Undo the last edit: priority back to High after Urgent.
  await pick(page, detail, t("ticket.property.priority"), t("priority.urgent"));
  await expect(
    detail.getByRole("button", {
      name: t("ticket.property.priority"),
      exact: true,
    }),
  ).toContainText(t("priority.urgent"));
  // The gesture is recorded once its write lands, which its toast confirms;
  // ⌘Z before that undoes the edit before it.
  await expect(
    page.getByText(
      t("ticket.toast.priority", { priority: t("priority.urgent") }),
    ),
  ).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(
    detail.getByRole("button", {
      name: t("ticket.property.priority"),
      exact: true,
    }),
  ).toContainText(t("priority.high"));

  // A sub-ticket from the add bar.
  await detail.getByRole("button", { name: t("ticket.add.subTicket") }).click();
  await page
    .getByRole("menuitem", { name: t("ticket.subTickets.create") })
    .click();
  await expect(
    page
      .getByRole("dialog")
      .getByText(t("ticket.new.subTicketOf", { key: "TL-1" })),
  ).toBeVisible();
  await newTicket(page, "Write the redirect test");
  const subTickets = detail.getByRole("region", {
    name: t("ticket.section.subTickets"),
  });
  await expect(subTickets.locator("[data-ticket-row=TL-2]")).toBeVisible();

  // A relation: related to TL-2.
  await detail.getByRole("button", { name: t("ticket.add.relation") }).click();
  await page.getByRole("menuitem", { name: t("ticket.relation.add") }).click();
  const relationDialog = page.getByRole("dialog", {
    name: t("ticket.relation.add"),
  });
  await relationDialog
    .getByRole("combobox", { name: t("ticket.relation.kind") })
    .click();
  await page
    .getByRole("option", { name: t("ticket.relation.relates") })
    .click();
  await relationDialog
    .getByRole("button", { name: t("ticket.relation.chooseTicket") })
    .click();
  await page.getByRole("option", { name: /TL-2/ }).click();
  await expect(
    detail.getByRole("region", { name: t("ticket.section.relations") }),
  ).toContainText("TL-2");

  // A link.
  await detail
    .getByRole("button", { name: t("ticket.add.link"), exact: true })
    .click();
  const linkDialog = page.getByRole("dialog", { name: t("ticket.link.add") });
  await linkDialog
    .getByRole("textbox", { name: t("ticket.link.input"), exact: true })
    .fill("https://github.com/acme/api/pull/30");
  await linkDialog
    .getByRole("button", { name: t("ticket.link.submit") })
    .click();
  await expect(
    detail.getByRole("region", { name: t("ticket.section.links") }),
  ).toContainText("acme/api#30");

  // A comment with a reply and a reaction.
  const composer = detail
    .getByLabel(t("ticket.comment.label"), { exact: true })
    .last();
  await composer.fill("Reproduced on staging.");
  await composer.press("ControlOrMeta+Enter");
  const comment = activity
    .locator("[data-comment]")
    .filter({ hasText: "Reproduced on staging." });
  await expect(comment).toBeVisible();
  await comment
    .getByRole("button", { name: t("ticket.comment.reply") })
    .click();
  await detail
    .getByRole("textbox", { name: t("ticket.comment.label"), exact: true })
    .first()
    .fill("Fixed in the next build.");
  await detail
    .getByRole("button", { name: t("ticket.comment.reply") })
    .last()
    .click();
  await expect(activity).toContainText("Fixed in the next build.");
  await comment.getByRole("button", { name: t("ticket.reaction.add") }).click();
  await page
    .getByRole("button", { name: t("ticket.reaction.react", { emoji: "👍" }) })
    .click();
  await expect(
    comment.getByRole("button", {
      name: t("ticket.reaction.chip", { emoji: "👍", count: 1 }),
    }),
  ).toBeVisible();

  // An attachment, uploaded to the owner after its ADD_ATTACHMENT.
  await detail.getByLabel(t("ticket.add.attach")).setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("redirect notes"),
  });
  const attachments = detail.getByRole("region", {
    name: t("ticket.section.attachments"),
  });
  await expect(
    attachments.locator("[data-attachment='notes.txt']"),
  ).toBeVisible();
  await expect(attachments).not.toContainText(t("ticket.attachment.failed"));
  await page.screenshot({ path: testInfo.outputPath("walkthrough-panel.png") });

  // Archive and restore.
  await detail.getByRole("button", { name: t("ticket.menu") }).click();
  await page.getByRole("menuitem", { name: t("ticket.archive") }).click();
  await expect(detail.getByText(/Archived on/)).toBeVisible();
  await detail.getByRole("button", { name: t("ticket.restore") }).click();
  await expect(detail.getByText(/Archived on/)).toHaveCount(0);

  // Move to OPS with its sub-ticket; the old key still opens it.
  await detail.getByRole("button", { name: t("ticket.menu") }).click();
  await page.getByRole("menuitem", { name: t("ticket.move.open") }).click();
  const moveDialog = page.getByRole("dialog").filter({
    has: page.getByRole("combobox", { name: t("ticket.move.target") }),
  });
  await expect(moveDialog).toContainText(
    t("ticket.move.subtree", { count: 1 }),
  );
  await moveDialog
    .getByRole("combobox", { name: t("ticket.move.target") })
    .click();
  await page.getByRole("option", { name: /OPS/ }).click();
  await expect(moveDialog.getByTestId("move-status")).toContainText(
    "In Progress",
  );
  await moveDialog
    .getByRole("button", { name: t("ticket.move.submit") })
    .click();
  // The owner numbers the moved ticket in OPS; the old key redirects to the
  // key the ticket has when it opens, so it opens once the number is back.
  await expect(
    detail.locator("[data-ticket-key^=OPS-]").first(),
  ).toHaveAttribute("data-ticket-key", /^OPS-\d+$/);
  await page.goto("/acme/ticket/TL-1");
  await expect(page).toHaveURL(/\/acme\/ticket\/OPS-\d+$/);
  await page.screenshot({ path: testInfo.outputPath("walkthrough-page.png") });

  // Delete the sub-ticket, which nobody linked to GitHub.
  await page.goto(
    `/acme/OPS?ticket=${encodeURIComponent((await subTicketKey(page)) ?? "")}`,
  );
  await detail.getByRole("button", { name: t("ticket.menu") }).click();
  await page.getByRole("menuitem", { name: t("ticket.delete.open") }).click();
  await page.getByRole("button", { name: t("ticket.delete.submit") }).click();
  await expect(detail).toHaveCount(0);
});

/** The key of the moved sub-ticket, read from the parent's page. */
async function subTicketKey(page: Page) {
  const row = page.locator("[data-ticket-row^=OPS-]").first();
  await expect(row).toBeVisible();
  return row.getAttribute("data-ticket-row");
}
