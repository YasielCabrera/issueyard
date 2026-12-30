# Views and navigation

This spec covers where issues are listed and how people move around them: workspace and project views, the four layouts, saved views, the filter and display schemas stored in `view.filters` and `view.display`, how each list uses the index queries of [18](18-index-api.md), drag and drop, bulk edit, context menus, search, the command palette, keyboard shortcuts, how an issue opens, empty and loading states, and performance budgets. Issue behavior is in [05-issues.md](05-issues.md). Routes and the app shell are in [12-design-system.md](12-design-system.md).

## Where issues are listed

Every list is a **view**: a scope, a layout, a filter set and display settings. Fixed views have no document; saved views are `issueyard/view` documents ([03](03-domain-model.md#view-issueyardview-and-dashboard-issueyarddashboard)).

### Workspace views

These span every project the viewer can read, excluding archived projects. In the sidebar they sit above the project list.

| View | Tabs and fixed filter | Default layout and display |
|---|---|---|
| All issues | One tab, no fixed filter | Board, grouped by status, manual order |
| My issues | **Assigned to me**: `assignee is [me]`. **Created by me**: `creator is [me]` (includes issues my agents created). **Agent working for me**: `agent is [mine]`. | Table, grouped by status, ordered by Updated newest first; `COMPLETED` and `CANCELED` groups collapsed |

In workspace scope, statuses of different projects merge into one group when their category and lowercased name match. The merge key is `"<CATEGORY>:<lowercased name>"`, for example `"STARTED:in review"`. A merged group takes its name and color from the status that comes first in its project's list, and groups are ordered by category, then by that order. Issues show their project through the key prefix.

### Project views

A project's main page is its issue list. The tab row starts with the fixed **All** tab (every non-archived issue of the project; default Board grouped by status), followed by saved views. Workspace-scoped saved views appear as extra tabs on All issues.

### View toolbar

Second header row: tabs on the left; on the right a search field, Filter (`F`), Display, and the layout switcher (`1`–`4`). Active filters render as removable pills in a row below, with an "All / Any" match select once there are two or more conditions, and "Clear". The Filter menu is a searchable list: pick a field, then values; the condition is added with the field's default operator. Clicking a pill's operator or values edits them.

## Layouts

All four layouts are v1 and work in both scopes; board and table ship in M2, timeline and calendar in M5 ([build order](README.md#build-order)). Each saved view stores its active layout in `view.layout`; `view.display` keeps separate settings per layout, so switching layout and back restores the earlier settings.

### Board

- Columns are the groups of `group` (a board always groups; `none` isn't offered). Column width 348 px, as in It's a Plan.
- Column header: status icon or group value, name, count, estimate sum (when estimates are on), `+` (new issue with that value, [05](05-issues.md#prefill)), and a menu: Collapse, Hide, Select all.
- A collapsed column becomes a 40 px vertical strip showing name and count. Hidden columns are listed under a "Hidden columns" button at the end of the board. Collapse is stored in the layout's `groupCollapse` and hiding in `hiddenGroups` ([Display schema](#display-schema)).
- `subGroup` adds **swimlanes**: one lane per sub-group value, each with the same columns. A lane header shows the value and count and can collapse. Each lane-column cell loads and shows its first 20 cards, then "Show N more", which pages the cell 20 at a time.
- Cards show the properties in `properties` ([Display schema](#display-schema)). Blocked issues get the rose tint; overdue due dates are red; selected cards the blue tint ([12](12-design-system.md)).
- With `subIssues.nested`, a card lists its children under the title with a progress bar; `subIssues.collapsed` starts that list folded ([Sub-issue rows](#sub-issue-rows)). With `showRelations`, a card lists its blocking and duplicate relations as small rows, read with `issueRelations`.
- Dragging the board's empty space with the mouse pans it, as in Trello: the gaps between columns, column headers and padding, empty column bodies and lane backgrounds. The pan starts after 6 px of movement, the distance of a card drag ([Drag and drop](#drag-and-drop)), so a click stays a click. It follows the pointer on both axes, shows the grabbing cursor, selects no text, and swallows the click that ends it. Presses on cards, buttons, links, fields and scroll bars keep their own behavior; touch, pen, wheel and trackpad scroll natively. Guests and narrow screens pan too.

### Table

- Virtualized rows of 40 px with a sticky header. The title column (status icon, key, title) is at least 220 px and takes the remaining width. Other columns follow `properties` in order and are resizable from 56 to 800 px (`columnWidths`).
- Group section headers are sticky and show value, count and estimate sum, and collapse. `subGroup` adds sub-sections. `group: none` gives one flat list.
- Cells edit inline: clicking a status, priority, assignee, label, estimate, date, cycle or initiative cell opens the same picker as the detail view.
- Each section ends with a quick-add row: type a title and press Enter to create an issue with that section's group values plus the [filter prefill](05-issues.md#prefill), without opening the dialog.
- A column header menu offers "Sort ascending" and "Sort descending" only on columns that are an `ordering.field`: `key`, `title`, `status`, `priority`, `assignees` (sorts by `assignee`), `estimate`, `startDate`, `dueDate`, `created` and `updated`. They set `ordering` for the view (as an unsaved change on saved views). The other columns have no sort items.
- With `subIssues.nested`, parents get an expand chevron and children render as indented rows. With `showRelations`, relations render as sub-rows.
- A checkbox column supports selection for [bulk edit](#selection-and-bulk-edit).

### Timeline

- A sticky label column (key and title, plus optional property columns from `properties`) and a day track. Scale `week`, `month` or `quarter` gives 32, 12 or 5 px per day. Row heights: issue 36, group 32, sub-group 28 px. Weekends are shaded; a line marks today; "Today" scrolls to it. The view opens scrolled to today.
- An issue with both dates draws a bar from start to due in its status color. An issue with one date draws a diamond on that date.
- Drag a bar to move both dates by the same number of days; drag an edge to change one date; drag a diamond to move its date. Each drag dispatches one `SET_DATES`. An edge can't cross the other edge.
- Issues with neither date sit at the end of each group in a folded "N without dates" row. Expanded, each row has an empty track; dragging across it sets both dates.
- `group` and `subGroup` give two grouping levels. Dragging a row into another group changes the group field, as on the board. Not built in M5: the timeline lists the view's issues in one flat list, with no group or sub-group headers and no drag between groups.

### Calendar

- Modes: `month` (month grid), `byDay` (1–7 day columns) and `byWeek` (1–4 week columns, each split into day sections when `splitByDay` is on). `weekStart` sets the first day of the week.
- Issues are placed on `dateField` (`dueDate` or `startDate`). A month cell shows up to 3 issues, then "+N more", which opens a popover with the rest. Within a day, issues are ordered by priority, then key.
- Hovering a day shows `+`: the new-issue dialog opens with that date in `dateField`. The `+` passes `<dateField>:<day>` (`dueDate:2026-12-24`) in the `group` search parameter, the one the board's column `+` uses, so the new issue gets that date.
- The **Unscheduled** panel at the start edge lists issues with no value in `dateField`. It collapses (`showUnscheduled`).
- Dragging an issue to another day sets `dateField`; if the issue has the other date too, both shift by the same number of days, keeping its duration. Dragging from Unscheduled to a day sets the date. Dragging onto Unscheduled clears `dateField` only. Each drop is one `SET_DATES`.

## Saved views

- **Tabs**: after the fixed tab come the saved views of that scope: shared views and the viewer's own private views. Each person can reorder and hide tabs; that order and hidden list are stored per user in `account.preferences` (`viewTabs:<scope>`). New shared views go to the end by `view.position`.
- **Create**: "+" at the end of the tab row saves the current filters, layout and display as a new view, asking for a name, an icon from a fixed set, and "Share with the workspace" (off by default, which makes it private).
- **Unsaved changes stay local.** Changing filters, display or layout on a saved view stores an overlay in the browser (IndexedDB, keyed by view id) and never writes to the view document. The tab shows a dot while the overlay differs from the saved view, and an edit bar appears: "Unsaved changes · Save · Save as new view · Discard". Save writes the overlay into the document; only people who can write the view see Save. On fixed tabs (All, All issues, My issues) changes persist locally with no Save button, plus "Save as new view".
- **Overlay rules**: the filter overlay is a full copy of the filter set, and it replaces the saved set. The first filter edit copies the saved set into the overlay and every later edit changes the copy, so a saved condition can be edited or removed locally. The effective filter set is the overlay when there is one, else the saved set; the two are never combined. An overlay equal to the saved view is dropped, and the dot with it. Display overlay values replace saved values key by key, and the layout overlay replaces `view.layout`.
- **Fixed and locked filters** are a separate set the user can't edit: a My issues tab's fixed filter, the cycle filter of a cycle's Issues tab, the initiative filter of an initiative's Issues tab. The query sends that set and the effective set, and an issue must match both ([Index queries](#index-queries)).
- **Shared or private**: shared views can be edited by members and above; a private view only by its owner. A private view's name and filters still sync to everyone who can read the drive ([03](03-domain-model.md#view-issueyardview-and-dashboard-issueyarddashboard)), and the share dialog says so. "Make shared" is one-way; to get a private copy, duplicate it as private.
- **Tab menu**: Rename, Change icon, Duplicate, Make shared (private views), Favorite, Hide, Delete (with confirmation; through the `deleteWorkspaceDocument` mutation, which allows the owner of a private view and members for a shared one, P18).
- **Favorites** are per user (`account.preferences` key `favorites`) and appear in the sidebar under their project, or under the workspace views for workspace-scoped views.
- **Remote edits**: when someone else saves a view the viewer has open, it updates in place if the viewer has no overlay. With an overlay, the edit bar shows "Alice changed this view · Reload". Reload drops the overlay.
- **Guests** use filters and display locally but can't create, save or delete views.
- **URL**: in v1 a view's URL carries only its route and view id, plus `?issue=` ([Issue open mode](#issue-open-mode)) and `?newIssue=1` ([05](05-issues.md#prefill)). Filters, layout and display are not URL parameters ([Later](#later)).

The view operations are `SET_VIEW_NAME`, `SET_VIEW_ICON`, `SET_VIEW_LAYOUT`, `SET_VIEW_FILTERS`, `SET_VIEW_DISPLAY`, `SET_VIEW_POSITION` and `SHARE_VIEW` ([03](03-domain-model.md#view-issueyardview-and-dashboard-issueyarddashboard)).

## Filter schema

`view.filters` holds one filter set. The same JSON is an entry of `IssueQuery.filters` in the [index queries](#index-queries), the `filters` of a dashboard widget ([11](11-notifications-and-dashboards.md#widget-catalog)), and what the client matches for [local overlays](#live-refresh), all from one shared definition (`@issueyard/filters`).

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
| `cycle` | set | Project scope: cycle id. Both scopes: `"status:ACTIVE"` (the active cycle of the issue's project), `"status:UPCOMING"` (an upcoming cycle of the issue's project), `null` (no cycle). See [09](09-planning.md#cycles-on-issues-and-in-views). | Cycles on |
| `initiative` | set | Initiative PHID; `"status:ACTIVE"`, `"status:PLANNED"`, `"status:PROPOSED"` (any initiative in that status); `null` (no initiative). See [09](09-planning.md#issues-and-projects). | Initiatives on |
| `parent` | set | Issue PHID, `null` (top-level issues only) | Sub-issues on |
| `blocked` | boolean | `true`, `false` | Always |
| `source` | set | `NATIVE`, `GITHUB` | Always |
| `githubRepo` | set | `"owner/name"`, lowercase | Always |
| `githubState` | set | `OPEN`, `CLOSED` | Always |
| `syncConflict` | boolean | `true`, `false` | Always |
| `link` | set | `PULL_REQUEST`, `BRANCH`, `GITHUB_ISSUE`, `URL`: has a link of that kind | Always |
| `prState` | set | `open`, `draft`, `merged`, `closed`: has a linked PR in that state | Always |
| `plan` | set | `none`, `DRAFT`, `READY`: has an active plan in that review status | Always |
| `estimate` | number | Number | Estimates on |
| `startDate`, `dueDate`, `created`, `updated` | date | `"YYYY-MM-DD"`, `"today"`, `"today+N"`, `"today-N"` (days) | Always |
| `completed` | date | As above. The day the issue was completed: the start of the unbroken run of `COMPLETED`-category stretches it is still in, from `status_history` ([11](11-notifications-and-dashboards.md#widget-catalog)). An issue that isn't completed has no value. | Always |
| `title` | text | String | Always |

| Kind | Operators |
|---|---|
| set | `is`, `is_not` |
| boolean | `is` |
| number | `is`, `is_not`, `gte`, `lte`, `is_set`, `is_not_set` |
| date | `before`, `after`, `on`, `is_set`, `is_not_set` |
| text | `contains`, `not_contains` |

Semantics:

- Values in one condition are OR-ed. `is` matches an issue with any of the values; `is_not` matches an issue with none of them. For multi-valued fields (`assignee`, `labels`, `link`, `prState`), "has" means at least one.
- `null` stands for "no value" and can be combined with other values ("Assignee is me or nobody"). `is_not` without `null` keeps issues that have no value ("Assignee is not Bob" includes unassigned issues).
- `me` matches the viewer's address and the viewer's mapped GitHub login. `mine` matches agents whose `onBehalfOf` is the viewer and that aren't revoked.
- `before` and `after` are exclusive; `on` is equality. Relative dates resolve against the viewer's local date, sent with every query as `today`. `created`, `updated` and `completed` compare the date in the viewer's time zone, sent as `timeZone`.
- `contains` is a case-insensitive substring match.
- A condition whose operator needs values but has none is ignored, so a half-built condition never hides everything. `"any"` with fewer than two effective conditions behaves as `"all"`.
- Conditions on fields of a disabled feature are ignored and shown greyed in the filter bar.
- On read, unknown fields or operators are dropped and the filter bar says "1 filter couldn't be read". Values naming deleted items stay and render as "Deleted label" (or status, cycle…) with a remove button.
- Archived issues are controlled by `display.showArchived`, not by filters.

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
    "subIssues": { "separate": true, "nested": false, "collapsed": false },
    "showRelations": false,
    "properties": ["key", "source", "priority", "labels", "dueDate", "assignees", "agent", "subIssueProgress", "pullRequests", "statusAge"],
    "groupCollapse": {}, "hiddenGroups": []
  },
  "table": {
    "group": "status", "subGroup": "none",
    "ordering": { "field": "manual", "direction": "asc" },
    "showEmptyGroups": false,
    "subIssues": { "separate": true, "nested": false, "collapsed": false },
    "showRelations": false,
    "properties": ["priority", "labels", "assignees", "dueDate", "updated"],
    "columnWidths": {}, "groupCollapse": {}
  },
  "timeline": {
    "group": "none", "subGroup": "none",
    "ordering": { "field": "startDate", "direction": "asc" },
    "showEmptyGroups": false,
    "subIssues": { "separate": true, "nested": false, "collapsed": false },
    "showRelations": false,
    "properties": [], "columnWidths": {}, "groupCollapse": {},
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
| `showArchived` | Include archived issues. Default `false`. |
| `weekStart` | `0` Sunday, `1` Monday, `6` Saturday. Default from the browser locale. |
| `group`, `subGroup` | `none`, `status`, `project` (workspace scope), `assignee`, `agent`, `priority`, `cycle`, `initiative`. The board doesn't offer `none` for `group`. `subGroup` never equals `group`; if it does on read, it becomes `none`. An issue with several assignees appears in each assignee's group. Group order is in [Grouping](#grouping). |
| `ordering.field` | `manual` (by `sortKey`), `key` (number), `title`, `status` (category, then list order), `priority`, `assignee` (first assignee's display name), `estimate`, `startDate`, `dueDate`, `created`, `updated`. Empty values sort last in both directions; ties break by key number, then by issue id, which makes the order total ([18](18-index-api.md#schema)). |
| `ordering.direction` | `asc`, `desc` |
| `showEmptyGroups` | Show groups with no issues, for the group fields that have a source of empty groups ([Grouping](#grouping)). |
| `subIssues.separate` | Sub-issues get their own card or row. |
| `subIssues.nested` | Sub-issues are listed inside their parent's card or row. |
| `subIssues.collapsed` | Nested lists start folded, showing count and progress. The three keys combine as in [Sub-issue rows](#sub-issue-rows). |
| `showRelations` | List relations inside cards or as sub-rows. |
| `properties` | Board: card properties (rendered in a fixed order). Table and timeline: columns, in the stored order. Keys: `key`, `project`, `status`, `priority`, `assignees`, `agent`, `labels`, `estimate`, `startDate`, `dueDate`, `cycle`, `initiative`, `subIssueProgress`, `pullRequests`, `plans`, `comments`, `source`, `created`, `updated`, `statusAge`. Keys for disabled features are skipped. |
| `groupCollapse` | Group key (below) → `true` (collapsed) or `false` (expanded). An entry overrides the group's default; a group with no entry follows the default. Defaults: a status with `collapsedByDefault` is collapsed, as are the `COMPLETED` and `CANCELED` groups of My issues; every other group is expanded. Toggling a group writes its entry. So expanding Canceled once keeps it expanded, and a status whose `collapsedByDefault` changes later follows the new default unless it has an entry. Lanes and sub-sections use the key `<group key>/<sub-group key>`. |
| `hiddenGroups` | Group keys (below). Hiding applies to board columns only. |
| `columnWidths` | Property key → width in px, 56–800. The title column is `title`. |
| `scale` | `week`, `month`, `quarter` |
| `mode` | `month`, `byDay`, `byWeek` |
| `dateField` | `dueDate`, `startDate` |
| `days`, `weeks` | 1–7 days for `byDay`; 1–4 weeks for `byWeek` |
| `splitByDay`, `showUnscheduled` | Booleans |

Group keys are namespaced by field so a key saved under one grouping never matches another: `status:<id or merge key>`, `status:none`, `project:<PHID>`, `assignee:<address>`, `assignee:gh:<login>`, `assignee:none`, `agent:<OID>`, `agent:none`, `priority:<VALUE>`, `cycle:<id>`, `cycle:none`, `initiative:<PHID>`, `initiative:none`. With `group: none` the one group has the key `all`.

The Display popover shows the controls of the active layout and "Reset to default".

### Grouping

The index orders groups, and sub-groups inside a group, by the rule below. It returns only groups that hold issues. With `showEmptyGroups`, the client adds the empty ones from documents it already holds and places them by the same rule.

| Group field | Order | Empty groups come from |
|---|---|---|
| `status` | Category (`BACKLOG`, `UNSTARTED`, `STARTED`, `COMPLETED`, `CANCELED`), then the project's status order. In workspace scope: category, then the order of the merged groups ([Workspace views](#workspace-views)). `status:none` is last. | Project scope: every status in the project document. Workspace scope: every merge key of the readable, unarchived projects. |
| `project` | Project name, A to Z | Every readable, unarchived project in the workspace document |
| `assignee` | Members by display name, A to Z, then `gh:` logins A to Z, then `assignee:none` | Every member who can read the project (workspace document and rosters) |
| `agent` | Agent label, A to Z, then `agent:none` | None. Only agents that hold issues appear. |
| `priority` | `URGENT`, `HIGH`, `MEDIUM`, `LOW`, `NONE` | All five |
| `cycle` | The active cycle, then upcoming cycles by start date, then completed cycles newest first, then `cycle:none` ([09](09-planning.md#cycles-on-issues-and-in-views)) | The project's active and upcoming cycles. None in workspace scope. |
| `initiative` | Title, A to Z, then `initiative:none` | None |

- `status:none` holds issues whose `statusId` matches no status of their project. That happens between a status deletion and the automation job that reassigns its issues ([05](05-issues.md#status-settings)). It is never a drop target.
- A `cycleId` that matches no cycle counts as `cycle:none`. An `initiativeId` whose initiative the viewer can't read counts as `initiative:none`.
- An issue with several assignees is in each assignee's group, so group counts can add up to more than the view's total.

### Sub-issue rows

| `separate` | `nested` | The view shows | Requests |
|---|---|---|---|
| `true` | `false` | Every matching issue as its own card or row. A sub-issue shows its ancestors' keys before its own. | `subIssues: ALL` |
| `true` | `true` | Every matching issue as its own card or row, and each parent also lists its children inside. | `subIssues: ALL`, plus `issueChildren` for the visible parents |
| `false` | `true` | Top-level issues only. Each parent lists its children inside. | `subIssues: TOP_LEVEL`, plus `issueChildren` |
| `false` | `false` | Top-level issues only. A parent shows its progress count and nothing else. | `subIssues: TOP_LEVEL` |

- `collapsed` applies only when `nested` is `true`. Lists start folded and show the count and progress from the row's `childCount` and `childDoneCount`; `issueChildren` is called when a list is opened.
- Nested children are listed whether or not they match the view's filters, ordered by `sortKey`. The first 100 show; "Show all N" opens the parent.
- With `separate: false`, a sub-issue whose parent doesn't match the filters isn't shown.

## Index queries

Online lists, counts and searches use the index subgraph ([architecture](02-architecture.md#read-path)), which takes the caller's address from the verified request and limits every result to projects the caller can read. Signatures, result types, argument limits and errors are in [18](18-index-api.md#schema). Which Switchboard answers, and what happens offline, is in [18](18-index-api.md#endpoint-routing). The filter-to-SQL builder and the client-side matcher are generated from one schema package (`@issueyard/filters`), with tests that run the same cases through both. Rate limits are in [14 §9](14-security.md#9-api-limits).

When a browser loses the index, the list and board use the [local rows](../../ui/screens/views/model/local-rows.ts) already held by the workspace. They apply the same filters, grouping, sorting and optimistic edits. Counts reflect the downloaded subset. The installed editor limits rows, blockers, parent links and plan counts to its selected primary drive. Reconnecting restores the index query.

### How a view builds its query

A view sends one `IssueQuery`:

| `IssueQuery` field | Comes from |
|---|---|
| `workspaceId`, `projectId` | The route. `projectId` is null in workspace scope. |
| `filters` | The page's fixed or locked set when it has one, then the view's effective set ([Saved views](#saved-views)). An issue must match every set. |
| `search` | The toolbar's search field |
| `includeArchived` | `display.showArchived` |
| `group`, `subGroup`, `ordering` | The active layout's display keys, as enum values (`status` → `STATUS`, `startDate` → `START_DATE`) |
| `subIssues` | `TOP_LEVEL` when `subIssues.separate` is `false`, else `ALL` ([Sub-issue rows](#sub-issue-rows)) |
| `dateWindow` | Timeline and calendar only |
| `today`, `timeZone` | The viewer's local date and IANA time zone |

What the queries give a view:

- `issueGroups` returns each group, or each lane-column cell when there is a sub-group, with its key, count and estimate sum, and its first page when `firstPerGroup` is above 0.
- `listIssues` pages one group, one cell or the whole view. Cursors are keyset cursors, so pages stay stable while rows change.
- A row carries everything a card or table row shows, plus `headOperationIndex` for the [local overlay](#live-refresh). `blocked`, the child counts, the parent chain and the PR states are computed at query time.
- `searchIssues` returns ranked rows with hits marked in the title and in a snippet ([Search](#search)).
- `resolveRef` turns any reference form into an issue or plan id: keys (case-insensitive, including moved numbers), provisional keys, plan keys, document ids, `owner/repo#n`, and GitHub issue and PR URLs. An issue the caller can't read is `NOT_FOUND`; a deleted number is `DELETED`.
- `firstSortKey` returns the smallest `sortKey` of a status, for placing an issue at the top of a column ([Drag and drop](#drag-and-drop)).

### What each layout requests

| Layout | Requests |
|---|---|
| Board | `issueGroups(query, firstPerGroup: 50)` returns every column with its count and first page in one round trip. Scrolling a column near its end calls `listIssues(groupKey, after)`. |
| Board with swimlanes | `issueGroups(query, firstPerGroup: 20)` returns one entry per lane-column cell. First pages fill lane by lane until the response holds 2,000 rows; later lanes arrive with counts only and load their cells with `listIssues(groupKey, subGroupKey, first: 20)` when they scroll into view. A grouping with more than 500 cells is refused with `LIMIT_EXCEEDED`, and the board says "Too many groups to show. Add a filter or remove the sub-grouping." A workspace board with one lane per assignee is the case that can reach the cap. |
| Table | `issueGroups(query)` for section headers and counts, then `listIssues(first: 200)` across groups; the next page loads when the scroll passes 75%. Collapsed sections are skipped. |
| Timeline | `issueGroups` for the count of issues without dates, and `listIssues` with `dateWindow: SPAN` covering the visible range plus one screen on each side. Expanding "N without dates" pages those rows. |
| Calendar | `listIssues` with `dateWindow` on `dateField` for the visible days (pages of 500), and a separate paged `listIssues` (50) for the Unscheduled panel with `dateField is_not_set`. |
| Search field | Adds `search` to the same query; grouping and ordering stay. |

### Live refresh

- `indexChanges` is a subscription of the index subgraph ([18](18-index-api.md#schema)), served over `graphql-ws` with SSE as the transport fallback. Each event carries a new cursor and the kind, id and project of every index row that changed and that the viewer can read: issues, projects, plans, cycles, initiatives and members. `reset: true` means the client's cursor is older than the feed keeps (24 hours) or the index was rebuilt. View documents aren't in the feed; they update through the reactor (last item of this list).
- If neither transport connects, the client retries with backoff and meanwhile polls `indexStatus` every 1 s against a local Switchboard and every 3 s against a hosted one, only while the tab is visible. A `cursor` that differs from the last one seen is handled like `reset`.
- Changes are coalesced for 250 ms: the first change refreshes at once, and the changes that arrive in the next 250 ms refresh once more when that window ends, so a single change waits for nothing and a steady stream still refreshes once per window. A refresh refetches `issuesByIds` for the changed issues the client has loaded, refetches group counts, and refetches the first page of any column whose count changed while scrolled to the top. `reset` refetches everything shown.
- **Local overlay**: the index updates only after a Switchboard processes an operation, so the user's own change would otherwise lag. For each issue the client keeps the ids of the operations the user dispatched in this session that the index doesn't reflect yet (the pending set). While an issue's pending set isn't empty, the client builds its row from local documents and uses it in place of the index row. The overlay row is re-matched against the filters and regrouped on the client, so a card leaves a column the moment it stops matching.
  - An operation leaves the pending set when a refreshed row's `headOperationIndex` is at or past that operation's current index in the local document, or when the operation is stored with an error. The client looks each pending operation up by id on every check, because a merge can change an operation's index. Comparing the document's newest index with the row's would also fire for other people's operations.
  - An issue created in this session has no index row yet. It is overlaid from its document alone until its row arrives.
  - An overlay row that changes group adjusts both groups' `count` by one. `estimateSum` keeps the server's value until the next refetch.
- During a drag, refreshes queue until the drop. Scroll position stays anchored on the first visible card.
- View documents (tabs, names, saved filters) update through the reactor's document subscription.

What the client matcher reads for an overlay row:

| Filter field | Read from |
|---|---|
| `project`, `priority`, `assignee`, `parent`, `source`, `githubRepo`, `githubState`, `syncConflict`, `link`, `prState`, `estimate`, `startDate`, `dueDate`, `created`, `title`; `status`, `labels` and `cycle` by id | The local issue document |
| `statusCategory`; `status` by merge key; `labels` by name; `cycle` `status:ACTIVE` and `status:UPCOMING` | The local issue and its local project document. Cycle state, for `status:` values, uses Connect's UTC date. |
| `assignee` `me` (for the mapped GitHub login), `agent`, `creator` | The local issue and the local workspace document (members and agents) |
| `initiative` by status | The workspace's `initiatives` index list, loaded in pages of 100 and reloaded when it changes |
| `updated` | The time of the user's newest pending operation |
| `plan`, `blocked` | The last index row. An issue created in this session has no plan and isn't blocked. |
| `completed`, and the `search` text | Not matched locally. The overlay row keeps the result of its last index row: it stays in a search or a `completed` filter it was in, and doesn't enter one. |

Display values with no local source (child counts, ancestor titles, the relation count, plan counts) also come from the last index row.

## Drag and drop

On the board, cards drag with the pointer after 6 px of movement (dnd-kit). Drag is off for guests and on screens narrower than 640 px.

- **Reorder within a column**: only when `ordering.field` is `manual`. The drop dispatches `SET_SORT_KEY` with a key between the two neighbours. In any other ordering no drop indicator appears in the source column and the cursor hint reads "Sorted by Priority".
- **Move across columns or lanes**: allowed in every ordering. The drop dispatches the operation for the group field, and for the sub-group field when the lane changes. In manual ordering the new `sortKey` goes between the drop neighbours; otherwise the card lands where the ordering puts it.

| Group field | Drop dispatches |
|---|---|
| `status` | `SET_STATUS {statusId, sortKey}`; in workspace scope the issue's own project status with that merge key, refused with "OPS has no In Review status" if there is none |
| `priority` | `SET_PRIORITY` |
| `assignee` | `REMOVE_ASSIGNEE` for the source group's person (none for "No assignee") and `ADD_ASSIGNEE` for the target's (none for "No assignee") |
| `cycle` | `SET_CYCLE` |
| `initiative` | `SET_INITIATIVE` |
| `project`, `agent` | No drop (moving projects and setting agents are separate actions) |

- `sortKey` values use the `fractional-indexing` base-62 scheme (digits `0-9A-Za-z`) and match `^[0-9A-Za-z]{1,64}$` ([05](05-issues.md#fields-and-validation)). A drop generates a key between its two neighbours. Equal keys from concurrent moves tie-break by issue id. Keys are never rebalanced. Because keys compare as plain strings, manual order also works in groupings other than status.
- **Top of a column.** A drop above the first loaded card, a new issue, and a move from the detail view or bulk bar all need a key before the column's first key. The client asks `firstSortKey(workspaceId, projectId, statusId)` ([18](18-index-api.md#schema)) and generates a key before it. When the index can't be reached, it uses a key before the smallest key among the locally loaded issues of that status.
- Dragging a selection moves every selected issue, keeping their order, with keys spaced between the neighbours.
- **Undo unit.** One drop is one undo unit, however many operations it dispatched: a lane change sends the group field's operation and the sub-group field's, and an assignee move sends `REMOVE_ASSIGNEE` and `ADD_ASSIGNEE`. Undo inverts the unit's operations in reverse order, and is offered only while they are a contiguous run of the user's own operations and still the newest on the issue ([undo rules](05-issues.md#undo)).
- A move that would close or reopen GitHub issues shows the confirmation from [05](05-issues.md#editing), listing the GitHub issues; Cancel puts the cards back.
- Connect's reactor client applies the operation at once (the browser reactor on the web, the local Switchboard on the desktop), so the card stays where it was dropped. If dispatch throws, the card returns and a toast explains why.
- After a drop, a toast shows "Moved IY-42 to Done · Undo" ([undo rules](05-issues.md#undo)).
- Table rows drag between groups with the same rules, and within a group in manual ordering. Timeline and calendar drags are described in their layouts.

## Selection and bulk edit

- **Select**: `⌘`/`Ctrl`-click toggles an issue, Shift-click selects the range in view order, `⌘A` selects all loaded issues, a column's menu has "Select all", and the table has a checkbox column. When more issues match than are loaded, the bar offers "Select all 2,340 matching", which calls `listIssueIds` (at most 5,000).
- **Bar**: floats at the bottom with the count and: Status, Priority, Assignees (add or remove), Labels (tri-state: on all, on some, on none), Cycle, Initiative, Due date, Estimate, Move to project, Archive or Restore, Delete, Copy IDs, and × to clear.
- **Dispatch**: one operation per issue per change, 25 issues at a time. Above 50 issues a progress bar shows. In workspace scope, status and label choices are by name; issues whose project lacks the chosen status or label are skipped and listed.
- **Result**: "Updated 48 of 50. 2 failed" with the reasons. One Undo covers the batch: it undoes each issue's unit where that unit is still the newest on the issue, and reports the rest ([05](05-issues.md#undo)).
- Changes that close or reopen GitHub issues ask once for the whole batch, with the count. Delete follows the mixed-selection rule in [05](05-issues.md#delete).
- Selection clears on Escape, layout change or view change. Issues that leave the view are deselected.
- Guests can select only to Copy IDs. Timeline and calendar have no multi-select in v1.

## Context menu

Right-clicking a card or row, its "…" button, or Shift+F10 on the focused one opens: Open, Open full page, Open in new tab, Status ›, Priority ›, Assignees ›, Assign to me, Labels ›, Cycle ›, Initiative ›, Due date ›, Copy › (ID, link, title, agent prompt), Watch or Unwatch, Move to project…, Archive or Restore, and Delete… for native issues or Stop tracking… for GitHub-linked ones. With a selection, the menu acts on all selected issues and leaves out the single-issue items (Open, Copy link, Copy branch name, Copy agent prompt). Guests see Open, Copy and Watch.

## Search

- **View search**: the toolbar field (`/` focuses it) narrows the current view by full text, keeping its grouping and ordering. It is part of the view's unsaved state and is never saved into `view.filters`. Input is debounced by 150 ms, like the palette, which leaves the query 50 ms inside the 200 ms budget ([Performance budgets](#performance-budgets)).
- **Index**: `issues.search` is a `tsvector` with weights A for key and title, B for labels, C for description, D for comments (internal comments included, since everyone who can read the issue can read them). It uses the `simple` configuration so text in any language matches the same way.
- **Query**: each word becomes a prefix term, all AND-ed; `"quoted words"` match as a phrase; `-word` excludes.
- **Ranking**: an exact key match first, then rank (`ts_rank_cd` with the weights), then most recently updated.
- **Refs**: a query that is an issue key, provisional key, plan key, `owner/repo#n`, or a GitHub issue or PR URL goes through `resolveRef` first and its result shows at the top.
- **Snippets** mark hits in the title and in a description or comment excerpt, from `issue_search_text` ([03](03-domain-model.md#index-tables)). The marks are the characters U+E000 and U+E001 around each hit, so no HTML crosses the API ([18](18-index-api.md#schema)).

### Degraded search

Full-text search needs `tsvector` on the read model: PGlite on a desktop, Postgres when hosted. [Q16](13-open-questions.md#powerhouse-behavior-to-verify) checks both. A Switchboard whose read model lacks it searches in a degraded mode:

- **Match**: each word must appear, ignoring case, as a substring (`ILIKE`) of the key, the title, a label name, the description or the comment text (`issues.key`, `issue_search_text`, `labels.name`). Words are AND-ed, a quoted phrase matches as one substring, and `-word` excludes. A word matches anywhere, not only at the start: `log` also finds "catalog".
- **Rank**: by the best tier an issue reaches, in the order key, title, labels, description, comments. Inside a tier, the most recently updated comes first (`issues.updated_at`). An exact key match is still first.
- **Marking**: the server returns no marks. `titleMarked` is null and `snippet` is a plain excerpt of 160 characters around the first match in the description or a comment. The client marks the query's words in both.
- **Detection**: the index tries `to_tsvector` when it migrates. Without it, `issues` has no `search` column and no GIN index, and `searchIssues` answers in this mode. `parseSearch` in `@issueyard/filters` reads its query, and `markTerms` in `ui/screens/views/search/hits.tsx` is the client's marking.
- **Scope**: the mode belongs to the Switchboard that answers, so a desktop and a hosted owner can differ. The view search field and the palette behave the same in both modes.
- **Criteria and budgets**: criterion 19 holds in both modes. The `searchIssues` server budget applies to full-text search only; degraded search has p95 ≤ 300 ms on 10,000 issues, and results appear ≤ 500 ms after the last keystroke.

## Command palette

`⌘K` / `Ctrl+K` opens it from anywhere, including text fields. It is a 512 px dialog with an input and sectioned results, driven by ↑, ↓ and Enter; Escape closes it.

| Section | Contents | When |
|---|---|---|
| Issue actions | Change status…, Set priority…, Assign to…, Assign to me, Add label…, Set due date…, Move to project…, Copy ID / link / agent prompt, Watch, Archive, Delete… | An issue is open or issues are selected |
| Issues | Refs resolved by `resolveRef`, then up to 8 `searchIssues` results in the current scope | Input of 2+ characters, or a ref |
| Issues in other projects | Up to 5 results from the rest of the workspace | Scope is This project |
| Views and projects | Views, project names and keys that match | Input present |
| Commands | New issue, New view, New project (admins), Board / Table / Timeline / Calendar, Show archived, Toggle sidebar, Theme light / dark / system, Keyboard shortcuts | Always |
| Navigate | My issues, All issues, Inbox, Dashboards, Cycles, Initiatives, each project, settings sections | Always |
| Recent | The last 10 issues opened (`account.preferences` key `recentIssues`) | Empty input |

- **Scope**: a chip in the input toggles "This project" and "All projects". It defaults to This project inside a project and All projects elsewhere. Tab toggles it while the input has focus.
- Actions with a "…" open a second list in place (for example the statuses); Backspace on an empty input goes back.
- Live results wait 150 ms after the last keystroke.
- Guests see Issues, Views and projects, Navigate, Recent and the Copy actions.

## Keyboard shortcuts

The v1 set is fixed. It follows It's a Plan's `hotkeys.ts`, minus chat and agent-run keys, plus `mod+alt+k` for a new issue and arrow-key list navigation. `⌘` on macOS is `Ctrl` elsewhere.

| Keys | Action | Active |
|---|---|---|
| `⌘K` | Command palette | Everywhere, including text fields |
| `⌘⌥K` | New issue | Everywhere, including text fields |
| `N` | New issue | Outside text fields |
| `⌘B` | Toggle sidebar | Outside text fields (in editors it is Bold) |
| `F` | Open the Filter menu | In a view |
| `/` | Focus the view search field | In a view |
| `1` `2` `3` `4` | Board, Table, Timeline, Calendar | In a view |
| `↑` `↓` | Move focus between cards or rows; with the side panel open, open the previous or next issue | In a view |
| `←` `→` | Move focus between board columns | Board |
| `Enter` | Open the focused issue | In a view |
| `⌘A` | Select all loaded issues | Board, table |
| `⌘Z` | Undo the user's own last change ([05](05-issues.md#undo)) | Outside text fields |
| `S` | Project settings | In a project, admins |
| `I` | New initiative | Initiatives on |
| `B` | New project | Admins |
| `?` | Keyboard shortcuts list | Outside text fields |
| `Esc` | Close the top palette, menu, dialog or panel; then clear the selection; on a full issue page, go back to the view | Everywhere |
| `Enter` | Create the issue (new-issue title); commit the title (detail view) | That field |
| `⌘Enter` | Send the comment; create the issue from the new-issue dialog | Composer, dialog |

Rules that keep shortcuts clear of the browser's:

- Single-key shortcuts fire only with no `⌘`, `Ctrl` or `Alt` held (Shift only for `?`), with focus outside inputs, text areas, editors and selects, and with no menu or dialog open. So `⌘N`, `⌘F`, `⌘1`–`⌘9`, `⌘T` and `⌘W` always reach the browser.
- The modifier shortcuts are ones browsers let a page take: `Ctrl+K` (address-bar search in Chrome and Edge on Windows and Linux), `⌘B` / `Ctrl+B` (bookmarks in Firefox) and `⌘A` work when the page calls `preventDefault`.
- Known clash: in Firefox on macOS, `⌘⌥K` opens the Web Console and can't be taken by a page. There, `N` and the palette create issues. On Windows layouts where `AltGr` (`Ctrl+Alt`) plus K types a character, `Ctrl+Alt+K` is ignored while focus is in a text field.
- In the desktop (Tauri) shell there are no browser shortcuts to avoid.

## Issue open mode

- The user preference `issue.openMode` is `panel` (default) or `page`, set in Account → Preferences (stored in the account document, so it follows the account to every device and workspace, [03](03-domain-model.md#account-issueyardaccount)).
- In an installed drive app, the open mode belongs to the signed-in user’s local drive preferences. Connect retains `/d/<driveId>` in the address bar. The optional `iyPath` selects the workspace page and `iyIssue` identifies an issue by document ID. Old links with only `iyIssue` still work. Changing the page parameters cannot select a different drive.
- **Panel**: opening an issue adds `?issue=IY-42` to the current route; the view stays mounted underneath. The router drops a route's own params on navigation, so every `Link` in the app carries `issue` in its `search`, and the workspace layout types it with `validateSearch`. Opening adds one history entry; switching to another issue while the panel is open replaces it, so Back closes the panel instead of stepping through issues. Closing removes the parameter.
- **Page**: navigates to the issue route ([12](12-design-system.md)). Escape returns to the view it came from, or to the project's All tab.
- Middle-click and "Open in new tab" always open the full page in a new tab. `⌘`-click is selection, not open.
- `?issue=` accepts current keys, moved keys (the URL is rewritten to the current key), provisional keys and document ids. An issue that doesn't exist or that the viewer can't read shows the same "Issue not found", so restricted issues aren't revealed. A key whose number is `DELETED` shows "IY-42 was deleted".
- The panel reads the issue through Connect's reactor client ([architecture](02-architecture.md#read-path)): the browser reactor's copy on the web, the local Switchboard on the desktop. It opens without waiting for the index.

## Empty and loading states

| State | Shown |
|---|---|
| Loading | Skeleton columns or rows, only if loading takes longer than 150 ms |
| Project has no issues | "No issues yet", with New issue (`N`) and, for admins, "Connect a GitHub repository" to import GitHub issues |
| Filters match nothing | "No issues match these filters", with Clear filters (and Discard changes on an unsaved saved view) |
| Search matches nothing | "No issues match 'term'", with "Search all projects" when scoped to one project |
| My issues tab empty | "Nothing assigned to you", "You haven't created issues", or "No agent is working for you right now" |
| Timeline with no dated issues | "Add start or due dates to see issues here", with the undated rows below |
| Calendar month empty | The empty grid; the Unscheduled panel still lists issues |
| Index building | "Indexing 1,240 of 5,000 issues…" with progress from `indexStatus`; the views appear when done |
| Owner index unreachable in the browser | Explain which results are local. List synced issues with project, status and text filters. A synced issue opens even if the user has never visited it. Keep recent links available. |
| Query error | Inline error with Retry; the sidebar and open panel keep working |

## Performance budgets

Measured on the seeded workspaces of [16](16-testing-and-verification.md#shared-harnesses) (2,000 issues in one project across 6 statuses, 1,500 of them in Done; plus 10,000 issues across 8 projects). The baseline is a 2020-class laptop (Apple M1 or Intel Core i5 10th gen). Rows marked CI run in the `perf` job with a local Switchboard on the reference machine of [16](16-testing-and-verification.md#reference-machine), with calibrated budgets, and fail on three consecutive runs over budget. Rows marked Manual need a hosted Switchboard or a shaped network and are checked by hand before a release.

| Scenario | Budget | Measured |
|---|---|---|
| Board of 2,000 issues: navigation to first cards painted | ≤ 400 ms; `issueGroups` with first pages ≤ 150 ms server time | CI |
| Scrolling the 1,500-card Done column | No frame over 32 ms; at most 60 card elements mounted per column (virtualized with measured heights) | CI |
| Table of 10,000 rows: first paint | ≤ 500 ms; each 200-row page ≤ 100 ms server time | CI |
| `listIssues` and `issueGroups` | p95 ≤ 100 ms on 10,000 issues | CI |
| Drop on the board | Card at its new place in the frame after the drop; other open views updated ≤ 1 s | CI |
| Search and palette | Results ≤ 200 ms after the last keystroke (debounce included); `searchIssues` p95 ≤ 50 ms. [Degraded search](#degraded-search) has its own budget. | CI |
| Open the side panel | ≤ 150 ms from click for an issue held on the device (the browser reactor on the web, the local Switchboard on the desktop) | CI |
| Change made by another member appears | ≤ 2 s (another tab on the same Switchboard) | CI |
| Drop on the board, hosted Switchboard | Other open views updated ≤ 3 s | Manual |
| Change made by another member appears, hosted Switchboard | ≤ 5 s | Manual |
| First sync of a 10,000-issue workspace into a fresh device (browser or desktop replica), to the first list | ≤ 60 s on a 50 Mbit/s connection (P19; Q25 measures it) | Manual |
| Browser storage after that sync | ≤ 500 MB (P19) | Manual |

What 6.3.0-dev.17 doesn't meet today, measured by Q24 on a laptop ([02 "Drives"](02-architecture.md#drives)):

- **First sync.** A cold sync of a workspace drive into a fresh Connect-built reactor took 42 to 123 s at 500 documents and 2 to 4 minutes at 1,000, so the 60 s budget fails from about 500 documents, far below 10,000 issues.
- **Building the 10,000-issue dataset.** Bulk creation slows as the drive grows (about 1.1 s per document at 2,000 with 8 creations in flight), and a 10,000-document drive wasn't built within 30 minutes. Building it for every `perf` run doesn't fit a CI job.
- **Storage** after a 10,000-issue sync was unmeasured on dev.17. See [Q25](../spikes/q25/README.md) for the current test and results.

Every row marked CI passes on a laptop since 2026-12-08: the server rows in `tests/perf/server` and the browser rows in `tests/perf/ui`, both run by the `perf` job. The product owner kept every budget on 2026-12-02 and accepted the first-sync risk (P19). The budgets stay the target, and the gap goes to Powerhouse.

## Acceptance criteria

Each criterion starts with the milestone that delivers it ([build order](README.md#build-order)); `[manual]` marks one that can't run in CI.

1. [M2] All issues lists non-archived issues from every project the viewer can read.
2. [M2] Each My issues tab returns exactly the issues its fixed filter defines.
3. [M2] In workspace scope, "In Review" statuses from two projects form one board column; dropping an issue there sets its own project's In Review status, and a project without one refuses with a toast.
4. [M2] Switching from board to table and back restores each layout's own grouping and properties.
5. [M2] Editing filters on a saved view leaves the view document unchanged until Save; another member sees no change; Discard restores the saved state.
6. [M2] Save as new view creates a private view by default; only its owner can save it; Make shared can't be reversed.
7. [M2] A favorited view appears in the sidebar, for that user only.
8. [M2] The example filter set in this spec, sent to `listIssues` and matched on the client, selects the same issues, and both pass the shared parity tests.
9. [M2] "Assignee is not Bob" includes unassigned issues; "Assignee is me or nobody" works with `values: ["me", null]`.
10. [M2] A stored filter with an unknown field loads without that condition and shows "1 filter couldn't be read".
11. [M2] Display JSON missing keys renders with the defaults; `subGroup` equal to `group` becomes `none`.
12. [M2] The board loads all columns with counts and first pages in one `issueGroups` call and pages a column on scroll.
13. [M2] After the user changes an issue's status, the card moves at once and stays put when the index catches up; a change by someone else appears within the refresh budget without a reload.
14. [M2] Reordering within a column works only in manual ordering; moving across columns works in every ordering and dispatches the operation for the group field.
15. [M2] Dragging three selected cards to Done dispatches three `SET_STATUS` operations with ordered keys and offers a single Undo.
16. [M2] Bulk adding a label in workspace scope skips issues whose project lacks that label and lists them.
17. [M2] The context menu on a selection applies to every selected issue.
18. [M2] Typing `IY-42`, `iy-42` or a moved key in the palette shows that issue first.
19. [M2] Search ranks a title match above a comment-only match and shows a snippet with hits marked.
20. [M2] Every shortcut in the table works where stated, except `3`, `4` and `I`, which arrive with the timeline, the calendar and initiatives in M5 (criterion 39); no single-key shortcut fires while typing in a field, and the key handler does not call `preventDefault` for `⌘N`, `⌘T` or `⌘W`.
21. [M2] With `issue.openMode: panel`, opening an issue sets `?issue=`, Back closes the panel, and ↑/↓ step through the view's issues.
22. [M8] For a restricted project the viewer isn't in: All issues lists none of its issues, the palette finds none, and `?issue=` with one of its keys shows "Issue not found".
23. [M5] Timeline: dragging a bar shifts both dates by whole days with one `SET_DATES`; dragging an end changes only that date.
24. [M5] Calendar: moving an issue with start and due dates by due date keeps its duration; dropping it on Unscheduled clears only `dateField`.
25. [M8] A browser with the shell and drive cached can restart offline, filter synced issues, open a previously unvisited one and preserve a signed change for reconnect. A desktop's local Switchboard continues to serve its index.
26. [M10] The `perf` job of [16](16-testing-and-verification.md#ci-jobs) passes every budget marked CI in the table on the reference machine.
27. [M3] "Assigned to me" includes issues assigned to the viewer's mapped GitHub login; dragging three cards to Done asks once when any is GitHub-linked; `acme/api#12` or a GitHub issue URL in the palette shows the linked issue first.
28. [M8][manual] Against a hosted Switchboard, a drop reaches other open views within 3 s and another member's change appears within 5 s.
29. [M8][manual] A fresh device syncs the 10,000-issue workspace to its first list within 60 s on a 50 Mbit/s connection, and the browser then stores at most 500 MB.
30. [M2] Removing a saved condition on a saved view, without saving, shows the issues that condition excluded; restoring it by hand removes the tab's dot.
31. [M2] Expanding a group that is collapsed by default keeps it expanded after a reload; a status with no stored entry follows a later change of `collapsedByDefault`.
32. [M2] A board with a sub-group requests 20 cards per cell, and a grouping with more than 500 cells shows the "Too many groups" message.
33. [M2] Each row of the sub-issue table shows the cards it states for a parent with three children of which one matches the filters.
34. [M2] An issue created in this session appears in its column before its index row exists and raises the column's count by one; another member's operation on an issue doesn't start an overlay for it.
35. [M2] A new issue in a column of 1,500 cards, of which 50 are loaded, lands above the first card.
36. [M2] A drop that changes lane and column dispatches two operations, and one Undo restores both; Undo is not offered after another member changes the issue.
37. [M2] With `tsvector` unavailable, criterion 19 still passes, with the hits marked by the client.
38. [M2] With subscriptions blocked, a change by another member still appears within the refresh budget through the polling fallback.
39. [M5] The shortcuts `3`, `4` and `I` work where the table states.

## Later

Rebindable shortcuts; ICS feed of a view; keyboard drag and drop; multi-select in timeline and calendar; grouping by label; pinned board columns; WIP limits; public share links for views; view filters, layout and display encoded in the URL; running the full `issue-index` processor in a browser; saved searches with notifications.
