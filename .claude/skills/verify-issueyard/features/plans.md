# Plans

A plan is a Markdown document on an issue, referred to as `IY-1/P1`. A member creates it from the issue, writes it in edit mode with autosave, comments on passages selected in the rendered plan, restores an earlier revision from its history, and marks it Ready or returns it to Draft. The issue's Plans section lists its plans, and the issue's timeline records their events.

## Sub-features

- `plan-new` creates a plan from the issue, opens it in edit mode, and numbers it `P1` once the Switchboard allocates the number.
- `plan-edit` saves the body as the user types and renders it after Done.
- `plan-comment` comments on a selection in any block, or on a whole code block from its margin button.
- `plan-anchors` keeps a moved passage highlighted and marks a deleted one as outdated.
- `plan-history` lists revisions and restores one as a new revision.
- `plan-review` marks the plan Ready and returns it to Draft.
- `plan-on-issue` shows the plan in the issue's Plans section and its events on the issue's timeline.
- `plan-menu` copies the ref, link and agent prompts, opens History, archives and deletes.

## How to get to it (user POV)

- On an issue with no plans, choose `t("plan.new")` or `t("plan.askAgent")` in the Plans section's empty state (`[data-slot=plans-empty]`).
- Choose the `t("plan.new")` icon button in the issue's `t("plan.section")` section.
- Open a plan row in the Plans section, or go to `/<slug>/issue/<KEY>/plans/<number>`.
- On the plan page, choose `t("plan.edit")` / `t("plan.done")`, `t("plan.markReady")` / `t("plan.returnDraft")`, and the `t("plan.menu")` button.
- Select text in the rendered plan to get the floating Comment button. `⌘Enter` sends the comment and Escape cancels.

## Driving it with Playwright

Preconditions:

- The file's context has `await context.grantPermissions(["clipboard-read", "clipboard-write"])` before its page opens.
- `seedWorld` has seeded workspace `acme` with project `IY` and one issue, `Roll out the importer` in `Todo`. `key = world.issues["Roll out the importer"].key`.
- `const plan = page.locator("[data-plan-page]")` and `const comments = page.locator("[data-plan-panel]")`.

- **New plan.** Run ``await page.goto(`/acme/issue/${key}`)``, click `page.getByRole("region", { name: t("plan.section") }).getByRole("button", { name: t("plan.new"), exact: true })`. `plan` gets `data-plan-page` equal to `` `${key}/P1` `` and the URL ends `` `/acme/issue/${key}/plans/1` ``.
- **Write.** Fill `plan.getByRole("textbox", { name: t("plan.body.label"), exact: true })` with Markdown that has an `## Steps` heading, a list, a table and a fenced code block. Wait for `plan.locator("[data-unsaved]")` to have count 0, then click `t("plan.done")`. `plan.getByRole("heading", { name: "Steps" })` is visible.
- **Comment on a selection.** Select text inside `plan.locator("[data-plan-document] p").first()` with a DOM `Range` and dispatch `mouseup` on the block. Click `plan.locator("[data-plan-comment-selection]")`. Fill `comments.getByRole("textbox", { name: t("plan.comment.placeholder") })` and press `ControlOrMeta+Enter`. The card `comments.locator("[data-comment-id]", { hasText: body })` has `data-anchor-status="current"`, and its `blockquote` has the selected text.
- **Comment on a code block.** Hover `plan.locator("[data-plan-block=code]")` and click `t("plan.comment.onCode", { index: 1 })`. After commenting, the card's `[data-stored-source]` holds the whole fenced block.
- **Anchors after an edit.** Click `t("plan.edit")`, rewrite the body so the commented sentence moves and a list item is deleted, wait for no `[data-unsaved]`, and click `t("plan.done")`. The moved comment has `data-anchor-status="moved"`. The deleted one has `"outdated"` and contains `t("plan.thread.outdated")`.
- **History and restore.** Click `comments.getByRole("tab", { name: /History/ })`. `comments.locator("[data-plan-history] [data-history-revision]")` counts one per saved revision. Click `t("plan.history.revision", { revision: 2 })`, then `t("plan.history.restore")` in the dialog. The plan shows a new `r<n>`, and `[data-history-revision='<n>']` contains `t("plan.history.restoredFrom", { revision: 2 })`.
- **Review status.** Click `plan.getByRole("button", { name: t("plan.markReady") })`. The badge `plan.locator("[data-review-status]")` reads `t("plan.badge.ready")`. Click `t("plan.returnDraft")` to get `t("plan.badge.draft")` back.
- **Issue timeline.** Return to `/acme/issue/<key>`. `page.getByRole("region", { name: t("issue.activity.title") })` contains `` `Owner added plan ${key}/P1 Untitled plan` ``. Clicking the button `/changed the plan/` shows `` `Owner edited ${key}/P1` `` and `` `restored ${key}/P1 to revision 2` ``.
- **Plans section.** ``page.getByRole("region", { name: t("plan.section") }).locator(`[data-plan-row='${key}/P1']`)`` contains the plan's review badge.
- **Proof.** Screenshot the plan in edit mode, rendered with comment highlights, the History tab and the issue timeline. Attach the plan's stored body and revision from `window.ph.reactorClient` or the Switchboard.

## Gotchas

- The Plans section shows to members with no plans, as an empty state; guests see no section until a plan exists. Scope `t("plan.new")` to the section: the plan page has its own controls.
- The body textbox name `t("plan.body.label")` is also `Plan`, and `t("plan.title.label")` contains it. Use `exact: true`.
- A new plan shows a temporary ref `<KEY>/P·<4 chars>` until the Switchboard numbers it. Wait for `/P1`, not just for the page.
- Wait for `[data-unsaved]` to have count 0 before clicking Done or counting revisions, as the repo's tests do.
- In the side panel, a Plans row opens a read-only preview with Open. On the issue page, it opens the plan. Drive plans from `/<slug>/issue/<KEY>`.
- A selection needs a `mouseup` on the block to show `[data-plan-comment-selection]`. Setting the selection alone shows nothing.
- The code block's comment button appears only while the block is hovered.
- Copy-menu items write to the clipboard. Grant clipboard permissions on the context, or the copy fails.
- Timeline rows for one plan's edits and restores merge into one `changed the plan` row. Expand it before asserting the individual events.
- The tests run in serial order on one plan. A later step's revision counts assume the earlier steps ran.
- `t("plan.askAgent")` only copies a prompt for an agent and shows the `t("common.copied")` toast. It creates no plan. An agent creates plans through MCP (see [agents](./agents.md)).
