# Notifications and dashboards

This spec covers the inbox, watchers, mentions and desktop notifications; dashboards and their widgets; and the status history section on a ticket. Names follow [the domain model](03-domain-model.md). Notifications are written by the `notifier` processor and dashboards read the `ticket-index` tables through the index subgraph, both on the Switchboard that owns the workspace ([architecture](02-architecture.md)).

## Decisions

| # | Decision | Why |
|---|---|---|
| N1 | The inbox is workspace-level, not per project. | Feature inventory. One person works across projects. |
| N2 | Auto-watch is computed from ticket state. Only explicit choices are written, as `Ticket.watchers` entries through `WATCH` and `UNWATCH`. | The notifier writes index rows, never documents. Preferences apply without rewriting tickets, and no bot operations land on tickets. |
| N3 | One notification per person per operation, unique on `(address, source_operation_id)`. | Processors deliver at least once. |
| N4 | An agent is its own actor. The human it acts for is treated as the actor too, except for `plan_ready` and `mentioned`. | People aren't told about their own agents' routine work, but are called back when the agent needs them. |
| N5 | Mentions are stored as Markdown links, `[@Name](mention:0x…)`. `@handle` and `@0x…` text also counts. | Reads as "@Name" in any Markdown renderer, and survives renames. GitHub gets the form in [GitHub sync](08-github-sync.md#body-rendering). |
| N6 | Dashboards query the index at read time; nothing is pre-aggregated. | Same as It's a Plan. `status_history`, `ticket_cycles` and `activity` already hold the history. |
| N7 | Widgets are placed with `x, y, w, h` on a 12-column grid. | A single `width` and `position` can't express a resizable grid ([03](03-domain-model.md#view-ticket-landiaview-and-dashboard-ticket-landiadashboard)). |

## Notifications

### Event types

| Type | Produced by | Recipients | Inbox line |
|---|---|---|---|
| `assigned` | `ADD_ASSIGNEE` with a member address; assignees in `INIT_TICKET`; a remote assignee in `APPLY_REMOTE` that maps to a member | The new assignee | "Alice assigned you" |
| `mentioned` | A newly added member mention in a ticket description (`INIT_TICKET`, `SET_DESCRIPTION`, `APPLY_REMOTE`), a comment (`ADD_COMMENT`, `EDIT_COMMENT`; from GitHub, `IMPORT_REMOTE_COMMENT` and `APPLY_REMOTE_COMMENT_EDIT`), a plan body (`INIT_PLAN`, `UPDATE_PLAN`) or a plan comment (`ADD_PLAN_COMMENT`) | Each newly mentioned member | "Alice mentioned you in a comment" |
| `commented` | `ADD_COMMENT`, including replies and internal comments; `IMPORT_REMOTE_COMMENT` for a comment from GitHub | Effective watchers | "Alice commented: first line…" |
| `status_changed` | `SET_STATUS` or `APPLY_REMOTE` that changes `statusId` | Effective watchers | "Alice changed status: Todo → In Progress" |
| `reacted` | `ADD_REACTION` on a comment written by a person | The comment's author, once per reacting person per comment | "Alice reacted 👍 to your comment" |
| `plan_ready` | `INIT_PLAN` or `UPDATE_PLAN` that leaves `reviewStatus` at `READY` when it wasn't before | Effective watchers and member assignees of the ticket, and the human the signing agent acts for | "Vetra Code (for Alice) marked TL-42/P1 ready for review" |
| `plan_commented` | `ADD_PLAN_COMMENT` | The plan's author (a person, or the human an agent acts for) and, for a reply, everyone who commented in that thread | "Bob commented on TL-42/P1" |
| `agent_started` | `SET_AGENT` that sets `agent` to a different agent than before | Effective watchers and member assignees | "Vetra Code (for Alice) started working on TL-42" |
| `github_conflict` | `SET_CONFLICT` | Member assignees; if none, effective watchers; if none, workspace admins | "Title and labels changed on GitHub and here" |
| `sync_error` | `SET_SYNC_STATUS` where a repository's `lastError` goes from empty to set | Workspace owners and admins who can read the project | "Sync with acme/api failed: Bad credentials" |
| `edit_not_applied` | A stored `UPDATE_PLAN` or `SET_DESCRIPTION` that carries a `StaleRevision` error after sync (offline edit that lost the merge). Depends on open question [Q6](13-open-questions.md#powerhouse-behavior-to-verify); see [How the notifier works](#how-the-notifier-works). | Its author, or the human the signing agent acts for | "Your edit to TL-42/P1 didn't apply because the plan changed" |

A reaction notifies once per reacting person per comment: more emoji, or one removed and added again, stay quiet. If the author deleted that notification, the next new reaction notifies again. Plan comments have no reactions.

### Recipient rules

For each operation, in this order:

1. **Candidates** come from the table above.
2. **People only.** Agents never receive notifications. Assignees with only a `githubLogin` (no member) receive nothing.
3. **Remove the actor.** For a member's own key, that is the member. For an agent key, it is the agent and the human it acts for, except that the human stays a candidate for `plan_ready` and `mentioned`. For the bot, nobody is removed, except that a remote change by a GitHub user mapped to a member removes that member.
4. **Eligibility.** The recipient is a current workspace member (any roster, guests included) who can read the ticket's project, which for a restricted project means its roster.
5. **One per operation.** A person who qualifies for several types gets only the first in this order: `assigned`, `mentioned`, `plan_ready`, `github_conflict`, `agent_started`, `status_changed`, `plan_commented`, `commented`, `reacted`.

Bot-signed operations notify only through `APPLY_REMOTE`, `IMPORT_REMOTE_COMMENT`, `APPLY_REMOTE_COMMENT_EDIT`, `SET_STATUS` (automation), `SET_CONFLICT` and `SET_SYNC_STATUS`. Tickets created by the bot (GitHub import, Vetra Code migration) and records imported from Vetra Code notify nobody. A GitHub comment or comment edit whose `at` (its time on GitHub) is more than 24 hours before the notifier processes it is backfill and notifies nobody.

`sync_error` fires on the transition to an error, not on every failed poll. After the repository recovers (`lastError` empty again), the next failure notifies again, at most once per repository per 24 hours.

### Watchers and auto-watch

The effective watchers of a ticket come from one pure function, shared by Connect (the Watching toggle), the notifier and the MCP server:

1. **Auto-watch candidates** from the ticket's state: the creator; member assignees; comment authors; members mentioned in the description or in any comment. When the actor is an agent, the human it acts for stands in.
2. Keep candidates whose auto-watch is on: their `notifications.autoWatch` preference if set, else `Workspace.settings.autoWatch` (default `true`).
3. Remove everyone with a `Watcher {subscribed: false}` entry. An explicit unsubscribe sticks: later comments, assignments or mentions don't bring the person back.
4. Add everyone with a `Watcher {subscribed: true}` entry.
5. Keep only eligible people (recipient rule 4).

`WATCH {address}` and `UNWATCH {address}` write the explicit entries. The ticket header's **Watching** toggle shows the user's effective state and writes the opposite entry for them. **Manage watchers** lists effective watchers with the reason (Creator, Assignee, Commented, Mentioned, Added) and lets members add or remove anyone; guests may change only themselves (UI rule). The `ticket_watchers` index table keeps the explicit entries.

Because auto-watch is computed, changing the workspace default or a personal preference applies to every ticket, including past activity. It's a Plan stores a row at the time of the action instead; we accept the difference for a simpler model.

Settings → Notifications has **Auto-watch**: Workspace default, Always, Never (`notifications.autoWatch` = null, `true`, `false`). Workspace settings has the default for admins (`SET_WORKSPACE_SETTINGS`).

### Mentions

Forms recognized in Markdown (ticket descriptions, comments, plan bodies, plan comments):

| Form | Example | Usually written by |
|---|---|---|
| Member link (canonical) | `[@Alice Ng](mention:0x5290…69ee7)`, full 40 hex digits, lowercase | The editor's `@` picker |
| Agent link | `[@Vetra Code](mention:agent:<agentId>)` | The editor's `@` picker |
| Handle | `@alice` | People typing Markdown, agents, GitHub |
| Address | `@0x5290…69ee7`, full 40 hex digits | Anyone |

Rules:

- The link text is a snapshot. Renderers show the member's current display name and fall back to the snapshot.
- `@handle` resolves against `MemberProfile.handle` first, then `githubLogin`, ignoring case ([03](03-domain-model.md#workspace-ticket-landiaworkspace)). Text that resolves to no one stays plain.
- Nothing inside code spans, code blocks or another link's text is a mention, nor is `@` after a letter, digit, `.`, `_` or `-`, so `a@b.com` is not one.
- Agent mentions notify nobody. They are recorded in the `activity` row's summary so the [agent API](10-agent-api-and-vetra-code.md) can show an agent where it was mentioned.
- The editor warns when a mentioned member can't read the project ("Bob can't see this project"); no notification is created for them.
- Only newly added mentions notify. The notifier remembers which members each text has already notified, so saving the same text again stays quiet.
- Rendered mentions are chips that open the member's profile card.

GitHub: how mentions are written on push is defined in [GitHub sync](08-github-sync.md#body-rendering). Pulled text keeps `@login` as written; it resolves through the handle rule.

### How the notifier works

The notifier is a relational processor on the owning Switchboard. It reads ticket, plan, project, workspace and `reactor-group` documents.

- It registers with `startFrom: current`, so installing or upgrading never replays old history into inboxes. Operations whose `at` is more than 7 days older than the moment they are processed don't notify (long offline stretches, restored backups). Operations that carry an error are skipped, except a `StaleRevision` on `UPDATE_PLAN` or `SET_DESCRIPTION`, which produces `edit_not_applied`. That exception depends on processors receiving operations stored with an error, open question [Q6](13-open-questions.md#powerhouse-behavior-to-verify). If they don't, `edit_not_applied` is never created, and the writer's client shows the failure from its local list of failed writes only ([tickets](05-tickets.md#changes-that-didnt-apply)).
- For each operation it compares the operation and its `resultingState` with its own snapshot, works out recipients, then inserts notifications and updates the snapshot **in one transaction**. A redelivered operation finds the snapshot already updated and yields nothing; the unique `(address, source_operation_id)` key is the backstop. `source_operation_id` is the operation's id, which must stay the same when concurrent operations are reordered ([open questions](13-open-questions.md)).
- Private tables, read by nothing else:

| Table | Holds |
|---|---|
| `notifier_ticket` | ticket id, project id, status id, member assignees, agent id, effective watchers |
| `notifier_plan` | plan id, ticket id, review status, author address |
| `notifier_mentions` | document id, text key (`description`, `comment:<id>`, `plan`, `plan_comment:<id>`), address already notified |
| `notifier_access` | workspace rosters, project rosters, the auto-watch default |

- Rows are stored in the namespace of the drive that holds the source document, so a restricted project's notifications live with its drive. Inbox queries combine the caller's readable drives in the workspace.
- A notification stores ids and a small `payload` (emoji, from and to status, error text, repository, conflicting fields), never ticket titles or comment text. Titles and status are joined at query time, so a person who loses access sees nothing new about the ticket.
- The automation processor's daily timer purges deleted rows after 30 days and all rows after 180 days.
- If the notifier throws, it stops until retried, like every processor. Admins see "Notifications are paused" in the inbox with the error.

### Inbox

A workspace page with two panes: the list (at most 384 px) and the detail. Below 768 px the list fills the page and a selected item opens full width with a Back button. Sizes and routes are in the [design system](12-design-system.md).

**Toolbar:** "Inbox" with the unread count; a Filter menu with Type (multi-select), Project (multi-select), **Show read** (on by default) and **Show snoozed** (off); and a "…" menu with **Mark all as read**, **Delete all read** and **Delete all for completed tickets** (read and unread items of tickets in a completed or canceled status).

**Row:** actor avatar (an agent shows its icon with its human's avatar; GitHub and system events show their marks), ticket key and title (repository for `sync_error`), the inbox line, a project chip when the workspace has more than one project, relative time, and an unread dot. Read rows are dimmed. Snoozed rows, when shown, carry a clock and the wake time.

**Order:** newest first by the later of `created_at` and `snoozed_until`, so a snoozed item comes back at the top. Pages of 50, keyset-paged.

**Detail:** selecting a row marks it read and shows:

| Type | Detail pane |
|---|---|
| `assigned`, `status_changed`, `agent_started` | The ticket detail, the same component as the side panel ([views](06-views-and-navigation.md)) |
| `mentioned`, `commented`, `reacted` | The ticket detail scrolled to the comment (or the description) and highlighted |
| `plan_ready`, `plan_commented`, mentions in plans | The plan view ([plans](07-plans.md)) with the comment highlighted |
| `github_conflict` | The ticket detail with its conflict banner ([GitHub sync](08-github-sync.md)) |
| `sync_error` | The repository's sync card from project settings, with the error and Retry |

**Row actions** (hover buttons, the "…" button and right-click): Mark as read or unread; Snooze with **Tomorrow** (09:00 local), **Next week** (Monday 09:00 local) and **Pick date and time…**, or **Unsnooze** when snoozed; Delete. Snoozing hides the item until the chosen time and marks it unread, so it returns as new. Delete is soft (`deleted_at`) so a redelivered operation can't bring the row back.

**Selection:** Cmd/Ctrl-click toggles a row, Shift-click selects a range, Mod+A selects all loaded rows. The bulk bar offers Mark read, Mark unread, Snooze and Delete.

**Shortcuts** on the inbox page only: `J`/`K` or arrows move, `Enter` opens the full page, `U` toggles read, `H` opens Snooze, `Backspace` deletes. The global set is in [views](06-views-and-navigation.md).

**Badges:** the sidebar's Inbox item shows the unread count (unread, not snoozed, not deleted, still visible), capped at "99+". The workspace switcher marks other workspaces that have unread items. The document title becomes "(3) ticket-landia". The app icon badge shows the total across the workspaces this Connect is attached to; a workspace whose Switchboard can't be reached contributes its last known count.

Items are hidden when their ticket or plan was deleted, or when the user can no longer read it. Items for archived tickets stay, with an Archived tag.

### Index subgraph API

The caller's address always comes from the verified request identity, never from an argument, and mutations touch only the caller's rows.

| Field | Kind | Does |
|---|---|---|
| `inbox(filter: {types, projectIds, includeRead, includeSnoozed}, first, after)` | Query | A page of items with ticket key, title, status and project key, plan reference, actor display data and payload |
| `inboxCount` | Query | `unread` |
| `setNotificationsRead(ids, read)` | Mutation | Mark read or unread |
| `markAllNotificationsRead(filter)` | Mutation | Mark every match read |
| `snoozeNotifications(ids, until)` | Mutation | Snooze; `null` unsnoozes |
| `deleteNotifications(ids)` | Mutation | Soft delete |
| `deleteNotificationsWhere(kind: READ \| COMPLETED_TICKETS)` | Mutation | Bulk delete |
| `setUserPreference(key, value)` | Mutation | Write one `user_preferences` key |
| `inboxChanged` | Change feed | Ticks with `unread` and the newest `created_at` when the caller's rows change. Connect polls every 30 s if the feed is unavailable. |

### Desktop notifications

| Host | Mechanism |
|---|---|
| Connect in a browser or installed PWA | The Web Notification API, from an open tab |
| Desktop app (Tauri) | The Tauri notification plugin, from the webview. The window may be hidden. |

Neither shows anything while the app isn't running; background delivery is Later.

- **When:** Connect receives new unread items through `inboxChanged`. It shows a notification for each item whose type is enabled, that was created in the last 5 minutes, and that this device hasn't shown before (it keeps the newest shown `created_at` in local storage). Open tabs elect one tab through a `BroadcastChannel`, so each item shows once. Nothing shows while the window has focus on the inbox page.
- **Bursts:** more than 3 items within 10 seconds become one notification, "5 new notifications in Acme".
- **Content:** title "TL-42 · Fix login redirect"; body is the inbox line, plus the first 100 characters of the comment for `commented` and `mentioned`.
- **Click:** focuses the app, opens the inbox with the item selected, and marks it read.
- **Permission:** never asked on load. It is asked when the user turns on **Desktop notifications** in Settings → Notifications, or clicks **Turn on** in a one-time inbox banner ("Get desktop notifications for mentions and assignments?" with Turn on and Not now; dismissal is saved in `notifications.desktopPrompt`). If the browser or OS denies it, the setting says it is blocked and how to allow it; the app never asks again on its own.
- **Settings:** the on/off switch is per device (local storage), because permission is per device. Per-type toggles are per person, in `notifications.desktop.types`:

| On by default | Off by default |
|---|---|
| `assigned`, `mentioned`, `plan_ready`, `plan_commented`, `github_conflict`, `sync_error` | `commented`, `status_changed`, `reacted`, `agent_started` |

The inbox always receives every type; the toggles only control desktop notifications.

### Local and shared workspaces

| | Local workspace | Shared workspace |
|---|---|---|
| Notifier and inbox | On the user's own Switchboard | On the hosted Switchboard |
| Offline | Everything works. GitHub events arrive once sync can reach GitHub. | The inbox shows the last loaded list under an "Offline" banner. Read, snooze and delete are disabled. The badge keeps its last count. No desktop notifications. Events produced meanwhile appear on reconnect. |
| Read state | One machine | The same on all of the user's devices |
| Who notifies whom | Mostly agents, GitHub and automation, since the user's own actions never notify them | All members |

## Dashboards

### Model

A dashboard is a `ticket-landia/dashboard` document. `scope` is `WORKSPACE` or `PROJECT`. Workspace dashboards live in the workspace drive; a project's dashboards live in the drive that holds the project, so a restricted project's dashboards sync only to its roster ([02](02-architecture.md#drives)).

| Field | Rules |
|---|---|
| `name`, `icon` | Name 1–60 characters; icon from the fixed set |
| `scope` | Fixed at creation |
| `position` | Float; tab order within the scope |
| `layoutRevision` | Int; bumps on every `SET_LAYOUT` |
| `widgets` | Up to 50. Each is `{id, type, title, x, y, w, h, config}`: `0 ≤ x`, `x + w ≤ 12`, `w ≥ 2`, `h ≥ 2`, unique ids, `config` up to 16 KB. Unknown types are kept and render as "Unsupported widget". |

| Operation | Input | Notes |
|---|---|---|
| `INIT_DASHBOARD` | `name, icon?, scope, position, widgets?` | |
| `SET_DASHBOARD_DETAILS` | `name?, icon?` | |
| `SET_DASHBOARD_POSITION` | `position` | Drag to reorder tabs |
| `SET_LAYOUT` | `widgets, expectedRevision` | Replaces all widgets. `StaleRevision`, `InvalidWidgetGeometry`. |

Deleting a dashboard deletes its document. Members, admins and owners edit dashboards; guests view them.

### Dashboards page

The workspace and every project have a Dashboards page ([design system](12-design-system.md) for routes). Its tabs are the scope's dashboards in `position` order. "+" creates one (name and icon). A tab's menu has Rename, Duplicate, Add to favorites (the shared `favorites` list in `user_preferences`, see [planning](09-planning.md#favorites)) and Delete. The last tab viewed is remembered per scope in `user_preferences` (`dashboards.lastTab`).

With no dashboard documents, the scope shows a built-in **Overview** tab with a default layout. Saving an edit to it creates a document named "Overview".

| Scope | Default Overview layout |
|---|---|
| Project | Four `ticket_count` tiles (Open, In progress, Overdue, Completed in the last 7 days); `breakdown` by status; `throughput`; `burnup` of the active cycle when cycles are on; `recent_tickets`; `activity_feed` |
| Workspace | Four `ticket_count` tiles; `breakdown` by project; `throughput`; `initiative_progress`; `activity_feed` |

Widgets are borderless on the page background. A widget's menu outside edit mode has **Open as view** (count, breakdown and recent tickets open the matching ticket view) and **Refresh**.

### Edit layout

1. **Edit layout** (members) switches the dashboard to edit mode. Each widget gets a drag handle in its header, a resize corner, a settings button and a remove button.
2. **Add widget** opens a right-hand panel: the catalog grouped as Tickets, Planning and GitHub, with search, a description and a small preview per type. Clicking adds the widget at the first free spot at the bottom; dragging drops it on a cell, pushing others down.
3. The settings popover edits the title (blank shows the type's name) and the type's config.
4. **Save** sends one `SET_LAYOUT` with the revision the edit started from. **Discard** drops the draft. Leaving the page or switching tabs with unsaved changes asks "Discard layout changes?". The draft lives in memory only.
5. On `StaleRevision`, a dialog says someone changed the dashboard meanwhile and offers **Reload** (take theirs) or **Overwrite** (resend against the current revision).

Grid: 12 columns, 40 px rows, 24 px column gap, 16 px row gap, vertical compaction. Each type has a minimum height so its content fits without scrolling. Below 768 px the grid stacks into 2 columns ([design system](12-design-system.md)) and editing is disabled.

### Widget catalog

All filters use the view filter schema of [views](06-views-and-navigation.md). `measure` is `COUNT` or `POINTS`; Points uses `tickets.estimate`, counts unestimated tickets as 0, and falls back to Count for projects with estimates off. Counts leave out archived tickets unless a rule says otherwise.

| Type | Shows | Config (defaults) | Size | Index query |
|---|---|---|---|---|
| `ticket_count` | One number: tickets matching a filter | `filters` (open tickets), `measure` (`COUNT`) | 3×3 | `ticketCount(scope, filters, measure)` over `tickets` and the filter joins |
| `breakdown` | Bars per value | `by`: `STATUS`, `PRIORITY`, `ASSIGNEE`, `LABEL`, `PROJECT` (`STATUS`); `filters`; `measure` | 6×6 | `ticketBreakdown(scope, by, filters, measure)` → `{key, label, color, value}` |
| `throughput` | Created and completed per week | `weeks` 4–52 (12); `filters` | 6×6 | `throughput(scope, weeks, filters)` over `tickets.created_at` and `status_history` |
| `burnup` | Scope, started and completed per day with projected completion | `source`: `CYCLE`, `INITIATIVE`, `ALL` (`CYCLE`); `cycleId` or `"active"` (`"active"`); `initiativeId`; `days` 30–365 for `ALL` (90); `measure`; `forecastWeeks` 1–8 (4); `forecast`: `LINE` or `RANGE` (`RANGE`) | 6×6 | `burnup(scope, source, measure, days, forecastWeeks)` over `ticket_cycles`, `status_history`, `tickets` |
| `pulse` | Activity heatmap | `granularity`: `HOUR`, `DAY`, `WEEK` (`DAY`); `who`: `EVERYONE` or `ME`; `filters` | 12×5 | `pulse(scope, unit, columns, who, timeZone, filters)` over `activity` |
| `recent_tickets` | Latest tickets | `sort`: `CREATED` or `UPDATED`; `limit` 5–50 (10); `filters` | 6×7 | The ticket list query of [views](06-views-and-navigation.md) |
| `activity_feed` | Latest activity rows | `limit` (20); `actor` (anyone); `types` (all); `filters` | 6×7 | `activityFeed(scope, filters, actor, types, first, after)` over `activity` joined to `tickets`, keyset on `(at, id)` |
| `initiative_progress` | Initiatives with progress bar and health | `initiativeIds` (empty: Planned and Active ones in scope); `sort`: `TARGET`, `PROGRESS`, `HEALTH` | 6×6 | The initiative list query of [planning](09-planning.md#progress-and-health) |
| `github_sync_health` | Per bound repository: mode, last sync, last error, open issues, tickets with conflicts | `projectIds` (all, workspace scope) | 6×5 | `Project.repositories` and `Project.syncStatus` from the local project documents, plus `githubConflictCounts(scope)` over `tickets.has_conflict` |

Rules per widget:

- **breakdown:** in a project, `STATUS` lists every status in project order, empty ones included. In the workspace, `STATUS` groups by status category and `LABEL` by label name. A ticket counts once per assignee and once per label, and gets an Unassigned or No label bucket when it has none. `PROJECT` is offered only in the workspace.
- **throughput:** weeks start Monday, UTC. A ticket is completed at the start of the unbroken run of `COMPLETED`-category stretches it is still in. So a move between two completed statuses isn't a second completion, and a ticket reopened and closed again counts once, in the week of the last close. Archived tickets still count.
- **burnup:** the query's `source` is `{cycleId}`, `{initiativeId}` or `ALL`, from the config; the cycle detail uses it with `{cycleId}`. The day values are those in [planning](09-planning.md#cycle-detail). `INITIATIVE` uses current membership (`tickets.initiative_id`) and draws the target date; `ALL` uses every ticket in scope over `days`. `"active"` is offered only in a project. The forecast takes whole weeks within the last `forecastWeeks` weeks, weighted from 1 (oldest) to n (latest): `velocity` is the weighted daily completion rate and `growth` the weighted daily scope rate, never below 0. With `remaining` = scope − completed today, `extra = growth × remaining / velocity`, `daysToGo = (remaining + extra) / velocity`, projected date = today + `daysToGo`, and the range is `daysToGo × 0.6` to `daysToGo × 1.4`. With no closings in the window, or nothing left, the widget says so instead of drawing a line. The future part of the axis stops at the later of the target date and the projected date, capped at twice the history's length.
- **pulse:** counts `activity` rows per bucket in the viewer's time zone. `HOUR`: each column is a day and its rows are hours 0–23. `DAY`: each column is a week and its rows are weekdays. `WEEK`: each column packs consecutive weeks. The number of columns fits the widget width. `ME` matches `actor_address`, so it includes the viewer's agents.

### Permissions and restricted projects

- Every widget query goes through the index subgraph, which limits rows to drives the viewer can read ([identity](04-identity-and-access.md#enforcement)). Two people viewing one workspace dashboard can see different numbers.
- Breakdown by project, initiative progress and the GitHub widget list only projects the viewer can read.
- A widget whose config names a project, cycle or initiative the viewer can't read shows "You don't have access to this data" and no numbers.
- Widget configs are document data that syncs to everyone who can read the drive, so names inside filters aren't secret. That is why project dashboards live in the project's drive.

### Freshness and offline

Widgets load independently; a failed one shows its error and Retry. Queries re-run when the index subgraph's change feed ticks for the scope (debounced 5 s) and when the tab regains focus. Widgets that depend on the clock (`pulse`, `burnup`, `initiative_progress`) also refresh every 5 minutes.

Local workspaces always have their dashboards. In a shared workspace offline, widgets keep their last data under "Offline · updated 10:42"; on a first load offline the page says dashboards need a connection to the workspace server. Layout edits still work offline, because they are document operations; new widgets show placeholders until the connection returns.

## Status history on a ticket

A **Status history** section in the ticket detail, above the activity, appears once the ticket has been in two or more statuses.

- **Compact view:** one bar split by each status's share of the ticket's life, in status colors, with Lead time and Cycle time beneath. Hovering a segment shows the status, its total time and how many separate stretches it had.
- **Timeline view:** one lane per status, in project order (deleted statuses last, named from history), with each stretch placed on a shared time axis. Hovering a stretch shows its start, end and duration.
- The heading collapses the section; a header button switches views. Defaults come from `user_preferences` (`ticket.statusHistory`: open or collapsed, compact or timeline). Changes made on one ticket aren't saved.

| Metric | Definition |
|---|---|
| Time in status | Sum of the ticket's stretches in that status. The open stretch counts up to now. |
| Time in current status | Now minus `entered_at` of the open stretch. Views use the same figure for the "time in status" card property. |
| Lead time | `createdAt` to the first entry into a `COMPLETED`-category status |
| Cycle time | The first entry into a `STARTED`-category status to that same moment. Empty if the ticket never started. |

Lead and cycle time stay empty until the ticket is completed. The data comes from `statusHistory(ticketId)` over `status_history`, whose `category` is captured when the stretch starts, so later status deletions or renames don't change past figures. Clock skew between offline writers can make a stretch negative; it counts as 0. In a shared workspace offline, the section says it needs a connection.

## Acceptance criteria

1. Bob assigns Alice: Alice gets one `assigned`; Bob gets nothing.
2. A comment that mentions a watcher gives them `mentioned` and not also `commented`.
3. Alice unwatches a ticket, then comments on it: she is still not watching and gets no `commented` for later comments.
4. With the workspace auto-watch default off, a member who comments isn't watching; after they set Auto-watch to Always, they are.
5. Delivering the same operation to the notifier twice creates one row.
6. Editing a comment to add `@bob` notifies Bob once; saving the comment again doesn't.
7. `@alice` in a comment pulled from GitHub notifies the member whose handle or GitHub login is `alice`.
8. An agent marking a plan Ready notifies the human it acts for and the ticket's watchers; that agent's comments don't notify its human.
9. No agent ever appears as a recipient.
10. A member outside a restricted project gets no notification about its tickets, and a member who loses access no longer sees earlier ones.
11. Importing a repository with 200 issues and their comments creates no notifications.
12. A failing repository sync notifies owners and admins once; repeated failed polls don't; recovery followed by a new failure notifies again.
13. A snoozed item is hidden until its time, then returns unread at the top of the list.
14. "Delete all for completed tickets" removes read and unread items of completed and canceled tickets only, and redelivered operations don't recreate them.
15. The sidebar badge, document title and app icon badge match `inboxCount` within 30 seconds of a change.
16. No permission prompt appears on first launch. With desktop notifications on, only enabled types show, and clicking one opens and marks the item.
17. In a shared workspace offline, the inbox is read-only under a banner and works again after reconnecting.
18. Edit layout, add a widget, resize another, Save: one `SET_LAYOUT` operation; Discard restores the saved layout.
19. Two members saving the same dashboard's layout: the second gets the Reload / Overwrite dialog.
20. A workspace dashboard viewed by a member without access to a restricted project shows numbers without that project, and a widget configured on that project shows the no-access message.
21. Throughput counts a ticket closed, reopened and closed again once, in the week of the last close.
22. For a fixture series, the burn-up projected, optimistic and pessimistic dates match the formula.
23. A ticket that went Todo → In Progress → Done shows lead and cycle time as defined; a ticket that has only been in Backlog shows no Status history section.

## Later

- Email, Slack, Telegram, Discord and web push delivery (needs a hosted server and an outbound queue).
- Desktop notifications while the app isn't running, raised by the desktop Switchboard.
- Inbox grouping per ticket; an archive separate from delete.
- Notifications for initiative updates and cycle starts and ends.
- Per-project notification preferences and per-type inbox muting.
- Hiding ticket titles in desktop notifications.
- Agent run widgets (runs, health, workload) and webhook health.
- Custom widget SQL or a query builder.
- Lead and cycle time distribution widgets, cumulative flow diagram.
- Public dashboard links and scheduled digests.
