// The order of the sidebar's projects (12 §4.1) on the desktop stack: a
// project row dragged with the mouse to another place stays there, opens
// nothing, and keeps its place after a reload, because the order is saved in
// the account document (`projectOrder`).
import type { Locator, Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { type Desktop, expect, test } from "./fixture.js";
import { graphql, seedWorld } from "./world.js";

test.use({ desktopOptions: { renownOnline: true, name: "sidebar-projects" } });

const rows = (page: Page) =>
  page
    .getByRole("list", { name: t("sidebar.projects") })
    .locator(":scope > li > a");
const row = (page: Page, name: string) => rows(page).filter({ hasText: name });

/** The owner's `projectOrder` in a workspace, as the Switchboard holds it. */
async function savedOrder(desktop: Desktop, workspaceId: string) {
  const owner = await desktop.renown.identity("owner");
  const call = graphql(desktop.stack.switchboardUrl, () => owner.bearerToken());
  const { account } = await call<{ account: { documentId: string } }>(
    "issueyard",
    `{ account { documentId } }`,
  );
  const { document } = await call<{
    document: { document: { state: { global: { preferences: string } } } };
  }>(
    "r",
    `query ($id: String!) { document(identifier: $id) { document { state } } }`,
    { id: account.documentId },
  );
  const preferences = JSON.parse(
    document.document.state.global.preferences,
  ) as {
    projectOrder?: Record<string, string[]>;
  };
  return preferences.projectOrder?.[workspaceId];
}

/** Drags `from` with the mouse onto the upper half of `to`. */
async function drag(page: Page, from: Locator, to: Locator) {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2 - 10, {
    steps: 4,
  });
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 3, { steps: 12 });
  await page.mouse.up();
}

// AC 12-23
test("a project dragged to another place in the sidebar stays there after a reload", async ({
  page,
  desktop,
}) => {
  const world = await seedWorld(page, desktop, {
    name: "Acme",
    slug: "acme",
    projects: [
      { key: "API", name: "Gateway" },
      { key: "IY", name: "Issueyard" },
      { key: "WEB", name: "Website" },
    ],
  });
  await expect(rows(page)).toHaveText([/Gateway/, /Issueyard/, /Website/]);
  const url = page.url();

  // A drag that ends on its own row changes nothing and opens nothing.
  const website = row(page, "Website");
  const box = (await website.boundingBox())!;
  await page.mouse.move(box.x + 20, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 40, box.y + box.height / 2, { steps: 4 });
  await page.mouse.up();
  await expect(rows(page)).toHaveText([/Gateway/, /Issueyard/, /Website/]);
  expect(page.url()).toBe(url);

  await drag(page, website, row(page, "Gateway"));
  await expect(rows(page)).toHaveText([/Website/, /Gateway/, /Issueyard/]);
  expect(page.url()).toBe(url);

  // A reload right after the drop would stop Connect's reactor before the
  // write is stored, so the test waits until it reaches the Switchboard,
  // which other devices sync from.
  await expect
    .poll(() => savedOrder(desktop, world.workspaceId), { timeout: 30_000 })
    .toEqual(["WEB", "API", "IY"].map((key) => world.projects[key].id));
  await page.reload();
  await expect(rows(page)).toHaveText([/Website/, /Gateway/, /Issueyard/]);

  // A plain click still opens the project.
  await row(page, "Issueyard").click();
  await page.waitForURL(/\/acme\/IY$/);
});
