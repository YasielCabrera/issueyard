// A pasted image's attachment and an issue's deletion, in the desktop Connect
// over a workspace made on the desktop Switchboard. The
// attachment's bytes go to the Switchboard and the deletion runs through its
// API and automation, so both need the documents to sync both ways.
import type { Page, Request, Route } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { expect, openDesktopPage, test } from "./fixture.js";
import { createIssue, newIssue, relateTo } from "./product.js";
import { seedWorld } from "./world.js";

test.use({ desktopOptions: { renownOnline: true, name: "issue-lifecycle" } });
test.describe.configure({ mode: "serial" });

let page: Page;
const panel = () => page.locator("[data-slot=issue-panel]");

// A 2×2 opaque PNG, small enough to inline and real enough to decode.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==",
  "base64",
);

/** Creates an issue from the project page, where no issue panel covers the header. */
async function addIssue(title: string) {
  await page.goto("/acme/IY");
  return createIssue(page, title);
}

async function open(key: string) {
  await page.goto(`/acme/IY?issue=${key}`);
  await expect(
    panel().locator(`[data-issue-key=${key}]`).first(),
  ).toBeVisible();
}

/** The operation types of the issue with this title, from Connect's reactor. */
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
    const found = await client.find({ type: "issueyard/issue" });
    const issue = found.results.find((d) => d.state.global.title === title);
    if (!issue) return [];
    const operations = await client.getOperations(issue.header.id);
    return operations.results.map((operation) => operation.action.type);
  }, title);
}

// One page for the file: Connect's reactor lives in the browser context's
// storage, and the workspace in it comes from the Switchboard (./world.ts).
test.beforeAll(async ({ browser, desktop }) => {
  page = await openDesktopPage(browser, desktop);
  await seedWorld(page, desktop, {
    name: "Acme",
    slug: "acme",
    projects: [{ key: "IY", name: "Tracker" }],
  });
  await page.goto("/acme/IY");
});

test.afterAll(async () => {
  await page.context().close();
});

// AC 05-16
test(
  "a pasted image is attached before its bytes upload, renders, and renders as removed once removed",
  { tag: "@slow" },
  async () => {
    const key = await addIssue("Screenshot of the bug");
    await open(key);
    const detail = panel();

    // Hold every byte upload until the test has read the issue's operations.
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
      name: t("issue.description.label"),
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
    // and the issue already holds the ADD_ATTACHMENT. The description's
    // Markdown links the image, which Markdown mode shows.
    await expect.poll(() => uploads.length).toBe(1);
    expect(await operationTypes("Screenshot of the bug")).toContain(
      "ADD_ATTACHMENT",
    );
    const markdownMode = detail.getByRole("button", {
      name: t("editor.markdownMode"),
    });
    await markdownMode.click();
    await expect(editor).toHaveValue(/^!\[bug\.png\]\(attachment:\/\/v\d+:/);
    await markdownMode.click();
    const attachments = detail.getByRole("region", {
      name: t("issue.section.attachments"),
    });
    await expect(
      attachments.locator("[data-attachment='bug.png']"),
    ).toContainText(t("issue.attachment.uploading", { percent: 0 }));

    release();
    const uploaded = await uploads[0].response();
    expect(uploaded?.ok()).toBe(true);
    await expect(attachments).not.toContainText(/Uploading/);
    await page.context().unroute("**/attachments/reservations/*");

    // Write mode renders the inserted image from the uploaded bytes. The
    // attachments section has a thumbnail with the same name, outside it.
    const image = editor.getByRole("img", { name: "bug.png" });
    await expect
      .poll(() =>
        image.evaluate((element: HTMLImageElement) => element.naturalWidth),
      )
      .toBe(2);

    // Removing it warns that history keeps it, and the image becomes the
    // removed placeholder.
    await attachments
      .getByRole("button", {
        name: t("issue.attachment.actions", { name: "bug.png" }),
      })
      .click();
    await page
      .getByRole("menuitem", { name: t("issue.attachment.removeItem") })
      .click();
    const confirm = page.getByRole("dialog", {
      name: t("issue.attachment.removeTitle"),
    });
    await expect(confirm).toContainText(
      t("issue.attachment.removeBody", { name: "bug.png" }),
    );
    await confirm
      .getByRole("button", { name: t("issue.attachment.removeConfirm") })
      .click();
    await expect(
      attachments.locator("[data-attachment='bug.png']"),
    ).toHaveCount(0);
    await expect(image).toHaveCount(0);
    await expect(editor).toContainText(t("issue.attachment.removed"));
  },
);

// ui/screens/issue/delete-offer.test.tsx: a linked issue is offered no Delete.
// AC 05-19
test(
  "deleting an issue frees its children, drops relations to it, and leaves its key saying it was deleted",
  { tag: "@slow" },
  async () => {
    const parent = await addIssue("Retire the old importer");
    await open(parent);
    const detail = panel();
    await detail.getByRole("button", { name: t("issue.add.subIssue") }).click();
    await page
      .getByRole("menuitem", { name: t("issue.subIssues.create") })
      .click();
    await newIssue(page, "Move the last customers off it");
    const childRow = detail
      .getByRole("region", { name: t("issue.section.subIssues") })
      .locator("[data-issue-row^=IY-]")
      .first();
    await expect(childRow).toHaveAttribute("data-issue-row", /^IY-\d+$/);
    const child = (await childRow.getAttribute("data-issue-row"))!;

    const related = await addIssue("Document the new importer");
    await open(related);
    await relateTo(page, detail, parent);
    const relations = detail.getByRole("region", {
      name: t("issue.section.relations"),
    });
    await expect(relations).toContainText(parent);

    // Delete is offered on an issue nobody linked to GitHub, and says what
    // automation does next.
    await open(parent);
    await detail.getByRole("button", { name: t("issue.menu") }).click();
    await page.getByRole("menuitem", { name: t("issue.delete.open") }).click();
    const confirm = page.getByRole("dialog", {
      name: t("issue.delete.title", { key: parent }),
    });
    await expect(confirm).toContainText(t("issue.delete.children"));
    await expect(confirm).toContainText(t("issue.delete.relations"));
    await confirm
      .getByRole("button", { name: t("issue.delete.submit") })
      .click();
    await expect(confirm).toHaveCount(0);

    // The old key resolves to DELETED on the Switchboard, which the panel says.
    await page.goto(`/acme/IY?issue=${parent}`);
    await expect(
      panel().getByText(t("issue.deleted", { key: parent })),
    ).toBeVisible();

    // Automation cleared the child's parent, which the panel shows by hiding
    // the empty property and in the child's history, and removed the relation.
    await open(child);
    await expect(
      detail.getByRole("region", { name: t("issue.activity.title") }),
    ).toContainText(
      t("issue.activity.cleared", {
        field: t("issue.property.parent").toLowerCase(),
      }),
    );
    await expect(
      detail.getByRole("button", {
        name: t("issue.property.parent"),
        exact: true,
      }),
    ).toHaveCount(0);
    await open(related);
    await expect(relations.filter({ hasText: parent })).toHaveCount(0);
  },
);
