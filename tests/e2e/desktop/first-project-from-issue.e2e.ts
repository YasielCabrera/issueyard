// The first project, created from the new-issue dialog (05 "No project
// yet", 12 §5.2) on a workspace that has none.
import { t } from "../../../ui/strings/index.js";
import { expect, test } from "./fixture.js";
import { createProject, onboard, openNewIssue } from "./product.js";

test.use({
  desktopOptions: { renownOnline: true, name: "first-project-issue" },
});

test(
  "creates the first project from New issue, then a numbered issue",
  { tag: "@slow" },
  async ({ page }) => {
    // AC 05-35
    await onboard(page, "owner", "Acme");
    await openNewIssue(page);
    const empty = page.getByRole("dialog", { name: t("project.first.title") });
    await expect(empty.getByText(t("issue.new.needsProject"))).toBeVisible();
    await empty
      .getByRole("button", { name: t("project.first.action") })
      .click();
    await createProject(page, "Tracker", "IY");

    const dialog = page.getByRole("dialog", { name: t("issue.new.title") });
    await expect(
      dialog.getByLabel(t("issue.title"), { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: t("issue.new.project") }),
    ).toContainText("IY");
    await dialog
      .getByLabel(t("issue.title"), { exact: true })
      .fill("Ship the board");
    await dialog.getByLabel(t("issue.title"), { exact: true }).press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(
      page.locator("[data-created-toast]").last().locator("[data-issue-key]"),
    ).toHaveAttribute("data-issue-key", /^IY-\d+$/);
  },
);
