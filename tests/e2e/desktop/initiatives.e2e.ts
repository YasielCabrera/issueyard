// Initiatives on the desktop stack (09; roadmap "Chunk 4" walk-through): one
// initiative over a project, a status update, and a ticket of another
// project linked to it, which adds that project to the initiative.
import { t } from "../../../ui/strings/index.js";
import { expect, openWorkspace, test } from "./views-world.js";

// AC 09-13 (the link). The list's last tab is AC 09-20.
test(
  "creates an initiative, posts an update and links a ticket from another project",
  { tag: "@slow" },
  async ({ page, world }) => {
    await openWorkspace(page, world, "/initiatives");
    await expect(page.getByText(t("initiatives.empty.title"))).toBeVisible({
      timeout: 60_000,
    });

    // `I` opens New initiative; the initiative starts on Ticket Landia.
    await page.keyboard.press("i");
    await page
      .getByLabel(t("initiatives.create.name"))
      .fill("Reliability push");
    await page.getByRole("checkbox", { name: "Ticket Landia" }).click();
    await page
      .getByRole("button", { name: t("initiatives.create.submit") })
      .click();
    await page.waitForURL(/\/acme\/initiatives\/[^/?]+$/);
    const initiativeId = page.url().split("/").pop()!;
    await expect(
      page.getByLabel(t("initiatives.detail.titleLabel")),
    ).toHaveValue("Reliability push");

    // A status update.
    await page
      .getByLabel(t("initiatives.updates.composer"))
      .fill("Kicked off with the first tickets");
    await page
      .getByRole("button", { name: t("initiatives.updates.post") })
      .click();
    await expect(
      page.getByText("Kicked off with the first tickets"),
    ).toBeVisible();

    // A ticket of Operations joins it from the ticket's property; the
    // initiative then lists Operations too.
    await openWorkspace(page, world, "/OPS");
    await page.goto(
      `/acme/OPS?ticket=${world.tickets["Rotate the bot key"].key}`,
    );
    const panel = page.locator("[data-slot=ticket-panel]");
    await panel
      .getByRole("button", { name: t("initiatives.picker.label"), exact: true })
      .click();
    await page.getByRole("option", { name: "Reliability push" }).click();
    await expect(
      page.getByText(
        t("initiatives.picker.linked", {
          project: "Operations",
          initiative: "Reliability push",
        }),
      ),
    ).toBeVisible();

    // The Progress tab counts both projects after a reload.
    await page.goto(`/acme/initiatives/${initiativeId}?tab=progress`);
    await expect(page.locator("[data-project]")).toHaveCount(2, {
      timeout: 60_000,
    });
    await expect(
      page.getByRole("tab", { name: t("initiatives.detail.progress") }),
    ).toHaveAttribute("aria-selected", "true");
    await page.goto("/acme/initiatives?status=all");
    await expect(page.getByText("Reliability push")).toBeVisible();

    // The list opens on the tab last used when ?status= is absent (AC 09-20).
    await page
      .getByRole("tab", { name: new RegExp(t("initiatives.tab.planned")) })
      .click();
    await expect(page).toHaveURL(/status=planned/);
    await page.goto("/acme/initiatives");
    await expect(
      page.getByRole("tab", { name: new RegExp(t("initiatives.tab.planned")) }),
    ).toHaveAttribute("aria-selected", "true");
  },
);
