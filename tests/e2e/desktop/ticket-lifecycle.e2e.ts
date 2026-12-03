// A pasted image's attachment and a ticket's deletion, in the desktop Connect
// over a workspace that onboarding made on the desktop Switchboard. The
// attachment's bytes go to the Switchboard and the deletion runs through its
// API and automation, so both need the documents to sync both ways.
import type { Page, Request, Route } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { expect, finishFirstRun, test } from "./fixture.js";

test.use({ desktopOptions: { renownOnline: true, name: "ticket-lifecycle" } });
test.describe.configure({ mode: "serial" });

let page: Page;
const panel = () => page.locator("[data-slot=ticket-panel]");

// A 2×2 opaque PNG, small enough to inline and real enough to decode.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==",
  "base64",
);

/** Creates a ticket from the header and returns its key once numbered. */
async function newTicket(title: string) {
  // From the project page, where no ticket panel covers the header.
  await page.goto("/acme/TL");
  await page.getByRole("button", { name: t("header.newTicket") }).click();
  await submitNewTicket(title);
  const toast = page.locator("[data-created-toast]").last();
  const key = toast.locator("[data-ticket-key^=TL-]").first();
  await expect(key).toHaveAttribute("data-ticket-key", /^TL-\d+$/);
  return (await key.getAttribute("data-ticket-key"))!;
}

async function submitNewTicket(title: string) {
  const dialog = page.getByRole("dialog", { name: t("ticket.new.title") });
  await dialog.getByLabel(t("ticket.title"), { exact: true }).fill(title);
  await dialog.getByLabel(t("ticket.title"), { exact: true }).press("Enter");
  await expect(dialog).toHaveCount(0);
}

async function open(key: string) {
  await page.goto(`/acme/TL?ticket=${key}`);
  await expect(
    panel().locator(`[data-ticket-key=${key}]`).first(),
  ).toBeVisible();
}

/** The operation types of the ticket with this title, from Connect's reactor. */
function operationTypes(title: string) {
  return page.evaluate(async (title) => {
    type Client = {
      find(search: object): Promise<{
        results: {
          header: { id: string };
          state: { global: { title: string } };
        }[];
      }>;
      getOperations(
        id: string,
      ): Promise<{ results: { action: { type: string } }[] }>;
    };
    const client = (window as unknown as { ph: { reactorClient: Client } }).ph
      .reactorClient;
    const found = await client.find({ type: "ticket-landia/ticket" });
    const ticket = found.results.find((d) => d.state.global.title === title);
    if (!ticket) return [];
    const operations = await client.getOperations(ticket.header.id);
    return operations.results.map((operation) => operation.action.type);
  }, title);
}

// One page for the file: Connect's reactor lives in the browser context's
// storage, and the workspace in it comes from onboarding on the Switchboard.
test.beforeAll(async ({ browser, desktop }) => {
  const context = await browser.newContext({
    baseURL: desktop.stack.connectUrl,
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  page = await context.newPage();
  await finishFirstRun(page, "owner");
  await page.getByLabel(t("onboarding.workspace.name")).fill("Acme");
  await page
    .getByRole("button", { name: t("onboarding.workspace.create") })
    .click();
  await page.waitForURL(/\/acme$/);
  await page.getByRole("button", { name: t("project.first.action") }).click();
  const dialog = page.getByRole("dialog", { name: t("project.create.title") });
  await dialog.getByLabel(t("project.create.name")).fill("Tracker");
  await dialog.getByLabel(t("project.create.key")).fill("TL");
  await dialog
    .getByRole("button", { name: t("project.create.submit") })
    .click();
  await page.waitForURL(/\/acme\/TL$/);
  // The New ticket dialog takes its project when it opens, so the tests open
  // it only once the project has come back from the Switchboard.
  await page.goto("/acme/settings/projects");
  await expect(page.getByText("Tracker")).toBeVisible();
  await page.goto("/acme/TL");
});

test.afterAll(async () => {
  await page.context().close();
});

// AC 05-16
test("a pasted image is attached before its bytes upload, renders, and renders as removed once removed", async () => {
  const key = await newTicket("Screenshot of the bug");
  await open(key);
  const detail = panel();

  // Hold every byte upload until the test has read the ticket's operations.
  const uploads: Request[] = [];
  let release!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  await page
    .context()
    .route("**/attachments/reservations/*", async (route: Route) => {
      if (route.request().method() !== "PUT") return route.continue();
      uploads.push(route.request());
      await released;
      await route.continue();
    });

  const editor = detail.getByRole("textbox", {
    name: t("ticket.description.label"),
  });
  await editor.click();
  await editor.evaluate(
    (element, bytes) => {
      const file = new File([new Uint8Array(bytes)], "bug.png", {
        type: "image/png",
      });
      const data = new DataTransfer();
      data.items.add(file);
      element.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    [...PNG],
  );

  // The upload has started and is held: no byte has reached the Switchboard,
  // and the ticket already holds the ADD_ATTACHMENT.
  await expect.poll(() => uploads.length).toBe(1);
  expect(await operationTypes("Screenshot of the bug")).toContain(
    "ADD_ATTACHMENT",
  );
  await expect(editor).toHaveValue(/!\[bug\.png\]\(/);
  const attachments = detail.getByRole("region", {
    name: t("ticket.section.attachments"),
  });
  await expect(
    attachments.locator("[data-attachment='bug.png']"),
  ).toContainText(t("ticket.attachment.uploading", { percent: 0 }));

  release();
  const uploaded = await uploads[0].response();
  expect(uploaded?.ok()).toBe(true);
  await expect(attachments).not.toContainText(/Uploading/);
  await page.context().unroute("**/attachments/reservations/*");

  // The inserted image renders from the uploaded bytes.
  await editor.blur();
  await detail
    .getByRole("button", { name: t("ticket.description.preview") })
    .click();
  // The preview shares its box with the toggle, which now offers Write; the
  // attachments section has a thumbnail with the same name.
  const description = detail
    .getByRole("button", { name: t("ticket.description.write") })
    .locator("..");
  const image = description.getByRole("img", { name: "bug.png" });
  await expect
    .poll(() =>
      image.evaluate((element: HTMLImageElement) => element.naturalWidth),
    )
    .toBe(2);

  // Removing it warns that history keeps it, and the image becomes the
  // removed placeholder.
  await attachments
    .getByRole("button", {
      name: t("ticket.attachment.remove", { name: "bug.png" }),
    })
    .click();
  const confirm = page.getByRole("dialog", {
    name: t("ticket.attachment.removeTitle"),
  });
  await expect(confirm).toContainText(
    t("ticket.attachment.removeBody", { name: "bug.png" }),
  );
  await confirm
    .getByRole("button", { name: t("ticket.attachment.removeConfirm") })
    .click();
  await expect(attachments.locator("[data-attachment='bug.png']")).toHaveCount(
    0,
  );
  await expect(description.getByRole("img", { name: "bug.png" })).toHaveCount(
    0,
  );
  await expect(description).toContainText(t("ticket.attachment.removed"));
});

// Every clause of 05 criterion 19 but one: no operation links a ticket to
// GitHub before M3 (08), so the test can't show that a linked ticket is
// offered no Delete, and the criterion stays unclaimed until then.
// AC 05-19
test("deleting a ticket frees its children, drops relations to it, and leaves its key saying it was deleted", async () => {
  const parent = await newTicket("Retire the old importer");
  await open(parent);
  const detail = panel();
  await detail.getByRole("button", { name: t("ticket.add.subTicket") }).click();
  await page
    .getByRole("menuitem", { name: t("ticket.subTickets.create") })
    .click();
  await submitNewTicket("Move the last customers off it");
  const childRow = detail
    .getByRole("region", { name: t("ticket.section.subTickets") })
    .locator("[data-ticket-row^=TL-]")
    .first();
  await expect(childRow).toHaveAttribute("data-ticket-row", /^TL-\d+$/);
  const child = (await childRow.getAttribute("data-ticket-row"))!;

  const related = await newTicket("Document the new importer");
  await open(related);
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
  await page.getByRole("option", { name: new RegExp(`${parent}\\b`) }).click();
  const relations = detail.getByRole("region", {
    name: t("ticket.section.relations"),
  });
  await expect(relations).toContainText(parent);

  // Delete is offered on a ticket nobody linked to GitHub, and says what
  // automation does next.
  await open(parent);
  await detail.getByRole("button", { name: t("ticket.menu") }).click();
  await page.getByRole("menuitem", { name: t("ticket.delete.open") }).click();
  const confirm = page.getByRole("dialog", {
    name: t("ticket.delete.title", { key: parent }),
  });
  await expect(confirm).toContainText(t("ticket.delete.children"));
  await expect(confirm).toContainText(t("ticket.delete.relations"));
  await confirm
    .getByRole("button", { name: t("ticket.delete.submit") })
    .click();
  await expect(confirm).toHaveCount(0);

  // The old key resolves to DELETED on the Switchboard, which the panel says.
  await page.goto(`/acme/TL?ticket=${parent}`);
  await expect(
    panel().getByText(t("ticket.deleted", { key: parent })),
  ).toBeVisible();

  // Automation cleared the child's parent, which the panel shows by hiding
  // the empty property and in the child's history, and removed the relation.
  await open(child);
  await expect(
    detail.getByRole("region", { name: t("ticket.activity.title") }),
  ).toContainText(
    t("ticket.activity.cleared", {
      field: t("ticket.property.parent").toLowerCase(),
    }),
  );
  await expect(
    detail.getByRole("button", {
      name: t("ticket.property.parent"),
      exact: true,
    }),
  ).toHaveCount(0);
  await open(related);
  await expect(relations.filter({ hasText: parent })).toHaveCount(0);
});
