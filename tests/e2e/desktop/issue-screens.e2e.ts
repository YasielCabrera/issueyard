// The issue screens and the settings pages in the desktop Connect, over a
// workspace seeded on the Switchboard and delivered to Connect (./world.ts),
// and the reference captures of the issue panel and Workspace → General
// (12 §8, 16 "Reference screenshots"). tests/e2e/references/README.md
// records their approval.
import type { Locator, Page } from "@playwright/test";
import { Issue } from "../../../document-models/issue/index.js";
import { t } from "../../../ui/strings/index.js";
import { screen } from "../screens.js";
import { chooseTheme } from "../shell.js";
import { expect, test } from "./fixture.js";
import { expectPanel, expectSettings } from "./parity.js";
import { executeInConnect, seedWorld, type World } from "./world.js";

test.use({ desktopOptions: { renownOnline: true, name: "issue-screens" } });
// The worker seeds a fresh workspace on restart. A screenshot failure
// must not skip the remaining editor and settings journeys.

let world: World;
let page: Page;
const panel = () => page.locator("[data-slot=issue-panel]");
const exact = { exact: true };

/**
 * Timestamps and issue keys, and not a control. A card under the panel still
 * has a box, and masking it paints over the panel; those stay out.
 */
async function panelMasks(root: Page): Promise<Locator[]> {
  const frame = panel();
  const bounds = await frame.boundingBox();
  const candidates = root.locator(
    "time, [data-updated], [data-testid=issue-card] [data-issue-key], [data-slot=issue-panel] header [data-issue-key]",
  );
  const masks: Locator[] = [frame.locator("dd").first()];
  if (!bounds) return masks;
  const count = await candidates.count();
  for (let i = 0; i < count; i++) {
    const item = candidates.nth(i);
    const box = await item.boundingBox();
    if (!box) continue;
    const inPanel = await item.evaluate(
      (el) => el.closest("[data-slot=issue-panel]") !== null,
    );
    const covered =
      box.x >= bounds.x &&
      box.y >= bounds.y &&
      box.x + box.width <= bounds.x + bounds.width &&
      box.y + box.height <= bounds.y + bounds.height;
    if (inPanel || !covered) masks.push(item);
  }
  return masks;
}

const key = (title: string) => world.issues[title].key;
const description = () =>
  panel().getByRole("textbox", { name: t("issue.description.label") });
const markdownMode = () =>
  panel().getByRole("button", { name: t("editor.markdownMode") });
/** The description's save state: saved, saving or unsaved. */
const note = () => panel().locator("[data-note]");

const STEPS = [
  "## Steps to reproduce",
  "",
  "- open /login",
  "- sign in",
  "",
  "See [the runbook](https://example.com/runbook)",
  "before you retry.",
].join("\n");

/** A table without padding and `*` bullets, which Write mode would write differently. */
const KEPT = [
  "Steps to reproduce below.",
  "",
  "|step|result|",
  "|-|-|",
  "|sign in|lands on /|",
  "",
  "* Chrome",
  "* Firefox",
  "",
  "Seen since the release.",
  "",
].join("\n");

async function pick(
  scope: Locator,
  property: string,
  option: string | RegExp,
  multi = false,
) {
  await scope
    .getByRole("button", { name: property, ...exact })
    .first()
    .click();
  await page.getByRole("option", { name: option }).first().click();
  if (multi) await page.keyboard.press("Escape");
  await expect(page.getByRole("option")).toHaveCount(0);
}

// One page for the file: Connect's reactor, which holds the workspace the
// Switchboard delivered, lives in the browser context's storage.
test.beforeAll(async ({ browser, desktop }) => {
  const context = await browser.newContext({
    baseURL: desktop.stack.connectUrl,
    viewport: { width: 1440, height: 900 },
    serviceWorkers: "block",
  });
  page = await context.newPage();
  world = await seedWorld(page, desktop, {
    name: "Acme",
    slug: "acme",
    projects: [
      {
        key: "IY",
        name: "Tracker",
        labels: ["bug"],
        issues: [
          { title: "Fix login redirect", status: "Todo", description: STEPS },
          { title: "Write the docs", status: "Todo" },
          {
            title: "Fix label sync when the repository is archived",
            status: "In Progress",
          },
        ],
      },
      { key: "OPS", name: "Operations", labels: ["bug"] },
    ],
  });
});

test.afterAll(async () => {
  await page.context().close();
});

// The references come first, before any test edits the issues.
// AC 12-1
for (const theme of ["light", "dark"] as const) {
  test(`the issue panel and Workspace → General, ${theme}`, async () => {
    await page.goto(`/${world.slug}/settings/general`);
    await chooseTheme(page, theme);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.reload();
    await expect(
      page.getByRole("heading", { level: 1, name: t("settings.general") }),
    ).toBeVisible();
    await expect(page.getByLabel(t("settings.workspace.name"))).toHaveValue(
      "Acme",
    );
    await page.evaluate(() =>
      (document.activeElement as HTMLElement | null)?.blur(),
    );
    await page.mouse.move(720, 450);
    await expectSettings(page);
    await expect(page).toHaveScreenshot(`settings-general-${theme}.png`, {
      animations: "disabled",
    });

    await page.goto(
      `/${world.slug}/IY?issue=${key("Fix label sync when the repository is archived")}`,
    );
    await expect(panel().getByLabel(t("issue.title"), exact)).toHaveValue(
      "Fix label sync when the repository is archived",
    );
    await page.evaluate(() =>
      (document.activeElement as HTMLElement | null)?.blur(),
    );
    await page.mouse.move(200, 450);
    await expect
      .poll(() =>
        panel().evaluate((el) => Math.round(el.getBoundingClientRect().width)),
      )
      .toBe(720);
    await expectPanel(page);
    // The parts that load after the panel: the first theme's capture
    // otherwise caught the screen without them, the second one with them.
    await expect(
      page.getByRole("link", {
        name: t("sidebar.nav.initiatives"),
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      panel().getByText(t("issue.watch.watching"), exact),
    ).toBeVisible();
    await expect(
      panel().getByText(t("initiatives.picker.none"), exact),
    ).toBeVisible();
    await expect(page).toHaveScreenshot(`issue-panel-${theme}.png`, {
      animations: "disabled",
      mask: await panelMasks(page),
    });
  });
}

// 05 "Description editor": Write mode is the default, and shows the
// Markdown rendered.
test("a description written in Markdown opens rendered in Write mode", async () => {
  await page.goto(`/${world.slug}/IY?issue=${key("Fix login redirect")}`);
  const editor = description();
  await expect(editor.getByRole("heading", { level: 2 })).toHaveText(
    "Steps to reproduce",
  );
  await expect(editor.getByRole("listitem")).toHaveText([
    "open /login",
    "sign in",
  ]);
  await expect(
    editor.getByRole("link", { name: "the runbook" }),
  ).toHaveAttribute("href", "https://example.com/runbook");
  // A hard-wrapped paragraph reads as one line, as it does in the read view.
  await expect(
    editor.locator("p", { hasText: "before you retry." }),
  ).toHaveJSProperty("textContent", "See the runbook before you retry.");
  await expect(editor).not.toContainText("#");
  await expect(editor).not.toContainText("](");
  await expect(markdownMode()).toHaveAttribute("aria-pressed", "false");
});

test("a heading and a list typed in Write mode save as Markdown, and an undone list marker as text", async () => {
  await page.goto(
    `/${world.slug}/IY?issue=${key("Fix label sync when the repository is archived")}`,
  );
  const editor = description();
  await editor.click();
  // Backspace right after `- ` turns the list back into the text typed.
  await page.keyboard.type("- ");
  await page.keyboard.press("Backspace");
  await page.keyboard.type("not structure");
  await page.keyboard.press("Enter");
  await page.keyboard.type("# Archived repositories");
  await page.keyboard.press("Enter");
  await page.keyboard.type("- stop the label sync");
  await page.keyboard.press("Enter");
  await page.keyboard.type("say why on the issue");
  await expect(editor.getByRole("heading", { level: 1 })).toHaveText(
    "Archived repositories",
  );
  await expect(editor.getByRole("listitem")).toHaveText([
    "stop the label sync",
    "say why on the issue",
  ]);
  await markdownMode().click();
  await expect(markdownMode()).toHaveAttribute("aria-pressed", "true");
  await expect(description()).toHaveValue(
    "\\- not structure\n\n# Archived repositories\n\n- stop the label sync\n- say why on the issue",
  );
  // Read after Markdown mode shows the new text, so the note covers it.
  await expect(note()).toHaveAttribute("data-note", "saved");
  await markdownMode().click();
  await expect(description().locator("p").first()).toHaveText(
    "- not structure",
  );
  await expect(description().getByRole("listitem")).toHaveCount(2);
});

test("an edit in Write mode keeps the bytes of the blocks it didn't touch", async () => {
  await page.goto(`/${world.slug}/IY?issue=${key("Fix login redirect")}`);
  await markdownMode().click();
  await description().fill(KEPT);
  await markdownMode().click();
  const editor = description();
  await expect(editor.getByRole("table")).toBeVisible();
  await editor.getByText("Seen since the release.").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" Not before.");
  const edited = KEPT.replace(
    "Seen since the release.",
    "Seen since the release. Not before.",
  );
  await markdownMode().click();
  await expect(description()).toHaveValue(edited);
  await expect(note()).toHaveAttribute("data-note", "saved");

  // Write mode opens the stored text again without changing it.
  await page.reload();
  await expect(description().getByRole("table")).toBeVisible();
  await markdownMode().click();
  await expect(description()).toHaveValue(edited);
});

// AC 05-25
test(
  "the panel opens from ?issue=, is 720 px, closes on Escape, and Expand opens the page with the properties sidebar",
  { tag: "@slow" },
  async () => {
    await page.goto(`/${world.slug}/IY?issue=${key("Fix login redirect")}`);
    const detail = panel();
    await expect(detail.getByLabel(t("issue.title"), exact)).toHaveValue(
      "Fix login redirect",
    );
    await expect
      .poll(() =>
        detail.evaluate((el) => Math.round(el.getBoundingClientRect().width)),
      )
      .toBe(720);
    await page.locator("body").press("Escape");
    await expect(detail).toHaveCount(0);
    await expect(page).not.toHaveURL(/issue=/);

    await page.goto(`/${world.slug}/IY?issue=${key("Fix login redirect")}`);
    await expect(page).toHaveURL(/issue=IY-/);
    await detail.getByRole("button", { name: t("issue.expand") }).click();
    await expect(page).toHaveURL(/\/issue\/IY-/);
    const sidebar = page.locator("[data-slot=issue-properties]");
    await expect(sidebar).toBeVisible();
    await expect
      .poll(() =>
        sidebar.evaluate((el) => Math.round(el.getBoundingClientRect().width)),
      )
      .toBe(340);
    await screen(page, "issue-page");
  },
);

test(
  "an issue is edited in the panel: fields, sub-issue, relation, comment with a reply and a reaction, undo, archive and move",
  { tag: "@slow" },
  async () => {
    await page.goto(`/${world.slug}/IY?issue=${key("Write the docs")}`);
    const detail = panel();
    await expect(detail.getByLabel(t("issue.title"), exact)).toHaveValue(
      "Write the docs",
    );

    const title = detail.getByLabel(t("issue.title"), exact);
    await title.fill("Write the setup docs");
    await title.press("Enter");
    await pick(detail, t("issue.property.status"), "In Progress");
    await pick(detail, t("issue.property.priority"), t("priority.high"));
    await pick(
      detail,
      t("issue.property.assignees"),
      t("issue.assignee.me"),
      true,
    );
    await pick(detail, t("issue.property.labels"), "bug", true);
    await detail
      .getByRole("textbox", { name: t("issue.description.label") })
      .fill("Explain the redirect.");
    await detail
      .getByRole("textbox", { name: t("issue.description.label") })
      .blur();
    const activity = detail.getByRole("region", {
      name: t("issue.activity.title"),
    });
    await expect(activity).toContainText(
      t("issue.activity.renamed", {
        old: "Write the docs",
        new: "Write the setup docs",
      }),
    );
    await expect(activity).toContainText(
      t("issue.activity.moved", { from: "Todo", to: "In Progress" }),
    );
    await expect(activity).toContainText(t("issue.activity.description"));

    // Undo: Urgent, then ⌘Z back to High.
    await pick(detail, t("issue.property.priority"), t("priority.urgent"));
    await page.keyboard.press("ControlOrMeta+z");
    await expect(
      detail.getByRole("button", {
        name: t("issue.property.priority"),
        ...exact,
      }),
    ).toContainText(t("priority.high"));

    // IY-1 as a sub-issue, and blocked by IY-3.
    await detail.getByRole("button", { name: t("issue.add.subIssue") }).click();
    await page
      .getByRole("menuitem", { name: t("issue.subIssues.addExisting") })
      .click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: t("issue.subIssues.chooseIssue") })
      .click();
    await page.getByRole("option", { name: /Fix login redirect/ }).click();
    await expect(
      detail.getByRole("region", { name: t("issue.section.subIssues") }),
    ).toContainText("Fix login redirect");
    await detail.getByRole("button", { name: t("issue.add.relation") }).click();
    await page.getByRole("menuitem", { name: t("issue.relation.add") }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: t("issue.relation.chooseIssue") })
      .click();
    await page.getByRole("option", { name: /Fix label sync/ }).click();
    await expect(detail.getByText(/Blocked by IY-/)).toBeVisible();

    // A comment, a reply and a reaction.
    await detail
      .getByLabel(t("issue.comment.label"), { exact: true })
      .last()
      .fill("Draft is up.");
    await detail
      .getByLabel(t("issue.comment.label"), { exact: true })
      .last()
      .press("ControlOrMeta+Enter");
    const comment = activity
      .locator("[data-comment]")
      .filter({ hasText: "Draft is up." });
    await comment
      .getByRole("button", { name: t("issue.comment.reply") })
      .click();
    await detail
      .getByLabel(t("issue.comment.label"), { exact: true })
      .first()
      .fill("Reviewing it now.");
    await detail
      .getByRole("button", { name: t("issue.comment.reply") })
      .last()
      .click();
    await expect(activity).toContainText("Reviewing it now.");
    await comment
      .getByRole("button", { name: t("issue.reaction.add") })
      .click();
    await page
      .getByRole("button", {
        name: t("issue.reaction.react", { emoji: "🎉" }),
      })
      .click();
    await expect(
      comment.getByRole("button", {
        name: t("issue.reaction.chip", { emoji: "🎉", count: 1 }),
      }),
    ).toBeVisible();
    await screen(page, "issue-panel-edited-in-place");

    // Archive and restore, then move to OPS with its sub-issue.
    await detail.getByRole("button", { name: t("issue.menu") }).click();
    await page.getByRole("menuitem", { name: t("issue.archive") }).click();
    await expect(detail.getByText(/Archived on/)).toBeVisible();
    await detail
      .getByRole("button", { name: t("issue.restore") })
      .first()
      .click();
    await expect(detail.getByText(/Archived on/)).toHaveCount(0);
    await detail.getByRole("button", { name: t("issue.menu") }).click();
    await page.getByRole("menuitem", { name: t("issue.move.open") }).click();
    const move = page.getByRole("dialog").filter({
      has: page.getByRole("combobox", { name: t("issue.move.target") }),
    });
    await expect(move).toContainText(t("issue.move.subtree", { count: 1 }));
    await move.getByRole("combobox", { name: t("issue.move.target") }).click();
    await page.getByRole("option", { name: /OPS/ }).click();
    await expect(move.getByTestId("move-status")).toContainText("In Progress");
    await move.getByRole("button", { name: t("issue.move.submit") }).click();
    await expect(
      page.getByRole("combobox", { name: t("issue.move.target") }),
    ).toHaveCount(0);
    await expect(
      detail.locator("header [data-issue-key^='OPS-']"),
    ).toBeVisible();
    await expect(
      detail.getByRole("button", {
        name: t("issue.property.status"),
        ...exact,
      }),
    ).toContainText("In Progress");
    await screen(page, "issue-panel-moved");
  },
);

test(
  "the settings pages render and save in the desktop Connect",
  { tag: "@slow" },
  async () => {
    for (const [path, title] of [
      ["settings/general", t("settings.general")],
      ["settings/members", t("settings.members")],
      ["settings/projects", t("settings.projects")],
      ["settings/profile", t("settings.profile.title", { name: "Acme" })],
      ["settings/preferences", t("settings.preferences")],
      ["settings/notifications", t("settings.notifications")],
      ["settings/devices", t("settings.devices")],
      ["settings/appearance", t("settings.appearance")],
      ["settings/backup", t("settings.backup")],
      ["settings/about", t("settings.about")],
      ["IY/settings/general", t("settings.general")],
      ["IY/settings/statuses", t("settings.statuses")],
      ["IY/settings/labels", t("settings.labels")],
      ["IY/settings/features", t("settings.features")],
      ["IY/settings/automation", t("settings.automation")],
    ] as const) {
      await page.goto(`/${world.slug}/${path}`);
      await expect(
        page.getByRole("heading", { level: 1, name: title }),
      ).toBeVisible();
      await screen(page, `settings-${path.replaceAll("/", "-")}`);
    }
    await page.goto(`/${world.slug}/settings/general`);
    const name = page.getByLabel(t("settings.workspace.name"));
    await name.fill("Acme Labs");
    await name.press("Enter");
    await expect(page.getByText(t("settings.saved"))).toBeVisible();
    await name.fill("Acme");
    await name.press("Enter");
    await expect(page.getByText(t("settings.saved"))).toBeVisible();
  },
);

// 05 "Agent sessions". Last in the file: its sessions stay on the issue.
test("a session's dialog holds long values inside its frame, with every control in view", async () => {
  const hex =
    "74b2ad936980787d16715bbf7fecfec43bfa44b1d0a732d5498881934b403f2d";
  const cwd =
    "/Users/alice/.vetra-code/worktrees/powerhouse-cf/feat-remove-record-form-7507c174ce3337fc";
  const host =
    "ip-10-0-113-27.build-agents.eu-central-1.compute.internal.northwind-holdings.example.com";
  const sessions = [
    // No way to reopen it, then a command to copy, then a link to open.
    { tool: "vetra-code", sessionId: `mcp-launch-${hex}` },
    { tool: "codex", sessionId: `codex-${hex}` },
    {
      tool: "AgentOrchestratorForNorthwindInternalUse",
      sessionId: `web-${hex}`,
      url: `https://agents.northwind-holdings.example.com/sessions/${hex}?token=${hex}${hex}`,
    },
  ];
  const title = "Fix label sync when the repository is archived";
  await executeInConnect(
    page,
    world.issues[title].id,
    sessions.map((session) =>
      Issue.actions.setAgent({
        id: session.tool,
        agentId: "agent-1",
        host,
        cwd,
        at: new Date().toISOString(),
        ...session,
      }),
    ),
  );
  await page.goto(`/${world.slug}/issue/${key(title)}`);

  for (const viewport of [
    { width: 1440, height: 900 },
    { width: 375, height: 812 },
    { width: 320, height: 568 },
  ]) {
    await page.setViewportSize(viewport);
    for (const { tool, sessionId } of sessions) {
      const at = `${tool} at ${viewport.width} px`;
      await page
        .locator(`[data-agent-session="${tool}"]`)
        .getByRole("button", { name: t("agentSessions.open"), ...exact })
        .click();
      const dialog = page
        .getByRole("dialog")
        .filter({ hasText: t("agentSessions.copySessionId") });
      await expect(dialog).toBeVisible();
      // Long values stay out of the way until "Show details".
      for (const value of [cwd, host, sessionId])
        await expect(dialog, at).not.toContainText(value);
      await dialog
        .getByRole("button", {
          name: t("common.showDetails"),
          ...exact,
        })
        .click();
      const outside = await dialog.evaluate(async (el) => {
        await Promise.all(el.getAnimations().map((a) => a.finished));
        const frame = el.getBoundingClientRect();
        return [...el.querySelectorAll("*:not(.sr-only)")]
          .filter((child) => {
            const box = child.getBoundingClientRect();
            return (
              !!child.textContent &&
              (box.left < frame.left || box.right > frame.right)
            );
          })
          .map((child) => child.textContent);
      });
      expect(outside, at).toEqual([]);
      // Neither is scrolled away when the dialog is taller than the window.
      for (const name of [
        t("common.hideDetails"),
        t("agentSessions.dialog.cancel"),
        "Close",
      ])
        await expect(
          dialog.getByRole("button", { name, ...exact }),
          at,
        ).toBeInViewport({ ratio: 1 });
      // Wrapped, not cut short: the worktree's name is at the path's end.
      for (const value of [cwd, host, sessionId])
        expect(
          await dialog
            .getByText(value, exact)
            .first()
            .evaluate(
              (el) => el.scrollWidth <= el.clientWidth || !el.clientWidth,
            ),
          at,
        ).toBe(true);
      await dialog
        .getByRole("button", { name: t("agentSessions.copySessionId") })
        .first()
        .scrollIntoViewIfNeeded();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }
  }
});
