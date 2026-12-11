# Views

A project's page and All issues list issues in four layouts: a board with a column per status, a table, a timeline and a calendar. A user narrows a view with search and filters, saves it as a private or shared view, favorites it, finds any issue by key in the command palette, and edits a selection of issues at once from the bulk bar or the context menu.

## Sub-features

- `views-board` shows a column per status with counts, moves a card to another column, reorders within a column, and pans by dragging empty space.
- `views-all` merges a status across projects on All issues and refuses a drop into a status a project lacks.
- `views-table` switches to the table, groups from Display, sorts from a column header, and keeps each layout's settings.
- `views-timeline` drags a timeline bar to new dates and drops a calendar issue on another day.
- `views-search` narrows the view by text and clears on Escape.
- `views-palette` finds an issue by key, opens it, and runs layout commands.
- `views-filter` adds and removes a filter pill.
- `views-saved` saves a private view, shows unsaved edits without storing them, discards them, favorites the view and shares it.
- `views-bulk` selects issues and edits them from the bulk bar and the context menu.

## How to get to it (user POV)

- Open `/<slug>/<PROJECT>`, `/<slug>/all` (All issues), `/<slug>/my` (My issues) or a saved view at `/<slug>/<PROJECT>/view/<viewId>`.
- Press `1`, `2`, `3` or `4` for board, table, timeline or calendar, or use the `t("views.toolbar.layout")` radio group.
- Press `/` to focus the view search field.
- Press `F` or choose `t("views.toolbar.filter")` to open the filter menu. Choose `t("views.toolbar.display")` for grouping and empty groups.
- Press `⌘K` / `Ctrl+K`, or choose `t("header.search")` in the header, for the palette.
- `⌘`-click or `Ctrl`-click cards to select them. `⌘A` selects all loaded issues. Right-click a card for its context menu. Escape clears the selection.
- Choose `t("views.edit.saveAs")` after changing a view. Hover a view tab for its options button.

## Driving it with Playwright

Preconditions:

- Import `test` from `../../tests/e2e/desktop/views-world.js` instead of `fixture.js`. Its worker fixture `world` seeds workspace `acme` with projects `IY` (named `Issueyard`) and `OPS` (`Operations`, without `In Review`) from its `ISSUES` table, and its `page` is the page that seeded it.
- Every third issue of a status is High: `Todo item 01`, `04`, `07`, `10` and `13` among the Todo items.

- **Open the board.** Run `await openWorkspace(page, world, "/IY")`. `column(page, "Todo").getByText("14", { exact: true })` is visible.
- **Move a card.** Run `await drag(page, card(page, "Todo item 01"), column(page, "In Progress"))`. The card is in `In Progress`, and `page.getByText(/ to In Progress$/)` confirms the move.
- **Reorder.** Run `await drag(page, card(page, "Todo item 04"), card(page, "Todo item 02"), "top")`. Poll `column(page, "Todo").getByTestId("issue-card").allInnerTexts()` until `Todo item 04` comes first, then reload and poll again.
- **All issues.** Run `openWorkspace(page, world, "/all")`. `column(page, "In Review")` has count 1. Dragging `Upgrade Node` onto it shows `t("views.drop.missingStatus", { project: "OPS", status: "In Review" })`, and the card stays in `In Progress`.
- **Table.** Press `2`. `page.getByTestId("issue-table")` is visible. Click `t("views.toolbar.display")`, run `page.getByLabel(t("views.display.group"), { exact: true }).selectOption("priority")`, and press Escape. `page.getByTestId("table-group").filter({ hasText: t("priority.HIGH") })` is visible.
- **Sort.** Click the button in `page.getByRole("columnheader").filter({ hasText: t("views.property.title") })`, then the menu item `t("views.table.sortDesc")`. Poll the `issue-row` texts until the High Todo items read 13, 10, 07, 04, 01. Press `1`, then `2`. The priority grouping is still there.
- **Timeline.** Give an issue a start and due date first (see Gotchas). Press `3`. Drag `page.getByTestId("timeline-item-<issueId>")` 96 px right with `page.mouse`. The button `t("views.timeline.bar", { key, title, range: formatRange(start, due) })` shows the new range. Import `formatRange` from `../../ui/strings/index.js`.
- **Calendar.** Press `4`. Run `page.getByTestId("calendar-issue-<issueId>").dragTo(page.getByTestId("calendar-day-<YYYY-MM-DD>"))`. The issue is inside the new day.
- **Search.** Press `/` and type `label sync` with `page.keyboard.type`. `card(page, "Fix label sync")` is visible and `card(page, "Polish the board cards")` has count 0. Escape restores it.
- **Palette.** Read the key from `card(page, "Fix label sync").getAttribute("data-issue")`. Press `ControlOrMeta+k`, fill `page.getByRole("dialog", { name: t("palette.title") }).getByRole("combobox")` with the lowercase key, and click the first option. The URL gets `?issue=<key>`. Choosing the option `t("palette.cmd.table")` shows the table.
- **Filter.** Press `f`, pick the option `t("views.field.priority")`, then `t("priority.HIGH")`. `page.getByTestId("filter-pill")` has count 1 and `Todo item 02` is hidden.
- **Save a view.** Click `t("views.edit.saveAs")`, fill `t("views.save.name")` (exact) with `Hot`, check that `t("views.save.shared")` is unchecked, and click `t("views.save.create")`. The URL matches `/acme/IY/view/<viewId>`, and `page.getByRole("tab").filter({ hasText: "Hot" }).getByLabel(t("views.tabs.private"))` is visible.
- **Unsaved edits.** Remove the pill with `t("views.filter.remove", { field: t("views.field.priority") })`. The tab's `getByTestId("unsaved-dot")` appears, and the stored view's `filters`, read through `window.ph.reactorClient.get(viewId)`, are unchanged. `t("views.edit.discard")` restores the filter and removes the dot.
- **Favorite and share.** Hover the tab and click `t("views.tabs.menu", { name: "Hot" })`. Choose `t("views.tabs.favorite")`. After expanding `t("sidebar.expandProject", { name: "Issueyard" })`, the sidebar has the link `Hot`. Choose `t("views.tabs.share")`. The private label disappears.
- **Bulk edit.** `ControlOrMeta`-click three cards. `page.getByTestId("bulk-bar")` contains `t("views.bulk.count", { count: 3 })`. Click `t("views.menu.priority")` in the bar, then `t("priority.URGENT")`. `t("views.bulk.updated", { done: 3, total: 3 })` appears and each card has `[data-priority=URGENT]`. Right-click a selected card and choose `t("views.menu.status")` → `Done`. All three are in `Done`. Escape removes the bar.
- **Proof.** Screenshot the board before and after each drag, the grouped table, the filtered view and the bulk bar. Attach stored `sortKey`, `filters` or dates from `window.ph.reactorClient.get(id)` or the Switchboard.

## Gotchas

- The `views-world.js` world is shared by every test in the worker. Put a moved card back, or assert on cards no other step touches.
- Seeding the world creates and numbers 34 issues one at a time. Expect it to take most of a minute.
- `openWorkspace` waits for a sidebar entry named `Issueyard`. It works only with the `views-world.js` world, not a custom `seedWorld` spec.
- Drag with `drag()`. It moves past the 6 px activation distance and centers the target first, because a column at the viewport's edge autoscrolls the board and drops the card one column over.
- Single-key shortcuts fire only with focus outside text fields and no menu or dialog open. Blur first if a field has focus.
- An earlier step may have left the table open. Wait for the `t("views.toolbar.layout")` radio group before pressing a layout key.
- Sorting and searching re-query the index after the input. Poll the row order instead of reading it once.
- Seeded issues have no dates. Set them on the issue first, through the panel's due-date picker or a `SET_DATES` action executed on the Switchboard as in `tests/e2e/desktop/views-timeline.e2e.ts`. Then poll the Switchboard until the dates land and reload with `toPass`.
- The view tab's options button is hidden until the pointer is over the tab. Hover before clicking it.
- A row click on the property area opens a picker. Click the row's title text to open the panel.
