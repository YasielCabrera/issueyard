// The chunk 2 walk-through on the desktop host in CI mode (roadmap "Chunk 2"):
// one person signs in, creates a workspace and two projects, creates an
// issue and edits every field, adds a sub-issue, a relation, a comment
// with a reply and a reaction and an attachment, undoes an edit, archives,
// moves and deletes. The steps share one stack and run in order.
import type { Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { expect, finishFirstRun, test } from "./fixture.js";
import { screen } from "../screens.js";
import { createProject, newIssue, openNewIssue, pick } from "./product.js";

test.use({ desktopOptions: { renownOnline: true, name: "walkthrough" } });
test.describe.configure({ mode: "serial" });

const panel = (page: Page) => page.locator("[data-slot=issue-panel]");

// AC 12-11, AC 05-1, AC 05-3, AC 05-25
test(
  "one person creates a workspace, projects and an issue, and edits it end to end",
  { tag: "@slow" },
  async ({ page }) => {
    await finishFirstRun(page, "owner");

    // The first workspace.
    await screen(page, "onboarding-workspace");
    await page.getByLabel(t("onboarding.workspace.name")).fill("Acme");
    await page
      .getByRole("button", { name: t("onboarding.workspace.create") })
      .click();
    await page.waitForURL(/\/acme$/);
    await expect(page.getByText(t("project.first.title"))).toBeVisible();

    // Two projects: IY from the empty state, OPS from Settings → Projects.
    await page.getByRole("button", { name: t("project.first.action") }).click();
    await createProject(page, "Tracker", "IY");
    await page.waitForURL(/\/acme\/IY$/);
    await page.goto("/acme/settings/projects");
    await page.getByRole("button", { name: t("project.create.open") }).click();
    await createProject(page, "Operations", "OPS");
    await expect(page.getByText("Operations")).toBeVisible();

    // A label to pick later, from Project → Labels.
    await page.goto("/acme/IY/settings/labels");
    await page
      .getByRole("button", { name: t("settings.project.labels.newLabel") })
      .click();
    const label = page.locator("[data-testid^=label-row-]").first();
    await label.getByLabel(t("settings.project.labels.name")).fill("bug");
    await label.getByLabel(t("settings.project.labels.name")).press("Enter");
    await expect(page.getByText(t("settings.saved"))).toBeVisible();

    // An issue from the header's New issue, with only a title and Enter.
    await page.goto("/acme/IY");
    await openNewIssue(page);
    await screen(page, "new-issue-dialog");
    await newIssue(page, "Fix login redirect");
    const toast = page.locator("[data-created-toast]");
    await expect(toast.locator("[data-issue-key=IY-1]")).toBeVisible();
    await toast.getByRole("button", { name: t("issue.new.open") }).click();
    await expect(page).toHaveURL(/[?&]issue=IY-1/);
    const detail = panel(page);
    await expect(detail).toBeVisible();
    // The panel slides in, so its width is read once it has settled.
    await expect
      .poll(() =>
        detail.evaluate((el) => Math.round(el.getBoundingClientRect().width)),
      )
      .toBe(720);
    await expect(
      detail.getByRole("button", {
        name: t("issue.property.status"),
        exact: true,
      }),
    ).toContainText("Todo");
    await expect(
      detail.getByRole("button", {
        name: t("issue.property.priority"),
        exact: true,
      }),
    ).toContainText(t("priority.none"));

    // Every field.
    const title = detail.getByLabel(t("issue.title"), { exact: true });
    await title.fill("Fix the login redirect");
    await title.press("Enter");
    await detail
      .getByRole("textbox", { name: t("issue.description.label") })
      .fill("Steps: open /login, sign in, land on /.");
    await detail
      .getByRole("textbox", { name: t("issue.description.label") })
      .blur();
    await pick(page, detail, t("issue.property.status"), "In Progress");
    await pick(page, detail, t("issue.property.priority"), t("priority.high"));
    await pick(
      page,
      detail,
      t("issue.property.assignees"),
      t("issue.assignee.me"),
      true,
    );
    await pick(page, detail, t("issue.property.labels"), "bug", true);
    await detail.getByRole("button", { name: t("issue.property.add") }).click();
    await page
      .getByRole("menuitem", { name: t("issue.property.dueDate") })
      .click();
    await detail
      .getByRole("button", { name: t("issue.property.dueDate"), exact: true })
      .click();
    await page
      .getByRole("button", { name: t("issue.date.inTwoWeeks") })
      .click();
    // The creator is an effective watcher (11 "Watchers and auto-watch").
    await detail
      .getByRole("button", { name: t("issue.watch.stop"), exact: true })
      .click();
    await expect(
      detail.getByRole("button", {
        name: t("issue.watch.start"),
        exact: true,
      }),
    ).toBeVisible();
    const activity = detail.getByRole("region", {
      name: t("issue.activity.title"),
    });
    await expect(activity).toContainText(
      t("issue.activity.moved", { from: "Todo", to: "In Progress" }),
    );
    await expect(activity).toContainText(
      t("issue.activity.labelAdded", { label: "bug" }),
    );

    // Undo the last edit: priority back to High after Urgent.
    await pick(
      page,
      detail,
      t("issue.property.priority"),
      t("priority.urgent"),
    );
    await expect(
      detail.getByRole("button", {
        name: t("issue.property.priority"),
        exact: true,
      }),
    ).toContainText(t("priority.urgent"));
    // The gesture is recorded once its write lands, which its toast confirms;
    // ⌘Z before that undoes the edit before it.
    await expect(
      page.getByText(
        t("issue.toast.priority", { priority: t("priority.urgent") }),
      ),
    ).toBeVisible();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(
      detail.getByRole("button", {
        name: t("issue.property.priority"),
        exact: true,
      }),
    ).toContainText(t("priority.high"));

    // A sub-issue from the add bar.
    await detail.getByRole("button", { name: t("issue.add.subIssue") }).click();
    await page
      .getByRole("menuitem", { name: t("issue.subIssues.create") })
      .click();
    await expect(
      page
        .getByRole("dialog")
        .getByText(t("issue.new.subIssueOf", { key: "IY-1" })),
    ).toBeVisible();
    await newIssue(page, "Write the redirect test");
    const subIssues = detail.getByRole("region", {
      name: t("issue.section.subIssues"),
    });
    await expect(subIssues.locator("[data-issue-row=IY-2]")).toBeVisible();

    // A relation: related to IY-2.
    await detail.getByRole("button", { name: t("issue.add.relation") }).click();
    await page.getByRole("menuitem", { name: t("issue.relation.add") }).click();
    const relationDialog = page.getByRole("dialog", {
      name: t("issue.relation.add"),
    });
    await relationDialog
      .getByRole("combobox", { name: t("issue.relation.kind") })
      .click();
    await page
      .getByRole("option", { name: t("issue.relation.relates") })
      .click();
    await relationDialog
      .getByRole("button", { name: t("issue.relation.chooseIssue") })
      .click();
    await page.getByRole("option", { name: /IY-2/ }).click();
    await expect(
      detail.getByRole("region", { name: t("issue.section.relations") }),
    ).toContainText("IY-2");

    // A link.
    await detail
      .getByRole("button", { name: t("issue.add.link"), exact: true })
      .click();
    const linkDialog = page.getByRole("dialog", { name: t("issue.link.add") });
    await linkDialog
      .getByRole("textbox", { name: t("issue.link.input"), exact: true })
      .fill("https://github.com/acme/api/pull/30");
    await linkDialog
      .getByRole("button", { name: t("issue.link.submit") })
      .click();
    await expect(
      detail.getByRole("region", { name: t("issue.section.links") }),
    ).toContainText("acme/api#30");

    // A comment with a reply and a reaction.
    const composer = detail
      .getByLabel(t("issue.comment.label"), { exact: true })
      .last();
    await composer.fill("Reproduced on staging.");
    await composer.press("ControlOrMeta+Enter");
    const comment = activity
      .locator("[data-comment]")
      .filter({ hasText: "Reproduced on staging." });
    await expect(comment).toBeVisible();
    await comment
      .getByRole("button", { name: t("issue.comment.reply") })
      .click();
    await detail
      .getByRole("textbox", { name: t("issue.comment.label"), exact: true })
      .first()
      .fill("Fixed in the next build.");
    await detail
      .getByRole("button", { name: t("issue.comment.reply") })
      .last()
      .click();
    await expect(activity).toContainText("Fixed in the next build.");
    await comment
      .getByRole("button", { name: t("issue.reaction.add") })
      .click();
    await page
      .getByRole("button", {
        name: t("issue.reaction.react", { emoji: "👍" }),
      })
      .click();
    await expect(
      comment.getByRole("button", {
        name: t("issue.reaction.chip", { emoji: "👍", count: 1 }),
      }),
    ).toBeVisible();

    // An attachment, uploaded to the owner after its ADD_ATTACHMENT.
    await detail.getByLabel(t("issue.add.attach")).setInputFiles({
      name: "notes.txt",
      mimeType: "text/plain",
      buffer: Buffer.from("redirect notes"),
    });
    const attachments = detail.getByRole("region", {
      name: t("issue.section.attachments"),
    });
    await expect(
      attachments.locator("[data-attachment='notes.txt']"),
    ).toBeVisible();
    await expect(attachments).not.toContainText(t("issue.attachment.failed"));
    await screen(page, "issue-panel-edited");

    // Archive and restore.
    await detail.getByRole("button", { name: t("issue.menu") }).click();
    await page.getByRole("menuitem", { name: t("issue.archive") }).click();
    await expect(detail.getByText(/Archived on/)).toBeVisible();
    await detail.getByRole("button", { name: t("issue.restore") }).click();
    await expect(detail.getByText(/Archived on/)).toHaveCount(0);

    // Move to OPS with its sub-issue; the old key still opens it.
    await detail.getByRole("button", { name: t("issue.menu") }).click();
    await page.getByRole("menuitem", { name: t("issue.move.open") }).click();
    const moveDialog = page.getByRole("dialog").filter({
      has: page.getByRole("combobox", { name: t("issue.move.target") }),
    });
    await expect(moveDialog).toContainText(
      t("issue.move.subtree", { count: 1 }),
    );
    await moveDialog
      .getByRole("combobox", { name: t("issue.move.target") })
      .click();
    await page.getByRole("option", { name: /OPS/ }).click();
    await expect(moveDialog.getByTestId("move-status")).toContainText(
      "In Progress",
    );
    await moveDialog
      .getByRole("button", { name: t("issue.move.submit") })
      .click();
    // The owner numbers the moved issue in OPS; the old key redirects to the
    // key the issue has when it opens, so it opens once the number is back.
    await expect(
      detail.locator("[data-issue-key^=OPS-]").first(),
    ).toHaveAttribute("data-issue-key", /^OPS-\d+$/);
    // The dialog moves the sub-issue after its parent, from this page, so
    // the test leaves only once the sub-issue has its OPS key too.
    await expect(subIssues.locator("[data-issue-row^=OPS-]")).toBeVisible();
    await page.goto("/acme/issue/IY-1");
    await expect(page).toHaveURL(/\/acme\/issue\/OPS-\d+$/);
    await screen(page, "issue-page-moved");

    // Delete the sub-issue, which nobody linked to GitHub.
    await page.goto(
      `/acme/OPS?issue=${encodeURIComponent((await subIssueKey(page)) ?? "")}`,
    );
    await detail.getByRole("button", { name: t("issue.menu") }).click();
    await page.getByRole("menuitem", { name: t("issue.delete.open") }).click();
    await page.getByRole("button", { name: t("issue.delete.submit") }).click();
    await expect(detail).toHaveCount(0);
  },
);

/** The key of the moved sub-issue, read from the parent's page. */
async function subIssueKey(page: Page) {
  const row = page.locator("[data-issue-row^=OPS-]").first();
  await expect(row).toBeVisible();
  return row.getAttribute("data-issue-row");
}
