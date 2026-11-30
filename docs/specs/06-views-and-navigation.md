# Views and navigation

This spec covers where tickets are listed and how people move around them: workspace and project views, the four layouts, saved views, the filter and display schemas stored in `view.filters` and `view.display`, the index subgraph queries behind every list, drag and drop, bulk edit, context menus, search, the command palette, keyboard shortcuts, how a ticket opens, empty and loading states, and performance budgets. Ticket behavior is in [05-tickets.md](05-tickets.md). Routes and the app shell are in [12-design-system.md](12-design-system.md).

## Where tickets are listed

Every list is a **view**: a scope, a layout, a filter set and display settings. Fixed views have no document; saved views are `ticket-landia/view` documents ([03](03-domain-model.md#view-ticket-landiaview-and-dashboard-ticket-landiadashboard)).

### Workspace views

These span every project the viewer can read, excluding archived projects. In the sidebar they sit above the project list.

| View | Tabs and fixed filter | Default layout and display |
|---|---|---|
| All tickets | One tab, no fixed filter | Board, grouped by status, manual order |
| My tickets | **Assigned to me**: `assignee is [me]`. **Created by me**: `creator is [me]` (includes tickets my agents created). **Agent working for me**: `agent is [mine]`. | Table, grouped by status, ordered by Updated newest first; `COMPLETED` and `CANCELED` groups collapsed |

In workspace scope, statuses of different projects merge into one group when their category and lowercased name match. The merge key is `"<CATEGORY>:<lowercased name>"`, for example `"STARTED:in review"`. A merged group takes its name and color from the status with the lowest position, and groups are ordered by category, then by lowest position. Tickets show their project through the key prefix.

### Project views

A project's main page is its ticket list. The tab row starts with the fixed **All** tab (every non-archived ticket of the project; default Board grouped by status), followed by saved views. Workspace-scoped saved views appear as extra tabs on All tickets.

### View toolbar

Second header row: tabs on the left; on the right a search field, Filter (`F`), Display, and the layout switcher (`1`–`4`). Active filters render as removable pills in a row below, with an "All / Any" match select once there are two or more conditions, and "Clear". The Filter menu is a searchable list: pick a field, then values; the condition is added with the field's default operator. Clicking a pill's operator or values edits them.

## Layouts

All four layouts are v1 and work in both scopes. Each saved view stores its active layout in `view.layout`; `view.display` keeps separate settings per layout, so switching layout and back restores the earlier settings.

### Board

- Columns are the groups of `group` (a board always groups; `none` isn't offered). Column width 348 px, as in It's a Plan.
- Column header: status icon or group value, name, count, estimate sum (when estimates are on), `+` (new ticket with that value, [05](05-tickets.md#prefill)), and a menu: Collapse, Hide, Select all.
- A collapsed column becomes a 40 px vertical strip showing name and count. Hidden columns are listed under a "Hidden columns" button at the end of the board. Both are stored in the layout's `collapsedGroups` and `hiddenGroups`.
- `subGroup` adds **swimlanes**: one lane per sub-group value, each with the same columns. A lane header shows the value and count and can collapse. Each lane-column cell shows its first 20 cards, then "Show N more".
- Cards show the properties in `properties` ([Display schema](#display-schema)). Blocked tickets get the rose tint; overdue due dates are red; selected cards the blue tint ([12](12-design-system.md)).
- With `subTickets.nested`, a card lists its children under the title with a progress bar; `subTickets.collapsed` starts that list folded. With `showRelations`, a card lists its blocking and duplicate relations as small rows.

### Table

- Virtualized rows of 40 px with a sticky header. The title column (status icon, key, title) is at least 220 px and takes the remaining width. Other columns follow `properties` in order and are resizable from 56 to 800 px (`columnWidths`).
- Group section headers are sticky and show value, count and estimate sum, and collapse. `subGroup` adds sub-sections. `group: none` gives one flat list.
- Cells edit inline: clicking a status, priority, assignee, label, estimate, date, cycle or initiative cell opens the same picker as the detail view.
- Each section ends with a quick-add row: type a title and press Enter to create a ticket with that section's group values plus the [filter prefill](05-tickets.md#prefill), without opening the dialog.
- A column header menu offers "Sort ascending" and "Sort descending", which set `ordering` for the view (as an unsaved change on saved views).
- With `subTickets.nested`, parents get an expand chevron and children render as indented rows. With `showRelations`, relations render as sub-rows.
- A checkbox column supports selection for [bulk edit](#selection-and-bulk-edit).

### Timeline

- A sticky label column (key and title, plus optional property columns from `properties`) and a day track. Scale `week`, `month` or `quarter` gives 32, 12 or 5 px per day. Row heights: ticket 36, group 32, sub-group 28 px. Weekends are shaded; a line marks today; "Today" scrolls to it. The view opens scrolled to today.
- A ticket with both dates draws a bar from start to due in its status color. A ticket with one date draws a diamond on that date.
- Drag a bar to move both dates by the same number of days; drag an edge to change one date; drag a diamond to move its date. Each drag dispatches one `SET_DATES`. An edge can't cross the other edge.
- Tickets with neither date sit at the end of each group in a folded "N without dates" row. Expanded, each row has an empty track; dragging across it sets both dates.
- `group` and `subGroup` give two grouping levels. Dragging a row into another group changes the group field, as on the board.

### Calendar

- Modes: `month` (month grid), `byDay` (1–7 day columns) and `byWeek` (1–4 week columns, each split into day sections when `splitByDay` is on). `weekStart` sets the first day of the week.
- Tickets are placed on `dateField` (`dueDate` or `startDate`). A month cell shows up to 3 tickets, then "+N more", which opens a popover with the rest. Within a day, tickets are ordered by priority, then key.
- Hovering a day shows `+`: the new-ticket dialog opens with that date in `dateField`.
- The **Unscheduled** panel at the start edge lists tickets with no value in `dateField`. It collapses (`showUnscheduled`).
- Dragging a ticket to another day sets `dateField`; if the ticket has the other date too, both shift by the same number of days, keeping its duration. Dragging from Unscheduled to a day sets the date. Dragging onto Unscheduled clears `dateField` only. Each drop is one `SET_DATES`.

## Saved views

- **Tabs**: after the fixed tab come the saved views of that scope: shared views and the viewer's own private views. Each person can reorder and hide tabs; that order and hidden list are stored per user in `user_preferences` (`viewTabs:<scope>`). New shared views go to the end by `view.position`.
- **Create**: "+" at the end of the tab row saves the current filters, layout and display as a new view, asking for a name, an icon from a fixed set, and "Share with the workspace" (off by default, which makes it private).
- **Unsaved changes stay local.** Changing filters, display or layout on a saved view stores an overlay in the browser, keyed by view id, and never writes to the view document. The tab shows a dot, and an edit bar appears: "Unsaved changes · Save · Save as new view · Discard". Save writes the overlay into the document; only people who can write the view see Save. On fixed tabs (All, All tickets, My tickets) changes persist locally with no Save button, plus "Save as new view".
- **Overlay rules**: the effective filter is the saved set AND the overlay set, each with its own match mode. Display overlay values replace saved values key by key.
- **Shared or private**: shared views can be edited by members and above; a private view only by its owner. A private view's name and filters still sync to everyone who can read the drive ([03](03-domain-model.md#view-ticket-landiaview-and-dashboard-ticket-landiadashboard)), and the share dialog says so. "Make shared" is one-way; to get a private copy, duplicate it as private.
- **Tab menu**: Rename, Change icon, Duplicate, Make shared (private views), Favorite, Hide, Delete (with confirmation).
- **Favorites** are per user (`user_preferences` key `favorites`) and appear in the sidebar under their project, or under the workspace views for workspace-scoped views.
- **Remote edits**: when someone else saves a view the viewer has open, it updates in place if the viewer has no overlay. With an overlay, the edit bar shows "Alice changed this view · Reload". Reload drops the overlay.
- **Guests** use filters and display locally but can't create, save or delete views.
- **URL**: in v1 a view's URL carries only its route and view id, plus `?ticket=` ([Ticket open mode](#ticket-open-mode)) and `?newTicket=1` ([05](05-tickets.md#prefill)). Filters, layout and display are not URL parameters ([Later](#later)).

The view operations are `SET_VIEW_NAME`, `SET_VIEW_ICON`, `SET_VIEW_LAYOUT`, `SET_VIEW_FILTERS`, `SET_VIEW_DISPLAY`, `SET_VIEW_POSITION` and `SHARE_VIEW` ([03](03-domain-model.md#view-ticket-landiaview-and-dashboard-ticket-landiadashboard)).

## Filter schema

`view.filters` holds one filter set. The same JSON is the `filters` argument of the [index queries](#index-queries) and is matched client-side for [local overlays](#live-refresh), from one shared definition.

```json
{
  "version": 1,
  "match": "all",
  "conditions": [
    { "id": "c1", "field": "statusCategory", "op": "is_not", "values": ["COMPLETED", "CANCELED"] },
    { "id": "c2", "field": "assignee", "op": "is", "values": ["me", null] },
    { "id": "c3", "field": "dueDate", "op": "before", "values": ["today+7"] }
  ]
}
```

`match` is `"all"` or `"any"`. `id` is a client-generated key for the condition, unique within the set.

| Field | Kind | Values | Available |
|---|---|---|---|
| `project` | set | Project PHID | Workspace scope |
| `status` | set | Project scope: status id. Workspace scope: merge key `"STARTED:in review"` | Always |
| `statusCategory` | set | `BACKLOG`, `UNSTARTED`, `STARTED`, `COMPLETED`, `CANCELED` | Always |
| `priority` | set | `URGENT`, `HIGH`, `MEDIUM`, `LOW`, `NONE` | Always |
| `assignee` | set | Address, `"gh:<login>"`, `"me"`, `null` (no assignee) | Always |
| `agent` | set | Agent `OID`, `"mine"` (any agent acting for the viewer), `null` | Always |
| `creator` | set | Address, `"me"`, `"agent"` (created by any agent), `"github"` (imported) | Always |
| `labels` | set | Project scope: label id. Workspace scope: `"name:<lowercased name>"`. `null` = no labels | Always |
| `cycle` | set | Project scope: cycle id. Both scopes: `"status:active"` (the active cycle of the ticket's project), `"status:upcoming"` (an upcoming cycle of the ticket's project), `null` (no cycle). See [09](09-planning.md#cycles-on-tickets-and-in-views). | Cycles on |
| `initiative` | set | Initiative PHID; `"status:ACTIVE"`, `"status:PLANNED"`, `"status:PROPOSED"` (any initiative in that status); `null` (no initiative). See [09](09-planning.md#tickets-and-projects). | Initiatives on |
| `parent` | set | Ticket PHID, `null` (top-level tickets only) | Sub-tickets on |
| `blocked` | boolean | `true`, `false` | Always |
| `source` | set | `NATIVE`, `GITHUB` | Always |
| `githubRepo` | set | `"owner/name"`, lowercase | Always |
| `githubState` | set | `OPEN`, `CLOSED` | Always |
| `syncConflict` | boolean | `true`, `false` | Always |
| `link` | set | `PULL_REQUEST`, `BRANCH`, `ISSUE`, `THREAD`, `URL`: has a link of that kind | Always |
| `prState` | set | `open`, `draft`, `merged`, `closed`: has a linked PR in that state | Always |
| `plan` | set | `none`, `DRAFT`, `READY`: has an active plan in that review status | Always |
| `estimate` | number | Number | Estimates on |
| `startDate`, `dueDate`, `created`, `updated` | date | `"YYYY-MM-DD"`, `"today"`, `"today+N"`, `"today-N"` (days) | Always |
| `title` | text | String | Always |

| Kind | Operators |
|---|---|
| set | `is`, `is_not` |
| boolean | `is` |
| number | `is`, `is_not`, `gte`, `lte`, `is_set`, `is_not_set` |
| date | `before`, `after`, `on`, `is_set`, `is_not_set` |
| text | `contains`, `not_contains` |

Semantics:

- Values in one condition are OR-ed. `is` matches a ticket with any of the values; `is_not` matches a ticket with none of them. For multi-valued fields (`assignee`, `labels`, `link`, `prState`), "has" means at least one.
- `null` stands for "no value" and can be combined with other values ("Assignee is me or nobody"). `is_not` without `null` keeps tickets that have no value ("Assignee is not Bob" includes unassigned tickets).
- `me` matches the viewer's address and the viewer's mapped GitHub login. `mine` matches agents whose `onBehalfOf` is the viewer and that aren't revoked.
- `before` and `after` are exclusive; `on` is equality. Relative dates resolve against the viewer's local date, sent with every query as `today`. `created` and `updated` compare the date in the viewer's time zone.
- `contains` is a case-insensitive substring match.
- A condition whose operator needs values but has none is ignored, so a half-built condition never hides everything. `"any"` with fewer than two effective conditions behaves as `"all"`.
- Conditions on fields of a disabled feature are ignored and shown greyed in the filter bar.
- On read, unknown fields or operators are dropped and the filter bar says "1 filter couldn't be read". Values naming deleted items stay and render as "Deleted label" (or status, cycle…) with a remove button.
- Archived tickets are controlled by `display.showArchived`, not by filters.

## Display schema

`view.display` holds shared keys and one object per layout. Missing keys take the defaults below; unknown keys and invalid values are ignored and replaced by defaults when read. An incompatible change raises `version`, and the client upgrades older objects when it reads them.

```json
{
  "version": 1,
  "showArchived": false,
  "weekStart": 1,
  "board": {
    "group": "status", "subGroup": "none",
    "ordering": { "field": "manual", "direction": "asc" },
    "showEmptyGroups": true,
    "subTickets": { "separate": true, "nested": false, "collapsed": false },
    "showRelations": false,
    "properties": ["key", "source", "priority", "labels", "dueDate", "assignees", "agent", "subTicketProgress", "pullRequests", "statusAge"],
    "collapsedGroups": [], "hiddenGroups": []
  },
  "table": {
    "group": "status", "subGroup": "none",
    "ordering": { "field": "manual", "direction": "asc" },
    "showEmptyGroups": false,
    "subTickets": { "separate": true, "nested": false, "collapsed": false },
    "showRelations": false,
    "properties": ["priority", "labels", "assignees", "dueDate", "updated"],
    "columnWidths": {}, "collapsedGroups": []
  },
  "timeline": {
    "group": "none", "subGroup": "none",
    "ordering": { "field": "startDate", "direction": "asc" },
    "showEmptyGroups": false,
    "subTickets": { "separate": true, "nested": false, "collapsed": false },
    "showRelations": false,
    "properties": [], "columnWidths": {}, "collapsedGroups": [],
    "scale": "week"
  },
  "calendar": {
    "mode": "month", "dateField": "dueDate",
    "days": 7, "weeks": 2, "splitByDay": true, "showUnscheduled": true
  }
}
```

| Key | Values |
|---|---|
| `showArchived` | Include archived tickets. Default `false`. |
| `weekStart` | `0` Sunday, `1` Monday, `6` Saturday. Default from the browser locale. |
| `group`, `subGroup` | `none`, `status`, `project` (workspace scope), `assignee`, `agent`, `priority`, `cycle`, `initiative`. The board doesn't offer `none` for `group`. `subGroup` never equals `group`; if it does on read, it becomes `none`. A ticket with several assignees appears in each assignee's group. |
| `ordering.field` | `manual` (by `sortKey`), `key` (number), `title`, `status` (category, then position), `priority`, `assignee` (first assignee's display name), `estimate`, `startDate`, `dueDate`, `created`, `updated`. Empty values sort last in both directions; ties break by key number. |
| `ordering.direction` | `asc`, `desc` |
| `showEmptyGroups` | Show groups with no tickets: every status, every member who can read the project, every priority, every current and upcoming cycle. |
| `subTickets.separate` | Sub-tickets get their own card or row. |
| `subTickets.nested` | Sub-tickets are listed inside their parent's card or row. |
| `subTickets.collapsed` | Nested lists start folded, showing count and progress. |
| `showRelations` | List relations inside cards or as sub-rows. |
| `properties` | Board: card properties (rendered in a fixed order). Table and timeline: columns, in the stored order. Keys: `key`, `project`, `status`, `priority`, `assignees`, `agent`, `labels`, `estimate`, `startDate`, `dueDate`, `cycle`, `initiative`, `subTicketProgress`, `pullRequests`, `plans`, `comments`, `source`, `created`, `updated`, `statusAge`. Keys for disabled features are skipped. |
| `collapsedGroups`, `hiddenGroups` | Group keys (below). Hiding applies to board columns only. |
| `columnWidths` | Property key → width in px, 56–800. The title column is `title`. |
| `scale` | `week`, `month`, `quarter` |
| `mode` | `month`, `byDay`, `byWeek` |
| `dateField` | `dueDate`, `startDate` |
| `days`, `weeks` | 1–7 days for `byDay`; 1–4 weeks for `byWeek` |
| `splitByDay`, `showUnscheduled` | Booleans |

Group keys are namespaced by field so a key saved under one grouping never matches another: `status:<id or merge key>`, `project:<PHID>`, `assignee:<address>`, `assignee:gh:<login>`, `assignee:none`, `agent:<OID>`, `agent:none`, `priority:<VALUE>`, `cycle:<id>`, `cycle:none`, `initiative:<PHID>`, `initiative:none`. "No value" groups are ordered last.

The Display popover shows the controls of the active layout and "Reset to default".

## Index queries

Lists never load ticket documents. Every list, count and search goes to the index subgraph ([architecture](02-architecture.md#read-path)), which resolves the caller's address from the request and limits every result to projects the caller can read. The filter-to-SQL builder and the client-side matcher are generated from one schema package, with tests that run the same cases through both.

### Contract

```graphql
input TicketQuery {
  workspaceId: PHID!
  projectId: PHID                  # null = workspace scope
  filters: [JSONObject!]!          # filter sets AND-ed together: saved, then overlay
  search: String                   # full-text, from the view's search field
  includeArchived: Boolean!
  group: String                    # display group field
  subGroup: String
  ordering: Ordering!
  subTickets: SubTicketRows!       # ALL | TOP_LEVEL (when subTickets.separate is false)
  dateWindow: DateWindow           # { field: DUE | START | SPAN, from: Date, to: Date }
  today: Date!
  timeZone: String!
}

type Query {
  ticketGroups(query: TicketQuery!, firstPerGroup: Int = 0): [TicketGroup!]!
  listTickets(query: TicketQuery!, groupKey: String, subGroupKey: String, first: Int = 50, after: String): TicketPage!
  listTicketIds(query: TicketQuery!, limit: Int = 5000): [PHID!]!
  ticketsByIds(ids: [PHID!]!): [TicketRow!]!
  searchTickets(workspaceId: PHID!, text: String!, projectId: PHID, includeArchived: Boolean = false, first: Int = 20): [SearchHit!]!
  resolveRef(workspaceId: PHID!, ref: String!): RefResult!
  indexChanges(workspaceId: PHID!, after: String): ChangeBatch!
}
```

- `TicketGroup`: `key`, `subKey`, `count`, `estimateSum`, and `firstPage` when `firstPerGroup` > 0.
- `TicketPage`: `rows`, `endCursor`, `hasMore`. Cursors are opaque keyset cursors over (group order, sub-group order, ordering value, key number), so pages stay stable while rows change.
- `TicketRow`: id, key, number, project id, title, status id and category, priority, `sortKey`, assignees, agent id, label ids, estimate, start and due dates, cycle id, initiative id, parent id, child count and child done count, `blocked`, source, GitHub repo, number and state, `hasConflict`, linked PR states, plan counts by review status, comment count, created at and by, updated at, time entered the current status, archived at, and `headOperationIndex` ([03](03-domain-model.md#index-tables)).
- `blocked`, child counts and PR states are computed at query time from `ticket_relations`, `tickets.parent_id` and `ticket_links`.
- `SearchHit`: the row, a rank, the title with hits marked, and a snippet.
- `RefResult`: kind (`TICKET`, `PLAN`, `MOVED`, `DELETED`, `NOT_FOUND`), ticket id, plan id, and the current key. It accepts keys (case-insensitive, including `MOVED_OUT` numbers and legacy refs), provisional keys, plan keys, document ids, `owner/repo#n`, and GitHub issue and PR URLs. A key whose number is `DELETED` in `project.numbers` returns `DELETED` ([03](03-domain-model.md#identifiers-and-references)). A ticket the caller can't read returns `NOT_FOUND`.

### What each layout requests

| Layout | Requests |
|---|---|
| Board | `ticketGroups(query, firstPerGroup: 50)` returns every column (and lane) with its count and first page in one round trip. Scrolling a column near its end calls `listTickets(groupKey, after)`. |
| Table | `ticketGroups(query)` for section headers and counts, then `listTickets(first: 200)` across groups; the next page loads when the scroll passes 75%. Collapsed sections are skipped. |
| Timeline | `ticketGroups` for headers and undated counts, and `listTickets` with `dateWindow: SPAN` covering the visible range plus one screen on each side. Expanding "N without dates" pages those rows. |
| Calendar | `listTickets` with `dateWindow` on `dateField` for the visible days (pages of 500), and a separate paged `listTickets` (50) for the Unscheduled panel with `dateField is_not_set`. |
| Search field | Adds `search` to the same query; grouping and ordering stay. |

### Live refresh

- `indexChanges(after)` returns a new cursor and the ids of tickets, projects and views whose index rows changed; `reset: true` means the index was rebuilt. The client polls it every 1 s against a local Switchboard and every 3 s against a hosted one, only while the tab is visible. If the subgraph supports a GraphQL subscription on dev.17, it replaces polling ([13](13-open-questions.md)). The change feed is the `index_changes` table ([03](03-domain-model.md#index-tables)).
- Changes are coalesced for 250 ms. Then the client refetches `ticketsByIds` for changed tickets it has loaded, refetches group counts, and refetches the first page of any column whose count changed while scrolled to the top. `reset` refetches everything.
- **Local overlay**: the index updates only after the Switchboard processes an operation, so the user's own change would otherwise lag. The client tracks tickets the user changed in this session; for each, it builds a row from the local document and uses it while the document's operation index is ahead of the row's `headOperationIndex`. The overlay row is re-matched against the filters and regrouped on the client, so a card leaves a column the moment it stops matching. The overlay is dropped once the index catches up.
- During a drag, refreshes queue until the drop. Scroll position stays anchored on the first visible card.
- View documents (tabs, names, saved filters) update through the reactor's document subscription.

## Drag and drop

On the board, cards drag with the pointer after 6 px of movement (dnd-kit). Drag is off for guests and on screens narrower than 640 px.

- **Reorder within a column**: only when `ordering.field` is `manual`. The drop dispatches `SET_SORT_KEY` with a key between the two neighbours. In any other ordering no drop indicator appears in the source column and the cursor hint reads "Sorted by Priority".
- **Move across columns or lanes**: allowed in every ordering. The drop dispatches the operation for the group field, and for the sub-group field when the lane changes. In manual ordering the new `sortKey` goes between the drop neighbours; otherwise the card lands where the ordering puts it.

| Group field | Drop dispatches |
|---|---|
| `status` | `SET_STATUS {statusId, sortKey}`; in workspace scope the ticket's own project status with that merge key, refused with "OPS has no In Review status" if there is none |
| `priority` | `SET_PRIORITY` |
| `assignee` | `REMOVE_ASSIGNEE` for the source group's person (none for "No assignee") and `ADD_ASSIGNEE` for the target's (none for "No assignee") |
| `cycle` | `SET_CYCLE` |
| `initiative` | `SET_INITIATIVE` |
| `project`, `agent` | No drop (moving projects and setting agents are separate actions) |

- `sortKey` values are fractional-index strings generated between neighbours. Equal keys from concurrent moves tie-break by ticket id. Keys are never rebalanced. Because keys compare as plain strings, manual order also works in groupings other than status.
- Dragging a selection moves every selected ticket, keeping their order, with keys spaced between the neighbours.
- A move that would close or reopen GitHub issues shows the confirmation from [05](05-tickets.md#editing), listing the issues; Cancel puts the cards back.
- The local reactor applies the operation at once, so the card stays where it was dropped. If dispatch throws, the card returns and a toast explains why.
- After a drop, a toast shows "Moved TL-42 to Done · Undo" ([undo rules](05-tickets.md#undo)).
- Table rows drag between groups with the same rules, and within a group in manual ordering. Timeline and calendar drags are described in their layouts.

## Selection and bulk edit

- **Select**: `⌘`/`Ctrl`-click toggles a ticket, Shift-click selects the range in view order, `⌘A` selects all loaded tickets, a column's menu has "Select all", and the table has a checkbox column. When more tickets match than are loaded, the bar offers "Select all 2,340 matching", which calls `listTicketIds` (at most 5,000).
- **Bar**: floats at the bottom with the count and: Status, Priority, Assignees (add or remove), Labels (tri-state: on all, on some, on none), Cycle, Initiative, Due date, Estimate, Move to project, Archive or Restore, Delete, Copy IDs, and × to clear.
- **Dispatch**: one operation per ticket per change, 25 tickets at a time. Above 50 tickets a progress bar shows. In workspace scope, status and label choices are by name; tickets whose project lacks the chosen status or label are skipped and listed.
- **Result**: "Updated 48 of 50. 2 failed" with the reasons. One Undo covers the batch.
- Changes that close or reopen GitHub issues ask once for the whole batch, with the count. Delete follows the mixed-selection rule in [05](05-tickets.md#delete).
- Selection clears on Escape, layout change or view change. Tickets that leave the view are deselected.
- Guests can select only to Copy IDs. Timeline and calendar have no multi-select in v1.

## Context menu

Right-clicking a card or row, its "…" button, or Shift+F10 on the focused one opens: Open, Open full page, Open in new tab, Status ›, Priority ›, Assignees ›, Assign to me, Labels ›, Cycle ›, Initiative ›, Due date ›, Copy › (ID, link, title, branch name, agent prompt), Watch or Unwatch, Move to project…, Archive or Restore, and Delete… for native tickets or Stop tracking… for GitHub-linked ones. With a selection, the menu acts on all selected tickets and leaves out the single-ticket items (Open, Copy link, Copy branch name, Copy agent prompt). Guests see Open, Copy and Watch.

## Search

- **View search**: the toolbar field (`/` focuses it) narrows the current view by full text, keeping its grouping and ordering. It is part of the view's unsaved state and is never saved into `view.filters`. Input is debounced by 250 ms.
- **Index**: `tickets.search` is a `tsvector` with weights A for key and title, B for labels, C for description, D for comments (internal comments included, since everyone who can read the ticket can read them). It uses the `simple` configuration so text in any language matches the same way.
- **Query**: each word becomes a prefix term, all AND-ed; `"quoted words"` match as a phrase; `-word` excludes.
- **Ranking**: an exact key match first, then rank (`ts_rank_cd` with the weights), then most recently updated.
- **Refs**: a query that is a ticket key, provisional key, plan key, `owner/repo#n`, or a GitHub issue or PR URL goes through `resolveRef` first and its result shows at the top.
- **Snippets** mark hits in the title and in a description or comment excerpt, from `ticket_search_text` ([03](03-domain-model.md#index-tables)).

## Command palette

`⌘K` / `Ctrl+K` opens it from anywhere, including text fields. It is a 512 px dialog with an input and sectioned results, driven by ↑, ↓ and Enter; Escape closes it.

| Section | Contents | When |
|---|---|---|
| Ticket actions | Change status…, Set priority…, Assign to…, Assign to me, Add label…, Set due date…, Move to project…, Copy ID / link / branch name / agent prompt, Watch, Archive, Delete… | A ticket is open or tickets are selected |
| Tickets | Refs resolved by `resolveRef`, then up to 8 `searchTickets` results in the current scope | Input of 2+ characters, or a ref |
| Tickets in other projects | Up to 5 results from the rest of the workspace | Scope is This project |
| Views and projects | Views, project names and keys that match | Input present |
| Commands | New ticket, New view, New project (admins), Board / Table / Timeline / Calendar, Show archived, Toggle sidebar, Theme light / dark / system, Keyboard shortcuts | Always |
| Navigate | My tickets, All tickets, Inbox, Dashboards, Cycles, Initiatives, each project, settings sections | Always |
| Recent | The last 10 tickets opened (`user_preferences` key `recentTickets`) | Empty input |

- **Scope**: a chip in the input toggles "This project" and "All projects". It defaults to This project inside a project and All projects elsewhere. Tab toggles it while the input has focus.
- Actions with a "…" open a second list in place (for example the statuses); Backspace on an empty input goes back.
- Live results wait 150 ms after the last keystroke.
- Guests see Tickets, Views and projects, Navigate, Recent and the Copy actions.

## Keyboard shortcuts

The v1 set is fixed. It follows It's a Plan's `hotkeys.ts`, minus chat and agent-run keys, plus Vetra Code's `mod+alt+k` for a new ticket and Vetra Code's arrow-key list navigation. `⌘` on macOS is `Ctrl` elsewhere.

| Keys | Action | Active |
|---|---|---|
| `⌘K` | Command palette | Everywhere, including text fields |
| `⌘⌥K` | New ticket | Everywhere, including text fields |
| `N` | New ticket | Outside text fields |
| `⌘B` | Toggle sidebar | Outside text fields (in editors it is Bold) |
| `F` | Open the Filter menu | In a view |
| `/` | Focus the view search field | In a view |
| `1` `2` `3` `4` | Board, Table, Timeline, Calendar | In a view |
| `↑` `↓` | Move focus between cards or rows; with the side panel open, open the previous or next ticket | In a view |
| `←` `→` | Move focus between board columns | Board |
| `Enter` | Open the focused ticket | In a view |
| `⌘A` | Select all loaded tickets | Board, table |
| `⌘Z` | Undo the user's own last change ([05](05-tickets.md#undo)) | Outside text fields |
| `S` | Project settings | In a project, admins |
| `I` | New initiative | Initiatives on |
| `B` | New project | Admins |
| `?` | Keyboard shortcuts list | Outside text fields |
| `Esc` | Close the top palette, menu, dialog or panel; then clear the selection; on a full ticket page, go back to the view | Everywhere |
| `Enter` | Create the ticket (new-ticket title); commit the title (detail view) | That field |
| `⌘Enter` | Send the comment; create the ticket from the new-ticket dialog | Composer, dialog |

Rules that keep shortcuts clear of the browser's:

- Single-key shortcuts fire only with no `⌘`, `Ctrl` or `Alt` held (Shift only for `?`), with focus outside inputs, text areas, editors and selects, and with no menu or dialog open. So `⌘N`, `⌘F`, `⌘1`–`⌘9`, `⌘T` and `⌘W` always reach the browser.
- The modifier shortcuts are ones browsers let a page take: `Ctrl+K` (address-bar search in Chrome and Edge on Windows and Linux), `⌘B` / `Ctrl+B` (bookmarks in Firefox) and `⌘A` work when the page calls `preventDefault`.
- Known clash: in Firefox on macOS, `⌘⌥K` opens the Web Console and can't be taken by a page. There, `N` and the palette create tickets. On Windows layouts where `AltGr` (`Ctrl+Alt`) plus K types a character, `Ctrl+Alt+K` is ignored while focus is in a text field.
- In the desktop (Tauri) shell there are no browser shortcuts to avoid.

## Ticket open mode

- The user preference `ticket.openMode` is `panel` (default) or `page`, set in Account → Preferences.
- **Panel**: opening a ticket adds `?ticket=TL-42` to the current route; the view stays mounted underneath. Opening adds one history entry; switching to another ticket while the panel is open replaces it, so Back closes the panel instead of stepping through tickets. Closing removes the parameter.
- **Page**: navigates to the ticket route ([12](12-design-system.md)). Escape returns to the view it came from, or to the project's All tab.
- Middle-click and "Open in new tab" always open the full page in a new tab. `⌘`-click is selection, not open.
- `?ticket=` accepts current keys, moved keys (the URL is rewritten to the current key), provisional keys and document ids. A ticket that doesn't exist or that the viewer can't read shows the same "Ticket not found", so restricted tickets aren't revealed. A key whose number is `DELETED` shows "TL-42 was deleted".
- The panel reads the ticket from the local reactor ([architecture](02-architecture.md#read-path)), so it opens without waiting for the index.

## Empty and loading states

| State | Shown |
|---|---|
| Loading | Skeleton columns or rows, only if loading takes longer than 150 ms |
| Project has no tickets | "No tickets yet", with New ticket (`N`) and, for admins, "Connect a GitHub repository" to import issues |
| Filters match nothing | "No tickets match these filters", with Clear filters (and Discard changes on an unsaved saved view) |
| Search matches nothing | "No tickets match 'term'", with "Search all projects" when scoped to one project |
| My tickets tab empty | "Nothing assigned to you", "You haven't created tickets", or "No agent is working for you right now" |
| Timeline with no dated tickets | "Add start or due dates to see tickets here", with the undated rows below |
| Calendar month empty | The empty grid; the Unscheduled panel still lists tickets |
| Index building | "Indexing 1,240 of 5,000 tickets…" with progress; the views appear when done |
| Index unreachable (shared workspace, offline) | "Lists need a connection to *host*. Open tickets still work offline." with the tickets opened recently, read from the local reactor |
| Query error | Inline error with Retry; the sidebar and open panel keep working |

## Performance budgets

Measured on a seeded workspace (2,000 tickets in one project across 6 statuses, 1,500 of them in Done; plus 10,000 tickets across 8 projects) with a local Switchboard on a 2020-class laptop (Apple M1 or Intel Core i5 10th gen). A CI job replays the scenarios with recorded traces and fails above budget.

| Scenario | Budget |
|---|---|
| Board of 2,000 tickets: navigation to first cards painted | ≤ 400 ms; `ticketGroups` with first pages ≤ 150 ms server time |
| Scrolling the 1,500-card Done column | No frame over 32 ms; at most 60 card elements mounted per column (virtualized with measured heights) |
| Table of 10,000 rows: first paint | ≤ 500 ms; each 200-row page ≤ 100 ms server time |
| `listTickets` and `ticketGroups` | p95 ≤ 100 ms on 10,000 tickets |
| Drop on the board | Card at its new place in the frame after the drop; other open views updated ≤ 1 s locally, ≤ 3 s on a hosted Switchboard |
| Search and palette | Results ≤ 200 ms after the last keystroke (debounce included); `searchTickets` p95 ≤ 50 ms |
| Open the side panel | ≤ 150 ms from click for a ticket in the local reactor |
| Change made by another member appears | ≤ 2 s locally (another tab), ≤ 5 s on a hosted Switchboard |

## Acceptance criteria

1. All tickets lists non-archived tickets from every readable project and none from restricted projects the viewer isn't in.
2. Each My tickets tab returns exactly the tickets its fixed filter defines; "Assigned to me" includes tickets assigned to the viewer's mapped GitHub login.
3. In workspace scope, "In Review" statuses from two projects form one board column; dropping a ticket there sets its own project's In Review status, and a project without one refuses with a toast.
4. Switching from board to table and back restores each layout's own grouping and properties.
5. Editing filters on a saved view leaves the view document unchanged until Save; another member sees no change; Discard restores the saved state.
6. Save as new view creates a private view by default; only its owner can save it; Make shared can't be reversed.
7. A favorited view appears in the sidebar, for that user only.
8. The example filter set in this spec, sent to `listTickets` and matched on the client, selects the same tickets, and both pass the shared parity tests.
9. "Assignee is not Bob" includes unassigned tickets; "Assignee is me or nobody" works with `values: ["me", null]`.
10. A stored filter with an unknown field loads without that condition and shows "1 filter couldn't be read".
11. Display JSON missing keys renders with the defaults; `subGroup` equal to `group` becomes `none`.
12. The board loads all columns with counts and first pages in one `ticketGroups` call and pages a column on scroll.
13. After the user changes a ticket's status, the card moves at once and stays put when the index catches up; a change by someone else appears within the refresh budget without a reload.
14. Reordering within a column works only in manual ordering; moving across columns works in every ordering and dispatches the operation for the group field.
15. Dragging three selected cards to Done dispatches three `SET_STATUS` operations with ordered keys, asks once if any is GitHub-linked, and offers a single Undo.
16. Bulk adding a label in workspace scope skips tickets whose project lacks that label and lists them.
17. The context menu on a selection applies to every selected ticket.
18. Typing `TL-42`, `tl-42`, a moved key, `acme/api#12` or a GitHub issue URL in the palette shows that ticket first; a restricted ticket gives no result.
19. Search ranks a title match above a comment-only match and shows a snippet with hits marked.
20. Every shortcut in the table works where stated, no single-key shortcut fires while typing in a field, and `⌘N`, `⌘T` and `⌘W` reach the browser.
21. With `ticket.openMode: panel`, opening a ticket sets `?ticket=`, Back closes the panel, and ↑/↓ step through the view's tickets.
22. Opening `?ticket=` for a ticket in a restricted project the viewer isn't in shows "Ticket not found".
23. Timeline: dragging a bar shifts both dates by whole days with one `SET_DATES`; dragging an end changes only that date.
24. Calendar: moving a ticket with start and due dates by due date keeps its duration; dropping it on Unscheduled clears only `dateField`.
25. In a shared workspace offline, views show the connection message and recent tickets, and those tickets still open.
26. The performance CI job passes every budget in the table.

## Later

Rebindable shortcuts; ICS feed of a view; keyboard drag and drop; multi-select in timeline and calendar; grouping by label; pinned board columns; WIP limits; public share links for views; view filters, layout and display encoded in the URL; offline lists in shared workspaces (running `ticket-index` in the browser); saved searches with notifications.
