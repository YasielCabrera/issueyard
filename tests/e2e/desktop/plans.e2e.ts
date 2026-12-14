// A plan in the desktop Connect over a workspace seeded on the desktop
// Switchboard (./world.ts): created from the issue, numbered by the
// Switchboard's allocator, edited, commented on through the rendered
// passages, restored from its history, and shown on the issue's timeline
// from the index.
import type { Locator, Page } from "@playwright/test";
import { t } from "../../../ui/strings/index.js";
import { expect, test } from "./fixture.js";
import { seedWorld, type World } from "./world.js";

test.use({ desktopOptions: { renownOnline: true, name: "plans" } });
test.describe.configure({ mode: "serial" });

let world: World;
let page: Page;
const plan = () => page.locator("[data-plan-page]");
const comments = () => page.locator("[data-plan-panel]");
const key = () => world.issues["Roll out the importer"].key;

const FIRST = [
  "Intro about the rollout of the importer.",
  "",
  "## Steps",
  "",
  "- build the importer",
  "- ship the importer",
  "",
  "| Step | Owner |",
  "| ---- | ----- |",
  "| Ship | Owner |",
  "",
  "```sh",
  "pnpm test",
  "```",
].join("\n");

/**
 * Selects `text` inside the rendered block, across the text nodes it spans
 * (a highlighted code block has one per token), and releases the mouse there.
 */
async function selectText(block: Locator, text: string) {
  await block.evaluate((element, wanted) => {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const nodes: Text[] = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode())
      nodes.push(node as Text);
    const at = nodes
      .map((node) => node.data)
      .join("")
      .indexOf(wanted);
    if (at < 0) throw new Error(`"${wanted}" is not in the block`);
    const position = (offset: number): [Text, number] => {
      for (const node of nodes) {
        if (offset <= node.data.length) return [node, offset];
        offset -= node.data.length;
      }
      throw new Error("The offset is past the block");
    };
    const range = document.createRange();
    range.setStart(...position(at));
    range.setEnd(...position(at + wanted.length));
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
    element.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
  }, text);
}

async function comment(body: string) {
  const box = comments().getByRole("textbox", {
    name: t("plan.comment.placeholder"),
  });
  await box.fill(body);
  await box.press("ControlOrMeta+Enter");
  await expect(comments().getByText(body)).toBeVisible();
  return comments().locator("[data-comment-id]", { hasText: body });
}

const editor = () =>
  plan().getByRole("textbox", { name: t("plan.body.label"), exact: true });
const markdownMode = () =>
  plan().getByRole("button", { name: t("editor.markdownMode") });

/** Replaces the body in Markdown mode and waits for the autosave. */
async function rewrite(body: string) {
  await plan()
    .getByRole("button", { name: t("plan.edit") })
    .click();
  await markdownMode().click();
  await editor().fill(body);
  await expect(plan().locator("[data-unsaved]")).toHaveCount(0);
  await plan()
    .getByRole("button", { name: t("plan.done") })
    .click();
}

/** The text of the passages the page highlights for open comments. */
function highlighted(name = "plan-comment") {
  return page.evaluate((highlight) => {
    const ranges = (
      CSS as unknown as { highlights: Map<string, Set<Range>> }
    ).highlights.get(highlight);
    return ranges ? [...ranges].map((range) => range.toString()) : [];
  }, name);
}

test.beforeAll(async ({ browser, desktop }) => {
  const context = await browser.newContext({
    baseURL: desktop.stack.connectUrl,
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  page = await context.newPage();
  world = await seedWorld(page, desktop, {
    name: "Acme",
    slug: "acme",
    projects: [
      {
        key: "IY",
        name: "Tracker",
        issues: [{ title: "Roll out the importer", status: "Todo" }],
      },
    ],
  });
});

test.afterAll(async () => {
  await page.context().close();
});

// AC 07-1
test("a new plan opens in edit mode and gets its number from the Switchboard", async () => {
  await page.goto(`/acme/issue/${key()}`);
  await page.getByRole("button", { name: t("plan.add"), exact: true }).click();
  await page.getByRole("menuitem", { name: t("plan.new") }).click();
  await expect(plan()).toHaveAttribute(
    "data-plan-page",
    new RegExp(`^${key()}/P(·[0-9a-zA-Z]{4}|1)$`),
  );
  await expect(plan()).toHaveAttribute("data-plan-page", `${key()}/P1`);
  await expect(page).toHaveURL(new RegExp(`/acme/issue/${key()}/plans/1$`));
  await expect(editor()).toBeVisible();
  await expect(markdownMode()).toHaveAttribute("aria-pressed", "false");
  await markdownMode().click();
  await editor().fill(FIRST);
  await expect(plan().locator("[data-unsaved]")).toHaveCount(0);
  await plan()
    .getByRole("button", { name: t("plan.done") })
    .click();
  await expect(plan().getByRole("heading", { name: "Steps" })).toBeVisible();
});

// AC 07-8
test("a selection in each kind of block and the code block's margin button make current anchors", async () => {
  const blocks: [string, string][] = [
    ["p", "about the rollout"],
    ["h2", "Steps"],
    ["ul", "ship the importer"],
    ["table", "Owner"],
    ["pre", "pnpm test"],
  ];
  for (const [tag, text] of blocks) {
    await selectText(
      plan().locator(`[data-plan-document] ${tag}`).first(),
      text,
    );
    await plan().locator("[data-plan-comment-selection]").click();
    const card = await comment(`Note on the ${tag} block`);
    await expect(card).toHaveAttribute("data-anchor-status", "current");
    await expect(card.locator("blockquote")).toHaveText(text);
  }
  const code = plan().locator("[data-plan-block=code]");
  await code.hover();
  await code
    .getByRole("button", { name: t("plan.comment.onCode", { index: 1 }) })
    .click();
  const card = await comment("On the whole code block");
  await expect(card).toHaveAttribute("data-anchor-status", "current");
  await expect(card.locator("[data-stored-source]")).toHaveText(
    "```sh\npnpm test\n```",
  );
  expect(await highlighted()).toContain("about the rollout");
});

// AC 07-9
test("a moved passage stays highlighted where it is, a deleted one shows as outdated", async () => {
  const moved = FIRST.replace(
    "Intro about the rollout of the importer.",
    "A new opening line.\n\nThen, about the rollout of the importer, details.",
  ).replace("- ship the importer\n", "");
  await rewrite(moved);
  const intro = comments().locator("[data-comment-id]", {
    hasText: "Note on the p block",
  });
  await expect(intro).toHaveAttribute("data-anchor-status", "moved");
  await expect.poll(() => highlighted()).toContain("about the rollout");
  const list = comments().locator("[data-comment-id]", {
    hasText: "Note on the ul block",
  });
  await expect(list).toHaveAttribute("data-anchor-status", "outdated");
  await expect(list).toContainText(t("plan.thread.outdated"));
  await expect(list.locator("[data-stored-source]")).toContainText(
    "- ship the importer",
  );
});

// AC 07-13
test("the History tab lists the revisions and restores one as a new revision", async () => {
  await comments()
    .getByRole("tab", { name: /History/ })
    .click();
  const history = comments().locator("[data-plan-history]");
  await expect(history.locator("[data-history-revision]")).toHaveCount(3);
  await history.getByText(t("plan.history.revision", { revision: 2 })).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("heading", { name: "Steps" })).toBeVisible();
  await dialog.getByRole("button", { name: t("plan.history.restore") }).click();
  await expect(plan().getByText("r4", { exact: true })).toBeVisible();
  await expect(plan().getByText("Intro about the rollout")).toBeVisible();
  await expect(history.locator("[data-history-revision]")).toHaveCount(4);
  await expect(history.locator("[data-history-revision='4']")).toContainText(
    t("plan.history.restoredFrom", { revision: 2 }),
  );
});

// 05 "Description editor": Write mode saves only the blocks an edit touched,
// so the comments on the others keep their anchors.
test("an edit in Write mode shows in the plan and leaves the other blocks' comments current", async () => {
  await comments()
    .getByRole("tab", { name: new RegExp(t("plan.tabs.open")) })
    .click();
  const card = (body: string) =>
    comments().locator("[data-comment-id]", { hasText: body });
  for (const body of ["Note on the p block", "Note on the table block"])
    await expect(card(body)).toHaveAttribute("data-anchor-status", "current");

  await plan()
    .getByRole("button", { name: t("plan.edit") })
    .click();
  await editor().getByText("Intro about the rollout of the importer.").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Backspace");
  await page.keyboard.type(", from Monday.");
  await plan()
    .getByRole("button", { name: t("plan.done") })
    .click();
  await expect(plan().locator("[data-plan-document] p").first()).toHaveText(
    "Intro about the rollout of the importer, from Monday.",
  );
  // The edited paragraph no longer holds its comment's source, only its quote.
  await expect(card("Note on the p block")).toHaveAttribute(
    "data-anchor-status",
    "moved",
  );
  for (const body of [
    "Note on the h2 block",
    "Note on the ul block",
    "Note on the table block",
    "Note on the pre block",
    "On the whole code block",
  ])
    await expect(card(body)).toHaveAttribute("data-anchor-status", "current");
});

// AC 07-16
test("the issue's timeline shows the plan's events with the member who made them", async () => {
  await page.goto(`/acme/issue/${key()}`);
  const timeline = page.getByRole("region", {
    name: t("issue.activity.title"),
  });
  await expect(timeline).toContainText(
    `Owner added plan ${key()}/P1 Untitled plan`,
  );
  // The edits and the restore merge into one row per plan (05 "Grouping").
  await timeline.getByRole("button", { name: /changed the plan/ }).click();
  await expect(timeline).toContainText(`Owner edited ${key()}/P1`);
  await expect(timeline).toContainText(`restored ${key()}/P1 to revision 2`);
  const section = page.getByRole("region", { name: t("plan.section") });
  await expect(section.locator(`[data-plan-row='${key()}/P1']`)).toContainText(
    t("plan.badge.draft"),
  );
});
