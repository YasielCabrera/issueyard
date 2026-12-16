# Issues

A member creates an issue from the new-issue dialog, and the workspace's Switchboard gives it the next key in its project, such as `IY-1`. The issue opens in a 720 px side panel over the current view or as a full page, where every field can be edited, an edit can be undone, sub-issues, relations, links, comments, replies, reactions and attachments can be added, and the issue can be archived, moved to another project or deleted.

## Sub-features

- `issue-new` creates an issue from the dialog with a title and Enter.
- `issue-number` shows the allocated key in the created toast, in creation order per project.
- `issue-panel` opens the panel from `?issue=<KEY>`, closes it on Escape, and expands it to the full page.
- `issue-edit` edits title, status, priority, assignees, labels, description and due date, each recorded in the activity timeline.
- `issue-undo` restores the previous value of the user's last edit with `⌘Z`.
- `issue-links` adds a sub-issue, a relation and a web link.
- `issue-comments` posts a comment, a reply and a reaction.
- `issue-attach` attaches a file or a pasted image, shows upload progress, previews images, HTML pages and text files in the viewer, and removes it with a warning.
- `issue-archive-move` archives and restores, and moves an issue with its sub-issues to another project.
- `issue-delete` deletes an issue, frees its children, drops relations to it, and marks its key as deleted.

## How to get to it (user POV)

- Choose `t("header.newIssue")` in the header, press `N` outside text fields, or press `⌘⌥K` / `Ctrl+Alt+K` anywhere.
- Open any workspace route with `?newIssue=1`.
- Choose `t("palette.cmd.newIssue")` in the command palette (`⌘K`).
- Choose a board column's `t("views.board.newIssue")` button, which presets that status.
- Choose `t("issue.add.subIssue")` → `t("issue.subIssues.create")`, or the Relations heading's `t("issue.add.relation")` button → `t("issue.relation.createRelated")`, on an open issue. Relations and Links sit in the sidebar on the wide page and in one box after Plans in the panel.
- Open `/<slug>/<PROJECT>?issue=<KEY>` for the panel, or `/<slug>/issue/<KEY>` for the full page. A card or row click opens the panel.

## Driving it with Playwright

Preconditions:

- `seedWorld(page, desktop, { name: "Acme", slug: "acme", projects: [{ key: "IY", name: "Tracker", labels: ["bug"] }, { key: "OPS", name: "Operations" }] })` has resolved on the file's single page.
- `const panel = page.locator("[data-slot=issue-panel]")`.

- **Create.** Run `await page.goto("/acme/IY")`, `await openNewIssue(page)` and `await newIssue(page, "Fix login redirect")`. The dialog `page.getByRole("dialog", { name: t("issue.new.title") })` closes.
- **Number.** `page.locator("[data-created-toast]").last().locator("[data-issue-key^=IY-]")` gets `data-issue-key` matching `/^IY-\d+$/`. The first issue of a fresh project is `IY-1`. Choosing `t("issue.new.open")` in the toast puts `?issue=IY-1` in the URL.
- **Panel.** Run `await page.goto("/acme/IY?issue=IY-1")`. `panel.getByLabel(t("issue.title"), { exact: true })` has the title. Its width polls to `720`. `page.locator("body").press("Escape")` removes the panel and `issue=` from the URL.
- **Full page.** In the panel, click `t("issue.expand")`. The URL matches `/\/issue\/IY-/` and `page.locator("[data-slot=issue-properties]")` is visible.
- **Edit fields.** Fill the title and press Enter. Run `await pick(page, panel, t("issue.property.status"), "In Progress")`, `pick(page, panel, t("issue.property.priority"), t("priority.high"))`, `pick(page, panel, t("issue.property.assignees"), t("issue.assignee.me"), true)` and `pick(page, panel, t("issue.property.labels"), "bug", true)`. Fill `panel.getByRole("textbox", { name: t("issue.description.label") })` and blur it. `panel.getByRole("region", { name: t("issue.activity.title") })` contains `t("issue.activity.moved", { from: "Todo", to: "In Progress" })` and `t("issue.activity.description")`.
- **Due date.** Click `t("issue.property.add")`, then the menu item `t("issue.property.dueDate")`, then the `t("issue.property.dueDate")` button (exact) and `t("issue.date.inTwoWeeks")`.
- **Undo.** Pick `t("priority.urgent")` and wait for `page.getByText(t("issue.toast.priority", { priority: t("priority.urgent") }))`. Press `ControlOrMeta+z`. The `t("issue.property.priority")` button (exact) contains `t("priority.high")`.
- **Sub-issue.** Click `t("issue.add.subIssue")`, the menu item `t("issue.subIssues.create")`, and run `newIssue(page, "Write the redirect test")`. The dialog shows `t("issue.new.subIssueOf", { key: "IY-1" })`. The region `t("issue.section.subIssues")` gets a `[data-issue-row=IY-2]`.
- **Relation.** In the region `t("issue.section.relations")`, click `t("issue.add.relation")` and the menu item `t("issue.relation.add")`. In that dialog, open the combobox `t("issue.relation.kind")`, pick `t("issue.relation.relates")`, click `t("issue.relation.chooseIssue")` and pick the option `/IY-2/`. The region `t("issue.section.relations")` contains `IY-2`.
- **Link.** In the region `t("issue.section.links")`, click `t("issue.add.link")` (exact), fill the textbox `t("issue.link.input")` in the dialog `t("issue.link.add")` with `https://github.com/acme/api/pull/30`, and click `t("issue.link.submit")`. The region `t("issue.section.links")` contains `acme/api#30`.
- **Comment, reply, reaction.** Fill `panel.getByLabel(t("issue.comment.label"), { exact: true }).last()` and press `ControlOrMeta+Enter`. The activity's `[data-comment]` shows the text. Click its `t("issue.comment.reply")`, fill the first composer, and click the last `t("issue.comment.reply")`. Click `t("issue.reaction.add")` and `t("issue.reaction.react", { emoji: "👍" })`. The chip `t("issue.reaction.chip", { emoji: "👍", count: 1 })` is visible.
- **Attach a file.** Run `panel.getByLabel(t("issue.add.attach")).setInputFiles({ name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("notes") })`. The region `t("issue.section.attachments")` holds `[data-attachment='notes.txt']` and no `t("issue.attachment.failed")`.
- **Paste an image.** Click the description textbox and dispatch a `ClipboardEvent("paste")` holding a PNG `File` named `bug.png`. The editor's value matches `/!\[bug\.png\]\(/`, and `[data-attachment='bug.png']` shows `t("issue.attachment.uploading", { percent: 0 })` until the upload ends. After blurring, click `t("issue.description.preview")`. The `img` named `bug.png` gets `naturalWidth` above `0`.
- **Preview a text file.** Attach a `.md`, a `.ts` and a `.log`. `[data-text-thumbnail='<name>']` holds the file's first lines. Click the button `t("issue.attachment.view", { name })`: the dialog's `[data-text-view='<name>']` shows Markdown headings, `.iy-token` spans for code, or the text as it is, and ArrowRight steps to the next file.
- **Remove an attachment.** Click `t("issue.attachment.remove", { name: "bug.png" })`. The dialog `t("issue.attachment.removeTitle")` contains `t("issue.attachment.removeBody", { name: "bug.png" })`. Click `t("issue.attachment.removeConfirm")`. The description shows `t("issue.attachment.removed")`.
- **Archive and move.** Click `t("issue.menu")` and `t("issue.archive")`. `panel.getByText(/Archived on/)` appears and `t("issue.restore")` clears it. Choose `t("issue.menu")` → `t("issue.move.open")`, open the combobox `t("issue.move.target")`, pick `/OPS/`, and click `t("issue.move.submit")`. The panel header gets `[data-issue-key^='OPS-']`. `page.goto("/acme/issue/IY-1")` redirects to `/acme/issue/OPS-<n>`.
- **Delete.** Choose `t("issue.menu")` → `t("issue.delete.open")`. The dialog `t("issue.delete.title", { key })` contains `t("issue.delete.children")` and `t("issue.delete.relations")`. Click `t("issue.delete.submit")`. Reopening `?issue=<key>` shows `t("issue.deleted", { key })`. The child's activity contains `t("issue.activity.cleared", { field: t("issue.property.parent").toLowerCase() })`.
- **Proof.** Screenshot the dialog, the toast, the edited panel and the deleted state. Attach the issue's operation types from `window.ph.reactorClient.getOperations(id)` and the Switchboard's `document(identifier:)` state.

## Gotchas

- Match `t("header.newIssue")` with `exact: true`. A board column's `t("views.board.newIssue")` shares its start.
- Create from a project page with no panel open. An open panel covers the header's New issue.
- The key is allocated on the Switchboard. Wait for `data-issue-key` to match `/^IY-\d+$/` before using it, because it is not known when the dialog closes.
- The panel slides in. Poll its width rather than reading it once.
- `⌘Z` before the edit's toast appears undoes the edit before it. Wait for `t("issue.toast.priority", ...)` first.
- `⌘Z` works only with focus outside text fields. Blur the description before pressing it.
- The paste proof holds uploads with `page.context().route("**/attachments/reservations/*", ...)` on `PUT`. Call `unroute` afterward, or later uploads hang.
- The preview shares its box with the `t("issue.description.write")` toggle, and the attachments section has a thumbnail with the same image name. Scope the image to the description.
- A moved issue opens under its new key once the Switchboard numbers it. Wait for `[data-issue-key^=OPS-]` before navigating by the old key.
- Delete is not offered on an issue linked to GitHub. Prove deletion on an issue created in the journey.
- Build activity assertions from `t()` with the same parameters. Hard-coded English drifts from the strings.
