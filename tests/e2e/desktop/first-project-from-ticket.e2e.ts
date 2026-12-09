// The first project, created from the new-ticket dialog (05 "No project
// yet", 12 §5.2) on a workspace that has none.
import { t } from "../../../ui/strings/index.js";
import { expect, test } from "./fixture.js";
import { createProject, onboard, openNewTicket } from "./product.js";

test.use({
  desktopOptions: { renownOnline: true, name: "first-project-ticket" },
});

test(
  "creates the first project from New ticket, then a numbered ticket",
  { tag: "@slow" },
  async ({ page }) => {
    // AC 05-35
    await onboard(page, "owner", "Acme");
    await openNewTicket(page);
    const empty = page.getByRole("dialog", { name: t("project.first.title") });
    await expect(empty.getByText(t("ticket.new.needsProject"))).toBeVisible();
    await empty
      .getByRole("button", { name: t("project.first.action") })
      .click();
    await createProject(page, "Tracker", "IY");

    const dialog = page.getByRole("dialog", { name: t("ticket.new.title") });
    await expect(
      dialog.getByLabel(t("ticket.title"), { exact: true }),
    ).toBeVisible();
    await expect(
      dialog.getByRole("button", { name: t("ticket.new.project") }),
    ).toContainText("IY");
    await dialog
      .getByLabel(t("ticket.title"), { exact: true })
      .fill("Ship the board");
    await dialog.getByLabel(t("ticket.title"), { exact: true }).press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(
      page.locator("[data-created-toast]").last().locator("[data-ticket-key]"),
    ).toHaveAttribute("data-ticket-key", /^IY-\d+$/);
  },
);
