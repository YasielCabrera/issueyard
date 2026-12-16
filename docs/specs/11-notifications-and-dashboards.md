# Notifications and dashboards

This spec covers the inbox, watchers, mentions and desktop notifications; dashboards and their widgets; and the status history section on an issue. Names follow [the domain model](03-domain-model.md). Notifications are written by the `notifier` processor and dashboards read the `issue-index` tables through the index subgraph, both on the Switchboard that owns the workspace ([architecture](02-architecture.md)). The signatures of the inbox and widget fields are in [18](18-index-api.md#schema); this spec says what they do.

## Decisions

| # | Decision | Why |
|---|---|---|
| N1 | The inbox is workspace-level, not per project. | Feature inventory. One person works across projects. |
| N2 | Auto-watch is computed from issue state. Only explicit choices are written, as `Issue.watchers` entries through `WATCH` and `UNWATCH`. | The notifier writes index rows, never documents. A changed auto-watch setting applies without rewriting issues, and no bot operations land on issues. |
| N3 | One notification per person per operation, unique on `(address, source_operation_id)`. | Processors deliver at least once. |
| N4 | An agent is its own actor. The human it acts for is treated as the actor too, except for `plan_ready` and `mentioned`. | People aren't told about their own agents' routine work, but are called back when the agent needs them. |
| N5 | Mentions are stored as Markdown links, `[@Name](mention:0x…)`. `@handle` and `@0x…` text also counts. | Reads as "@Name" in any Markdown renderer, and survives renames. GitHub gets the form in [GitHub sync](08-github-sync.md#body-rendering). |
| N6 | Dashboards query the index at read time; nothing is pre-aggregated. | Same as It's a Plan. `status_history`, `issue_cycles` and `activity` already hold the history. |
| N7 | Widgets are placed with `x, y, w, h` on a 12-column grid. | A single `width` and `position` can't express a resizable grid ([03](03-domain-model.md#view-issueyardview-and-dashboard-issueyarddashboard)). |
| N8 | Personal auto-watch is stored per workspace, in `MemberProfile.autoWatch` (P37). | The notifier runs on the workspace's owner, which can't read an account document. An exception to "per-person state lives in the account" (P28). |

## Notifications

### Event types

| Type | Produced by | Recipients | Inbox line |
|---|---|---|---|
| `assigned` | `ADD_ASSIGNEE` with a member address; assignees in `INIT_ISSUE`; a remote assignee in `APPLY_REMOTE` that maps to a member | The new assignee | "Alice assigned you" |
| `mentioned` | A newly added member mention in an issue description (`INIT_ISSUE`, `SET_DESCRIPTION`, `APPLY_REMOTE`), a comment (`ADD_COMMENT`, `EDIT_COMMENT`; from GitHub, `IMPORT_REMOTE_COMMENT` and `APPLY_REMOTE_COMMENT_EDIT`), a plan body (`INIT_PLAN`, `UPDATE_PLAN`) or a plan comment (`ADD_PLAN_COMMENT`) | Each newly mentioned member | "Alice mentioned you in a comment" |
| `commented` | `ADD_COMMENT`, including replies and internal comments; `IMPORT_REMOTE_COMMENT` for a comment from GitHub | Effective watchers | "Alice commented: first line…" |
| `status_changed` | `SET_STATUS` or `APPLY_REMOTE` that changes `statusId` | Effective watchers | "Alice changed status: Todo → In Progress" |
| `reacted` | `ADD_REACTION` on a comment written by a person | The comment's author, once per reacting person per comment | "Alice reacted 👍 to your comment" |
| `plan_ready` | `UPDATE_PLAN` that moves `reviewStatus` to `READY` | Effective watchers and member assignees of the issue, and the human the signing agent acts for | "Claude Code (for Alice) marked IY-42/P1 ready for review" |
| `plan_commented` | `ADD_PLAN_COMMENT` | The plan's author (a person, or the human an agent acts for) and, for a reply, everyone who commented in that thread | "Bob commented on IY-42/P1" |
| `agent_started` | `SET_AGENT` that sets `agent` to a different agent than before | Effective watchers and member assignees | "Claude Code (for Alice) started working on IY-42" |
| `github_conflict` | `SET_CONFLICT` | Member assignees; if none, effective watchers; if none, workspace admins | "Title and labels changed on GitHub and here" |
| `sync_error` | `SET_SYNC_STATUS` where a repository's `lastError` goes from empty to set | Workspace owners and admins who can read the project | "Sync with acme/api failed" |
| `edit_not_applied` | A stored `UPDATE_PLAN` or `SET_DESCRIPTION` that carries a `StaleRevision` error after sync (offline edit that lost the merge). Depends on open question [Q6](13-open-questions.md#powerhouse-behavior-to-verify); see [How the notifier works](#how-the-notifier-works). | Its author, or the human the signing agent acts for | "Your edit to IY-42/P1 didn't apply because the plan changed" |
| `forged_operation` | A bot-only operation that the workspace's bot key didn't sign, an applied roster operation the bot didn't sign ([How the notifier works](#how-the-notifier-works)), or a document whose policy, when the bot adopts it, isn't the template or names a `creator` ([14 §4](14-security.md#4-authorization-invariants)) | Workspace owners and admins | "A forged system operation on IY-42 was ignored" |
| `sync_stuck` | The notifier's hourly sync watch, for each document that has been in sync `ERROR` for over an hour ([02](02-architecture.md#side-effects), [14 §10](14-security.md#10-sync-safety)). No operation produces it. | Workspace owners and admins who can read the document | "IY-42 can't sync: a change is stuck" |

A reaction notifies once per reacting person per comment: more emoji, or one removed and added again, stay quiet. If the author deleted that notification, the next new reaction notifies again. Plan comments have no reactions.

### Recipient rules

For each operation, in this order:

1. **Candidates** come from the table above.
2. **People only.** Agents never receive notifications, even when an agent's id or app key sits in a roster. Assignees with only a `githubLogin` (no member) receive nothing.
3. **Remove the actor.** For a member's own key, that is the member. For an agent key, it is the agent and the human it acts for, except that the human stays a candidate for `plan_ready` and `mentioned`. For the bot, nobody is removed, except that a remote change by a GitHub user mapped to a member removes that member.
4. **Eligibility.** The recipient is a current workspace member (any roster, guests included) who can read the issue's project, which for a restricted project means its roster.
5. **One per operation.** A person who qualifies for several types gets only the first in this order: `assigned`, `mentioned`, `plan_ready`, `github_conflict`, `agent_started`, `status_changed`, `plan_commented`, `commented`, `reacted`.

Bot-signed operations notify only through `APPLY_REMOTE`, `IMPORT_REMOTE_COMMENT`, `APPLY_REMOTE_COMMENT_EDIT`, `SET_STATUS` (automation), `SET_CONFLICT` and `SET_SYNC_STATUS`. Issues created by the bot (GitHub import) notify nobody. A GitHub comment or comment edit whose `at` (its time on GitHub) is more than 24 hours before the notifier processes it is backfill and notifies nobody.

`sync_error` fires on the transition to an error, not on every failed poll. After the repository recovers (`lastError` empty again), the next failure notifies again, but only when the last `sync_error` for that repository is at least 24 hours old. A failure inside those 24 hours is not announced.

### Watchers and auto-watch

The effective watchers of an issue come from one pure function, shared by Connect (the Watching toggle), the notifier and the MCP server:

1. **Auto-watch candidates** from the issue's state: the creator; member assignees; comment authors; members mentioned in the description or in any comment. When the actor is an agent, the human it acts for stands in.
2. Keep candidates whose auto-watch is on: their `MemberProfile.autoWatch` in this workspace if it is set, else `WorkspaceSettings.autoWatch` (default `true`).
3. Remove everyone with a `Watcher {subscribed: false}` entry. An explicit unsubscribe sticks: later comments, assignments or mentions don't bring the person back.
4. Add everyone with a `Watcher {subscribed: true}` entry.
5. Keep only eligible people (recipient rule 4).

`WATCH {address}` and `UNWATCH {address}` write the explicit entries. The issue header's **Watching** toggle shows the user's effective state and writes the opposite entry for them. **Manage watchers** lists effective watchers with the reason (Creator, Assignee, Commented, Mentioned, Added). Admins and owners add or remove anyone there. Members and guests see the list and change only themselves: `WATCH` and `UNWATCH` for another address are admin-only operations ([03](03-domain-model.md#issue-issueyardissue), [14 §4](14-security.md#4-authorization-invariants)). The UI and the `watchAction` helper refuse another address for a member or guest. The issue policy can't compare an operation's input with its signer, so a raw client can still write one. The `issue_watchers` index table keeps the explicit entries.

Because auto-watch is computed, changing the workspace default or a member's own setting applies to every issue of that workspace, including past activity. It's a Plan stores a row at the time of the action instead; we accept the difference for a simpler model.

Personal auto-watch is per workspace (P37). It is the one per-person setting that isn't in `account.preferences`, because the notifier runs on the workspace's owner and can't read an account document:

- Workspace settings → Your profile has **Auto-watch** for the signed-in member: Workspace default, Always, Never (`MemberProfile.autoWatch` = null, `true`, `false`). The `setAutoWatch` mutation writes it through the bot ([18](18-index-api.md#administrative-mutations)), so the control needs a connection to the owner.
- Owners and admins set the workspace default under Workspace settings → General → Member defaults (`SET_WORKSPACE_SETTINGS`).
- A member of two workspaces has one setting in each.

### Mentions

Forms recognized in Markdown (issue descriptions, comments, plan bodies, plan comments):

| Form | Example | Usually written by |
|---|---|---|
| Member link (canonical) | `[@Alice Ng](mention:0x5290…69ee7)`, full 40 hex digits, lowercase | The editor's `@` picker |
| Agent link | `[@Claude Code](mention:agent:<agentId>)` | The editor's `@` picker |
| Handle | `@alice` | People typing Markdown, agents, GitHub |
| Address | `@0x5290…69ee7`, full 40 hex digits | Anyone |

Rules:

- The link text is a snapshot. Renderers show the member's current display name and fall back to the snapshot.
- `@handle` resolves against `MemberProfile.handle` first, then `githubLogin`, ignoring case ([03](03-domain-model.md#workspace-issueyardworkspace)). Text that resolves to no one stays plain.
- Nothing inside code spans, code blocks or another link's text is a mention, nor is `@` after a letter, digit, `.`, `_` or `-`, so `a@b.com` is not one.
- Agent mentions notify nobody. They are recorded in the `activity` row's summary so the [agent API](10-agent-api.md) can show an agent where it was mentioned.
- The editor warns when a mentioned member can't read the project ("Bob can't see this project"); no notification is created for them.
- Only newly added mentions notify. The notifier remembers which members each text has already notified, so saving the same text again stays quiet.
- Rendered mentions are chips that open the member's profile card.

GitHub: how mentions are written on push is defined in [GitHub sync](08-github-sync.md#body-rendering). Pulled text keeps `@login` as written; it resolves through the handle rule.

### How the notifier works

The notifier is a relational processor on the owning Switchboard. It reads issue, plan, project, workspace and `reactor-group` documents.

- It registers with `startFrom: current`, so installing or upgrading never replays old history into inboxes (for a document it hasn't seen yet, the first edit of a comment, description or plan only records its mentions, because an old mention can't be told from a new one), and with `replayState: "exact"`, so a replayed operation carries its own resulting state. Operations whose `at` is more than 7 days older than their arrival at the owner don't notify (long offline stretches, restored backups); arrival time, not `at`, is the clock, because `at` is client-chosen ([14 §10](14-security.md#10-sync-safety)). Operations that carry an error are skipped, except a `StaleRevision` on `UPDATE_PLAN` or `SET_DESCRIPTION`, which produces `edit_not_applied`. That exception depends on processors receiving operations stored with an error, open question [Q6](13-open-questions.md#powerhouse-behavior-to-verify). If they don't, `edit_not_applied` is never created, and the writer's client shows the failure from its local list of failed writes only ([issues](05-issues.md#changes-that-didnt-apply)).
- For each operation it compares the operation and its `resultingState` with its own snapshot, works out recipients, then inserts notifications and updates the snapshot **in one transaction**. A redelivered operation finds the snapshot already updated and yields nothing; the unique `(address, source_operation_id)` key is the backstop. `source_operation_id` is the operation's id. It stays the same when concurrent operations are reordered, because the reactor derives it from the document, scope, branch and action id, never from the position ([Q5](../spikes/q05/README.md)). A merge that reorders lists an operation again under the same id at a new index; that redelivery finds the key taken and notifies nobody again.
- The notifier keeps its own namespace, `Notifier`, which holds the `notifications` table of [03](03-domain-model.md#index-tables) and the private tables below. The index subgraph reads `notifications` through `subgraph.relationalDb` and writes it only through the notifier module's functions.
- Private tables, read by nothing else:

| Table | Holds |
|---|---|
| `notifier_issue` | issue id, workspace id, project id, status id, member assignees, agent id, effective watchers, `head_index`: the index of the last operation applied, so an older redelivery doesn't change the snapshot |
| `notifier_plan` | plan id, issue id, review status, author address, `head_index` as above |
| `notifier_mentions` | document id, text key (`description`, `comment:<id>`, `plan`, `plan_comment:<id>`), address already notified |
| `notifier_access` | A cache of the workspace, project and roster documents, keyed by `(kind, id)`: the rosters, the workspace's auto-watch default, each member's `autoWatch`, the registered agents and the bot key |
| `notifier_errors` | The failed operation (`entry`), its workspace id, the error and the time. Rows older than 30 days are deleted. |
| `notifier_repository` | Repository id, its last sync error and when `sync_error` last notified for it: the transition and 24-hour rule above |
| `notifier_sync_errors` | Document id and when the sync watch first saw it in `ERROR` |

- `notifier_access` follows the workspace document, so a `setAutoWatch` or a new default applies from the next operation the notifier handles. The notifier takes roster membership only from the bot's `ADD_MEMBER` and `REMOVE_MEMBER`. An applied roster operation signed by anyone else raises `forged_operation`, and a bot-signed roster operation of another type changes nothing.
- Rows carry `workspace_id`, and the `drive_id` of the drive that holds the source document, so a restricted project's notifications are filtered with its drive. Every inbox field takes `workspaceId` and combines the caller's readable drives in that workspace.
- A notification stores ids and a small `payload`, never issue titles or comment text ([What each type stores and opens](#what-each-type-stores-and-opens)). Titles and status are joined at query time, so a person who loses access sees nothing new about the issue.
- **Sync watch.** An hourly interval in the notifier factory finds the documents in sync `ERROR` and writes one `sync_stuck` row per recipient and document for each one that has been there for over an hour, for the workspaces this Switchboard owns. The platform gives no time at which a document entered `ERROR`, so the notifier lists the dead letters with `syncManager.listDeadLetters` (the subgraph's `onSetup` installs the lister) and records in `notifier_sync_errors` when it first saw each document. It runs again every hour while the document stays stuck; the dedupe key keeps that to one notification a day.
- The automation processor's daily timer purges deleted rows after 30 days and all rows after 180 days.
- Like every processor, the notifier never lets an error escape ([02](02-architecture.md#side-effects)): a failing job is recorded in its own error row and skipped, and admins see "Notifications are paused" in the inbox with how many failed, Retry, and a button that copies that error ([12 §4.8](12-design-system.md#48-failures)). Retry calls `retryNotifier` ([18](18-index-api.md#administrative-mutations)), which runs the failed operations of the workspace again, oldest first. A retried operation can notify, and it never rewinds a snapshot: an operation older than the snapshot's `head_index` leaves the snapshot as it is. A failed job belongs to the workspace of its document; admins see and retry only their workspace's jobs, and a job whose workspace couldn't be told shows to nobody and is pruned after 30 days.

### What each type stores and opens

Every row has the recipient's `address`, `workspace_id`, `project_id` when the source belongs to a project, the actor columns and `source_operation_id`. The table lists the other ids a type sets, the keys of its `payload`, what makes a row unique, and what the inbox shows in the detail pane.

Every type is unique on `(address, source_operation_id)` (N3). Unless the table says otherwise, `source_operation_id` is the id of the operation that produced the row.

| Type | Ids set | `payload` | Dedupe key | Detail pane |
|---|---|---|---|---|
| `assigned` | `issue_id` | — | The operation | The issue detail, the same component as the side panel ([views](06-views-and-navigation.md#issue-open-mode)) |
| `mentioned` | `issue_id`; `comment_id` for a comment or plan comment; `plan_id` for a plan or plan comment | `in`: `description`, `comment`, `plan` or `plan_comment` | The operation, and `notifier_mentions`: once per member per text | The issue detail scrolled to the comment or the description, highlighted. For a plan or plan comment, the plan view ([plans](07-plans.md)) with the comment highlighted. |
| `commented` | `issue_id`, `comment_id` | `reply`, `internal` (booleans) | The operation | The issue detail scrolled to the comment, highlighted |
| `status_changed` | `issue_id` | `fromStatusId`, `toStatusId` | The operation | The issue detail |
| `reacted` | `issue_id`, `comment_id` | `emoji` | The operation, and at most one undeleted row per recipient, comment and reacting person | The issue detail scrolled to the comment, highlighted |
| `plan_ready` | `issue_id`, `plan_id` | `revision` | The operation | The plan view |
| `plan_commented` | `issue_id`, `plan_id`, `comment_id` | `reply` (boolean) | The operation | The plan view with the comment highlighted |
| `agent_started` | `issue_id` | `agentId` | The operation | The issue detail |
| `github_conflict` | `issue_id` | `fields` (the conflicting field names) | The operation | The issue detail with its conflict banner ([GitHub sync](08-github-sync.md)) |
| `sync_error` | None | `repositoryId`, `repository` (`owner/name`), `error` | The operation, and at most one per repository per 24 hours | Why the sync failed and what to do next, with a button that copies the stored error ([12 §4.8](12-design-system.md#48-failures)) |
| `edit_not_applied` | `issue_id`; `plan_id` for a plan edit | `target`: `description` or `plan`; `error` (the error code) | The failed operation | The issue detail or the plan view, with "Changes that didn't apply" open on that change ([issues](05-issues.md#changes-that-didnt-apply)) |
| `forged_operation` | `issue_id` or `plan_id` when the document is one | `documentId`, `documentType`, `operationType` | The forged operation | A summary: the operation type, the signer's address and app key, the time, and a link to the document. The operation was ignored, so there is nothing to undo. |
| `sync_stuck` | `issue_id` or `plan_id` when the document is one | `documentId`, `documentType`, `since` (when the notifier first saw the document in `ERROR`) | No operation. `source_operation_id` is `sync_stuck:<document id>:<UTC date>`, which gives one row per recipient, document and day. | The document's sync state: since when, and the stuck change when the owner reports one. An address in `ADMINS` gets **Clear** (`clearDeadLetter`, [18](18-index-api.md#administrative-mutations)); other admins see that the operator of the Switchboard has to clear it. |

- **Actor.** The actor columns hold who caused the event. For `forged_operation` that is the signer of the forged operation. For `sync_error`, `sync_stuck` and `edit_not_applied` it is the bot, and the row shows the system mark.
- **Excerpt.** The first line that `commented` and a `mentioned` in an issue comment show is not stored on the notification. The `issue-index` processor keeps it in the activity summary of `ADD_COMMENT` and `IMPORT_REMOTE_COMMENT`: the comment's first non-empty line, at most 140 characters. The `inbox` query reads it from `activity.summary` of the activity row whose `operation_id` equals the notification's `source_operation_id`, under the same read filter. An operation without an activity row has no excerpt, and the line reads without one: an edited comment, a description edit, a plan, and a plan comment, which adds no activity row ([07](07-plans.md#activity-on-the-issue)), so `plan_commented` and a mention in a plan comment carry none.

### Inbox

A workspace page with two panes: the list (at most 384 px) and the detail. Below 768 px the list fills the page and a selected item opens full width with a Back button. Sizes and routes are in the [design system](12-design-system.md).

**Toolbar:** "Inbox" with the unread count; a Filter menu with Type (multi-select), Project (multi-select), **Show read** (on by default) and **Show snoozed** (off); and a "…" menu with **Mark all as read**, **Delete all read** and **Delete all for completed issues** (read and unread items of issues in a completed or canceled status).

**Row:** actor avatar (an agent shows its icon with its human's avatar; GitHub and system events show their marks), issue key and title (repository for `sync_error`), the inbox line, a project chip when the workspace has more than one project, relative time, and an unread dot. Read rows are dimmed. Snoozed rows, when shown, carry a clock and the wake time.

**Order:** newest first by the later of `created_at` and `snoozed_until`, so a snoozed item comes back at the top. Pages of 50, keyset-paged.

**Detail:** selecting a row marks it read, puts `?item=<id>` in the URL and shows the detail pane of its type ([What each type stores and opens](#what-each-type-stores-and-opens)). Opening `/$workspace/inbox?item=<id>` selects that item; an id that is deleted, hidden or not the caller's opens the inbox with nothing selected.

**Row actions** (hover buttons, the "…" button and right-click): Mark as read or unread; Snooze with **Tomorrow** (09:00 local), **Next week** (Monday 09:00 local) and **Pick date and time…**, or **Unsnooze** when snoozed; Delete. Snoozing hides the item until the chosen time and marks it unread, so it returns as new. Delete is soft (`deleted_at`) so a redelivered operation can't bring the row back.

**Selection:** Cmd/Ctrl-click toggles a row, Shift-click selects a range, Mod+A selects all loaded rows. The bulk bar offers Mark read, Mark unread, Snooze and Delete.

**Shortcuts** on the inbox page only: `J`/`K` or arrows move, `Enter` opens the full page, `U` toggles read, `H` opens Snooze, `Backspace` deletes. The global set is in [views](06-views-and-navigation.md).

**Badges:** the sidebar's Inbox item shows the unread count (unread, not snoozed, not deleted, still visible), capped at "99+". The workspace switcher marks other workspaces that have unread items. The document title becomes "(3) Issueyard". The app icon badge shows the total across the workspaces this Connect is attached to; a workspace whose Switchboard can't be reached contributes its last known count. Whether a platform has an icon badge is [Q13](13-open-questions.md#powerhouse-behavior-to-verify); where it doesn't, there is none.

Items are hidden when their issue or plan was deleted, or when the user can no longer read it. Items for archived issues stay, with an Archived tag.

**Offline cache:** Connect keeps the last page of the inbox it loaded and the last count in IndexedDB, per workspace and account. That copy is what the inbox shows when the owner can't be reached ([Solo device versus hosted owner](#solo-device-versus-hosted-owner)). It is replaced on the next successful load and deleted on sign-out.

### Index subgraph API

The inbox fields are `inbox`, `inboxItem`, `inboxCount`, `notifierStatus`, the subscription `inboxChanged`, and the mutations `setNotificationsRead`, `markAllNotificationsRead`, `snoozeNotifications`, `deleteNotifications`, `deleteNotificationsWhere` and `retryNotifier`. Their arguments, result types and limits are in [18](18-index-api.md#schema) and [18](18-index-api.md#administrative-mutations). They are served by the workspace's owner ([18](18-index-api.md#endpoint-routing)).

- Every field takes `workspaceId`. The caller's address comes from the verified request identity, never from an argument, and the mutations touch only the caller's rows.
- `inbox` returns a page of items with the issue's key, title, status and project key, the plan reference, the actor, the payload and the excerpt.
- `inboxItem` returns one of the caller's own items by id, wherever it sits in the list: it serves `?item=<id>` beyond the first page. It returns null for an id that isn't the caller's or is deleted.
- `inboxCount` returns the unread count and the newest `created_at`.
- `notifierStatus` gives owners and admins the failed-job count, the newest error and its time, which is "Notifications are paused"; for anyone else it returns null. `retryNotifier` is the Retry button and returns how many failed jobs went through.
- `snoozeNotifications` with `until: null` unsnoozes. Delete is soft. `deleteNotificationsWhere` takes `READ` or `COMPLETED_ISSUES`, the two bulk deletes of the toolbar.
- `inboxChanged` pushes the count and the newest `created_at` when the caller's rows in that workspace change. Connect then loads the new items with `inbox`. If the subscription drops, Connect polls `inboxCount` every 30 s.

### Desktop notifications

| Host | Mechanism |
|---|---|
| Connect in a browser or installed PWA | The Web Notification API, from an open tab |
| Desktop app (Tauri) | Native notifications from the shell. The webview's own `Notification.requestPermission()` answers `denied` with no prompt on macOS and Windows ([13](13-open-questions.md#already-checked-on-630-dev17), Q13), so Issueyard's copy of `ph-desktop-shell` adds `window.phDesktop.notify(title, body, onClick)`, which shows an OS notification through `notify-rust` ([PATCHES.md](../../hosts/desktop/shell/PATCHES.md)). The OS asks for permission on the first one. A click brings the window forward and runs `onClick`. `setAppBadge` exists and resolves; whether the icon draws it is checked by eye too. The window may be hidden. |

Neither shows anything while the app isn't running; background delivery is Later.

- **When:** Connect receives new unread items through `inboxChanged`. It shows a notification for each item whose type is enabled, that was created in the last 5 minutes, and that this device hasn't shown before (it keeps the newest shown `created_at` in local storage). Open tabs elect one tab through a `BroadcastChannel`, so each item shows once. Nothing shows while the window has focus on the inbox page.
- **Bursts:** more than 3 items within 10 seconds become one notification, "5 new notifications in Acme".
- **Content:** title "IY-42 · Fix login redirect"; body is the inbox line, plus the first 100 characters of the comment for `commented` and `mentioned`.
- **Click:** focuses the app and opens `/$workspace/inbox?item=<id>`, which selects the item and marks it read. A burst notification opens `/$workspace/inbox`.
- **Permission:** never asked on load. It is asked when the user turns on **Desktop notifications** in Account settings → Notifications, or clicks **Turn on** in a one-time inbox banner ("Get desktop notifications for mentions and assignments?" with Turn on and Not now; dismissal is saved in `notifications.desktopPrompt`). If the browser or OS denies it, the setting says it is blocked and how to allow it. In the desktop app the app itself needs no permission, so the switch and **Turn on** always work, and the setting says to allow Issueyard in the system's notification settings if none appear; the app never asks again on its own.
- **Settings:** the on/off switch is per device (local storage), because permission is per device. Per-type toggles are per person and account-wide, in `account.preferences` (`notifications.desktop.types`). Auto-watch is not on this page: it is per workspace ([Watchers and auto-watch](#watchers-and-auto-watch)).

| On by default | Off by default |
|---|---|
| `assigned`, `mentioned`, `plan_ready`, `plan_commented`, `github_conflict`, `sync_error`, `forged_operation`, `sync_stuck`, `edit_not_applied` | `commented`, `status_changed`, `reacted`, `agent_started` |

The inbox always receives every type; the toggles only control desktop notifications.

### Solo device versus hosted owner

| | Solo, one device | Owner is a hosted Switchboard (several devices or a team) |
|---|---|---|
| Notifier and inbox | On the owner, which is the device | On the owner (the account's home or the team's Switchboard); a replica runs no notifier |
| Offline | Everything works. GitHub events arrive once sync can reach GitHub. | The inbox shows the last loaded list, from its IndexedDB cache, under an "Offline" banner. Read, snooze and delete are disabled, and so is the Auto-watch setting. The badge keeps its last count. No desktop notifications. Events produced meanwhile appear on reconnect. |
| Read state | One machine | The same on all of the user's devices |
| Who notifies whom | Mostly agents, GitHub and automation, since the user's own actions never notify them | All members |

## Dashboards

### Model

A dashboard is an `issueyard/dashboard` document. `scope` is `WORKSPACE` or `PROJECT`. Workspace dashboards live in the workspace drive; a project's dashboards live in the drive that holds the project, so a restricted project's dashboards sync only to its roster ([02](02-architecture.md#drives)).

| Field | Rules |
|---|---|
| `name`, `icon` | Name 1–60 characters; icon from the fixed set |
| `scope` | Fixed at creation |
| `position` | Float; tab order within the scope |
| `layoutRevision` | Int; bumps on every `SET_LAYOUT` |
| `widgets` | Up to 50. Each is `{id, type, title, x, y, w, h, config}`: `0 ≤ x`, `0 ≤ y`, `x + w ≤ 12`, `w ≥ 2`, `h ≥ 2`, unique ids, `config` up to 16 KB ([Widget config](#widget-config)). Unknown types are kept and render as "Unsupported widget". |

| Operation | Input | Notes |
|---|---|---|
| `INIT_DASHBOARD` | `name, icon?, scope, position, widgets?` | |
| `SET_DASHBOARD_DETAILS` | `name?, icon?` | |
| `SET_DASHBOARD_POSITION` | `position` | Drag to reorder tabs |
| `SET_LAYOUT` | `widgets, expectedRevision` | Replaces all widgets. `StaleRevision`, `InvalidWidgetGeometry`. |

Deleting a dashboard goes through the `deleteWorkspaceDocument` mutation (members, P18) and deletes its document. Members, admins and owners edit dashboards; guests view them.

### Widget config

A widget's `config` is `JSONText` holding one JSON object: `version` (1 today) and the keys of its type ([Widget catalog](#widget-catalog)).

- A missing key takes the catalog's default. An invalid value is read as the default, and so is a value the dashboard's scope doesn't offer: a project dashboard has no `PROJECT` breakdown, and a workspace burn-up offers no cycle source, since `"active"` needs a project, so its `source` defaults to `ALL`. A stored `CYCLE` source with an explicit `cycleId` (not `"active"`) is kept and works on a workspace dashboard.
- An unknown key is ignored when read and kept as it is when the layout is saved, so a setting written by a newer client survives an older client's save.
- An incompatible change to a type's config raises `version`, and the client upgrades older configs when it reads them. A `version` above what the client knows renders as "Unsupported widget", like an unknown type.
- `filters`, where a type has it, is one filter set of the [filter schema](06-views-and-navigation.md#filter-schema), with that schema's own `version` and read rules.

### Dashboards page

The workspace and every project have a Dashboards page ([design system](12-design-system.md) for routes). One toolbar row holds everything above the grid: the tabs on the left, then on the right the page's freshness and the edit controls.

Its tabs are the scope's dashboards in `position` order. "+" creates one (name and icon). The active tab has a menu with Rename, Duplicate, Add to favorites (the shared `favorites` list in `account.preferences`, see [planning](09-planning.md#favorites)) and Delete; the other tabs show only their name. When the tabs don't fit, the strip scrolls sideways and fades out before the right side. The last tab viewed is remembered per scope in `account.preferences` (`dashboards.lastTab`).

**Freshness.** Outside edit mode the toolbar shows a dot, "Updated 3 min ago" and a Refresh all button. The time is the oldest read among the page's loaded widgets, so it holds for all of them, and it counts up as time passes. While any widget shows data it couldn't refresh, the line is the offline one instead ("Offline · updated 10:42"). Refresh all loads every widget again; each widget's own Refresh stays in its menu. Below 860 px the toolbar keeps the dot and the button and drops the words.

**A dashboard with no widgets** says "This dashboard has no widgets yet" with one line of help. For a member it has an Add widget button, which starts edit mode and opens the Add widget panel. Others see the words without the button.

With no dashboard documents, the scope shows a built-in **Overview** tab with a default layout. It has no document, so its route uses the fixed id `overview`: `/$workspace/dashboards/overview` and `/$workspace/$projectKey/dashboards/overview` ([12 §6](12-design-system.md#6-route-map)). Saving an edit to it creates a document named "Overview" with these widgets, and the page moves to that document's route. Once the scope has a dashboard document, `overview` redirects to the last or first dashboard.

Default Overview layout, as `x, y, w, h` on the 12-column grid:

| Widget | Config | Project scope | Workspace scope |
|---|---|---|---|
| `issue_count` "Open" | `filters`: `statusCategory is_not [COMPLETED, CANCELED]` | 0, 0, 3, 2 | 0, 0, 3, 2 |
| `issue_count` "In progress" | `filters`: `statusCategory is [STARTED]` | 3, 0, 3, 2 | 3, 0, 3, 2 |
| `issue_count` "Overdue" | `filters`: `dueDate before today` and `statusCategory is_not [COMPLETED, CANCELED]` | 6, 0, 3, 2 | 6, 0, 3, 2 |
| `issue_count` "Completed in the last 7 days" | `filters`: `completed after today-7` | 9, 0, 3, 2 | 9, 0, 3, 2 |
| `breakdown` | `by: STATUS` in a project, `by: PROJECT` in the workspace | 0, 2, 6, 5 | 0, 2, 6, 5 |
| `throughput` | Defaults | 6, 2, 6, 5 | 6, 2, 6, 5 |
| `burnup` | `source: CYCLE`, `cycleId: "active"`. Only when the project has cycles on. | 0, 7, 6, 6 | — |
| `initiative_progress` | Defaults | — | 0, 7, 6, 6 |
| `recent_issues` | Defaults | 6, 7, 6, 6 with cycles on; 0, 7, 6, 6 with cycles off | — |
| `activity_feed` | Defaults | 0, 13, 12, 6 with cycles on; 6, 7, 6, 6 with cycles off | 6, 7, 6, 6 |

Every row of the default layout is full, with no gaps.

Widgets are borderless on the page background. A widget's header has its title and, in muted text, what it shows: words from its config ("by status", "last 12 weeks", "active cycle · points", "by last update", "planned and active"), then what its data adds (a breakdown's total, "56 issues" or points, when each issue is in one bar; the GitHub widget's repository count). A widget's menu outside edit mode has **Open as view** and **Refresh**. It shows when the pointer is over the widget or focus is in it, and always on a device without hover.

A widget whose filters match nothing says "No issues match this widget's filters." For a member it has an **Edit filters** button, which starts edit mode with that widget's settings open.

**Open as view** is offered on `issue_count`, `breakdown` and `recent_issues`. The number of an `issue_count` tile does the same: the whole tile is a button that opens its issues. It opens the scope's fixed tab, All issues for a workspace dashboard and the project's All tab for a project dashboard, with the widget's `filters` as that tab's unsaved overlay ([saved views](06-views-and-navigation.md#saved-views)). The overlay replaces the filters the tab had locally. Filters are not URL parameters, so the dashboard writes the overlay and then navigates. From there "Save as new view" keeps the result. A breakdown row opens the same way, with one more condition for its bar (see the breakdown rule below).

### Edit layout

1. **Edit layout** (members) switches the dashboard to edit mode. It sits at the end of the toolbar row; in edit mode Add widget, Save and Discard take its place, and the freshness line hides. Each widget gets a drag handle in its header, a resize corner, a settings button and a remove button.
2. **Add widget** opens a right-hand panel: the catalog grouped as Issues, Planning and GitHub, with search, a description and a small preview per type. Clicking adds the widget at the first free spot at the bottom; dragging drops it on a cell, pushing others down.
3. The settings popover edits the title (blank shows the type's name) and the type's config.
4. **Save** sends one `SET_LAYOUT` with the revision the edit started from. **Discard** drops the draft. Leaving the page or switching tabs with unsaved changes asks "Discard layout changes?". The draft lives in memory only.
5. On `StaleRevision`, a dialog says someone changed the dashboard meanwhile and offers **Reload** (take theirs) or **Overwrite** (resend against the current revision).

Grid: 12 columns, 40 px rows, 24 px column gap, 16 px row gap, vertical compaction. Dragging a widget, resizing it and dragging from the Add widget panel are pointer events on the grid; there is no drag-and-drop library. Each type has a minimum height so its content fits without scrolling. Below 768 px the grid stacks into 2 columns ([design system](12-design-system.md)) and editing is disabled.

### Widget catalog

All filters use the view filter schema of [views](06-views-and-navigation.md#filter-schema). `measure` is `COUNT` or `POINTS`; Points uses `issues.estimate`, counts unestimated issues as 0, and falls back to Count for projects with estimates off. Counts leave out archived issues unless a rule says otherwise.

The last column names the index field a widget reads; signatures are in [18](18-index-api.md#schema). The widget fields take a `WidgetQuery`: the workspace id, the project id on a project dashboard, the widget's `filters`, and the viewer's `today` and `timeZone`. `burnup` and `throughput` take today from the server's UTC date; `throughputDays`, `pulse` and the filters use the viewer's `today` and time zone.

| Type | Shows | Config (defaults) | Size | Reads |
|---|---|---|---|---|
| `issue_count` | One number: issues matching a filter | `filters` (open issues), `measure` (`COUNT`) | 3×2 | `issueCount`, over `issues` and the filter joins |
| `breakdown` | Bars per value | `by`: `STATUS`, `PRIORITY`, `ASSIGNEE`, `LABEL`, `PROJECT` (`STATUS`); `filters`; `measure` | 6×5 | `issueBreakdown`, one bar per value with key, label, color and value |
| `throughput` | Created and completed per day or week | `granularity` `DAY` (default) or `WEEK`; `days` 7–60 (12); `weeks` 4–52 (12); `filters` | 6×5 | `throughputDays` or `throughput`, over `issues.created_at` and `status_history` |
| `burnup` | Scope, started and completed per day with projected completion | `source`: `CYCLE`, `INITIATIVE`, `ALL` (`CYCLE`; `ALL` on a workspace dashboard); `cycleId` or `"active"` (`"active"`); `initiativeId`; `days` 30–365 for `ALL` (90); `measure`; `forecastWeeks` 1–8 (4); `forecast`: `LINE` or `RANGE` (`RANGE`) | 6×6 | `burnup`, over `issue_cycles`, `status_history` and `issues` |
| `pulse` | Activity heatmap | `granularity`: `HOUR`, `DAY`, `WEEK` (`DAY`); `who`: `EVERYONE` or `ME`; `filters` | 12×5 | `pulse`, over `activity` |
| `recent_issues` | Latest issues | `sort`: `CREATED` or `UPDATED`; `limit` 5–50 (10); `filters` | 6×6 | `listIssues` ([views](06-views-and-navigation.md#index-queries)) |
| `activity_feed` | Latest activity rows | `limit` (20); `actor` (anyone); `types` (all); `filters` | 6×6 | `activityFeed`, over `activity` joined to `issues`, keyset on `(at, id)` |
| `initiative_progress` | Initiatives with progress bar and health | `initiativeIds` (empty: Planned and Active ones in scope); `sort`: `TARGET`, `PROGRESS`, `HEALTH` | 6×6 | `initiatives` ([planning](09-planning.md#progress-and-health)) |
| `github_sync_health` | Per bound repository: mode, last sync, last error, open GitHub issues, issues with conflicts | `projectIds` (all, workspace scope) | 6×5 | `Project.repositories` and `Project.syncStatus` from the local project documents for mode and last error; last sync and open GitHub issues from the github-sync status route when the owner is reachable, else as of the last error change ([08](08-github-sync.md#idempotency)); plus `githubConflictCounts`, over `issues.has_conflict` |

Rules per widget:

- **issue_count** and every `filters`: the date field `completed` filters on the day an issue was completed, with the definition throughput uses below. It is what "Completed in the last 7 days" is built from, and it reads `status_history` ([filter schema](06-views-and-navigation.md#filter-schema)).
- **issue_count trend.** The index keeps history only for status category and creation, so a tile shows a trend only when its filters are exactly one condition that history answers: the `burnup` `ALL` series for open and started issues, and `throughputDays` for completed ones. `burnup` `ALL` honors only the scope, not `filters`, which is why a second condition rules the trend out.

  | Filters | Daily series | Delta |
  |---|---|---|
  | `match: all`, `statusCategory is_not [COMPLETED, CANCELED]` (either order) | scope − completed | last day − 7 days earlier, "vs last week" |
  | `statusCategory is [STARTED]` | started − completed | last day − 7 days earlier, "vs last week" |
  | `completed after today-N`, N from 1 to 30 | issues completed in the N days ending on day d, by the day each was last completed | last day − N days earlier, "vs previous N days" |
  | Anything else, the Overdue tile included | — | — |

  An open or started tile asks `burnup` with `source: ALL`, its `measure` and 38 `days` (30 sparkline points plus the week the delta looks back), so these tiles ask the same, and the page sends one request while it runs. A completed tile asks `throughputDays` without filters for two windows of days, or 30 points of one when that is more. Its windows are read today, so an issue reopened since then is in none of them, and both windows compare like with like. It counts issues, so a tile that measures points shows no trend. The number always comes from `issueCount`. When the trend fails, comes back empty, or its last day isn't the tile's number, the tile shows no trend. The delta line shows an arrow, the signed change with a real minus sign and the period words; the words drop out when the tile is narrower than 190 px, and the sparkline when it has less than 40 px. A tile whose filters hold `dueDate before today` and whose number is above 0 shows a "Late" pill.
- **breakdown:** in a project, `STATUS` lists every status in project order, empty ones included. In the workspace, `STATUS` groups by status category, in category order, and `LABEL` by label name, merging names that differ only in case. `PRIORITY` keeps its fixed order, Urgent to No priority; the other values go largest first. More than 100 bars become the 99 largest and one `other`. An issue counts once per assignee and once per label, and gets an Unassigned or No label bucket when it has none. `PROJECT` is offered only in the workspace. Each row shows the status icon, priority icon or avatar of its value, a bar (in a project's `STATUS`, the status's own color), the value and its share; empty rows are dimmed.
  - **Row drill-down.** A row is a button when its key maps to a filter value: a project's `STATUS` key is a status id (`status is`), the workspace's is a category (`statusCategory is`); `PRIORITY` gives `priority is`; `PROJECT` gives `project is`; `ASSIGNEE` gives `assignee is`, with `none` as `null`; `LABEL` gives `labels is`, with `none` as `null` and `label:<name>` as `name:<name>` in the workspace and as the ids of the project's labels of that name in a project. `other`, a GitHub login (`gh:<login>`) and a label the project no longer has open nothing, because the filter bar can't name them. The row's condition is added to the widget's filters with AND, so a widget whose filters match any of two or more conditions has no row buttons.
- **throughput:** `granularity` picks the bars. `DAY` draws the last `days` calendar days of the viewer's time zone, ending today. `WEEK` draws the last `weeks` weeks; weeks start Monday, UTC. `days` applies only to `DAY` and `weeks` only to `WEEK`. A widget saved before `granularity` existed has none, so it reads as `DAY` with 12 days. The chart has a value axis (top, middle and 0, the top rounded up to a multiple of 4) with gridlines, a pair of bars per day or week (created lighter, completed solid), and a legend with "avg N completed / day" or "/ week" over the complete days or weeks. Under the bars, days show their number, with the month on its first label, and only Mondays are labeled past 16 bars; weeks show month names. Today or the current week is hatched, and each pair of bars shows "Dec 7: 9 created, 8 completed" or "Week of Dec 7: 9 created, 8 completed" on hover and focus. The chart is one tab stop, on the latest bars at first; the left and right arrows move between bars. An issue is completed at the start of the unbroken run of `COMPLETED`-category stretches it is still in. So a move between two completed statuses isn't a second completion, and an issue reopened and closed again counts once, in the week of the last close. Archived issues still count.
- **burnup:** the config becomes the query's `source`: a cycle id gives `CYCLE`, `"active"` gives `ACTIVE_CYCLE`, an initiative gives `INITIATIVE`, and `ALL` stays `ALL`. The cycle detail uses it with `CYCLE`. The day values are those in [planning](09-planning.md#cycle-detail). `INITIATIVE` uses current membership (`issues.initiative_id`) and draws the target date; `ALL` uses every issue in scope over `days`: on day D it counts the issues created on or before D, minus the unfinished ones archived by D, with the same category rules as a cycle. `"active"` is offered only in a project.
  - **Forecast windows.** The forecast uses trailing 7-day windows that end today: window 1 is the last 7 days, window 2 the 7 days before it, up to `forecastWeeks` windows. A window is clipped at the source's start: the cycle's start date, the initiative's start (`startDate`, else the day it was created), or the first of the `days` for `ALL`. A window that lies entirely before the start is left out. So a cycle on its third day forecasts from one 3-day window. A window's change is the value at the end of its last day minus the value at the end of the day before it. For the first window that earlier value is what the source really held at the end of the day before its start; only when nothing was in scope then does the first day's scope stand in as the opening scope, with completed 0.
  - **Rates.** A window's completion rate is its completions divided by its days; its scope rate is its scope change divided by its days. Windows are weighted from n (window 1, the newest) down to 1 (the oldest). `velocity` is the weighted daily completion rate and `growth` the weighted daily scope rate, never below 0.
  - **Projection.** With `remaining` = scope − completed today, `extra = growth × remaining / velocity`, `daysToGo = (remaining + extra) / velocity`, projected date = today + `daysToGo`, and the range is `daysToGo × 0.6` to `daysToGo × 1.4`. Each date rounds its days up to a whole day. With no completions in the windows, or nothing left, the widget says so instead of drawing a line. The axis starts at the first day and ends at the later of the end or target date and the projected date, never the pessimistic one. For a source other than a cycle, the future part is capped at twice the history's length after today. A cycle's axis isn't capped. The projection and the range are cut where they meet the axis end ([12 §3.8](12-design-system.md#38-chart-series)).
- **pulse:** counts `activity` rows per bucket in the viewer's time zone. With `DAY` the rows are labeled Mon, Wed and Fri; columns are labeled with their month (not with `WEEK`); each cell's tooltip has its date and count, and a "Less … More" legend sits below. The config's `granularity` is the query's `unit`. `HOUR`: each column is a day and its rows are hours 0–23. `DAY`: each column is a week and its rows are weekdays. `WEEK`: each column holds 13 consecutive weeks. The number of columns is the heatmap's width in px (the widget's, less the weekday labels) divided by 14 (a 12 px cell and a 2 px gap), rounded down, from 1 to 60. `ME` matches `actor_address`, so it includes the viewer's agents.
- **recent_issues:** each row has the status icon, key, title (cut to fit, whole in its tooltip), "Nd late" in the warning color for an open issue past its due date, the first assignee's avatar and the relative time.
- **activity_feed:** rows group under sticky "Today", "Yesterday" or date headings and read "**Name** verb KEY title" with the actor's avatar and the time of day. `types` lists activity families, the same ones that group the issue timeline ([issues](05-issues.md#activity-timeline)); the query takes them as `families`. Empty means all.

| Family | Entries |
|---|---|
| `CREATED` | Issue created or imported |
| `COMMENT` | Comments |
| `STATUS` | Status changes |
| `FIELDS` | Title, description, priority, estimate, dates, cycle, initiative, parent |
| `PEOPLE` | Assignees and the agent field |
| `LABELS` | Labels added and removed |
| `RELATIONS` | Relations added and removed |
| `LINKS` | Links added and removed, and a pull request merged or closed |
| `ATTACHMENTS` | Attachments added and removed |
| `GITHUB` | GitHub sync entries |
| `PLAN` | Plan events |
| `ARCHIVE` | Archived and restored |
| `MOVE` | Moved to another project |

### Permissions and restricted projects

- Every widget query goes through the index subgraph, which limits rows to drives the viewer can read ([identity](04-identity-and-access.md#enforcement)). Two people viewing one workspace dashboard can see different numbers.
- Breakdown by project, initiative progress and the GitHub widget list only projects the viewer can read.
- A widget whose config names a project, cycle or initiative the viewer can't read shows "You don't have access to this data" and no numbers.
- Widget configs are document data that syncs to everyone who can read the drive, so names inside filters aren't secret. That is why project dashboards live in the project's drive.

### Freshness and offline

Widgets load independently. A loading widget shows a skeleton shaped like it (a number, bars, a chart or a list); a failed one shows its error and Retry. The toolbar's freshness line is described under [Dashboards page](#dashboards-page). Queries re-run when the index subgraph's change feed ticks for the scope (debounced 5 s) and when the tab regains focus. Widgets that depend on the clock (`pulse`, `burnup`, `initiative_progress`) also refresh every 5 minutes.

Dashboards read the index, so a device with a local replica always has them. On a browser-only Connect offline, widgets keep their last data under "Offline · updated 10:42"; on a first load offline the page says dashboards need a connection to the workspace server. Layout edits still work offline, because they are document operations; new widgets show placeholders until the connection returns.

## Status history on an issue

A **Status history** section in the issue detail, above the activity, appears once the issue has been in two or more statuses.

- **Compact view:** one bar split by each status's share of the issue's life, in status colors, with Lead time and Cycle time beneath. Hovering a segment shows the status, its total time and how many separate stretches it had.
- **Timeline view:** one lane per status, in project order (deleted statuses last, named from history), with each stretch placed on a shared time axis. Hovering a stretch shows its start, end and duration.
- The heading collapses the section; a header button switches views. Defaults come from `account.preferences` (`issue.statusHistory`: open or collapsed, compact or timeline). Changes made on one issue aren't saved.

| Metric | Definition |
|---|---|
| Time in status | Sum of the issue's stretches in that status. The open stretch counts up to now. |
| Time in current status | Now minus `entered_at` of the open stretch. Views use the same figure for the "time in status" card property. |
| Lead time | `createdAt` to the first entry into a `COMPLETED`-category status |
| Cycle time | The first entry into a `STARTED`-category status to that same moment. Empty if the issue never started. |

Lead and cycle time stay empty until the issue is completed. The data comes from the `statusHistory` field ([18](18-index-api.md#schema)) over `status_history`, whose `category` is captured when the stretch starts, so later status deletions or renames don't change past figures. Clock skew between offline writers can make a stretch negative; it counts as 0. On a browser-only Connect offline, the section says it needs a connection.

## Acceptance criteria

Each criterion starts with the milestone that delivers it ([build order](README.md#build-order)); `[manual]` marks one that can't run in CI.

1. [M6] Bob assigns Alice: Alice gets one `assigned`; Bob gets nothing.
2. [M6] A comment that mentions a watcher gives them `mentioned` and not also `commented`.
3. [M6] Alice unwatches an issue, then comments on it: she is still not watching and gets no `commented` for later comments.
4. [M6] With the workspace auto-watch default off, a member who comments isn't watching; after they set Auto-watch to Always in that workspace (`setAutoWatch`), they are. Their setting in a second workspace is unchanged, and `account.preferences` holds no auto-watch key.
5. [M6] Delivering the same operation to the notifier twice creates one row.
6. [M6] Editing a comment to add `@bob` notifies Bob once; saving the comment again doesn't.
7. [M6] `@alice` in a comment pulled from GitHub notifies the member whose handle or GitHub login is `alice`.
8. [M6] An agent marking a plan Ready notifies the human it acts for and the issue's watchers; that agent's comments don't notify its human.
9. [M6] No agent ever appears as a recipient.
10. [M8] A member outside a restricted project gets no notification about its issues, and a member who loses access no longer sees earlier ones.
11. [M6] Importing a repository with 200 GitHub issues and their comments creates no notifications.
12. [M6] A failing repository sync notifies owners and admins once; repeated failed polls don't; recovery followed by a new failure notifies again once 24 hours have passed since the last one.
13. [M6] A snoozed item is hidden until its time, then returns unread at the top of the list.
14. [M6] "Delete all for completed issues" removes read and unread items of completed and canceled issues only, and redelivered operations don't recreate them.
15. [M6] The sidebar count and the document title match `inboxCount` within 30 seconds of a change.
16. [M6] No permission prompt appears on first launch. With desktop notifications on, only enabled types show, and clicking one opens `/$workspace/inbox?item=<id>` with the item selected and marked read.
17. [M8] Offline from a hosted owner, the inbox shows the list it loaded last, read-only under a banner, after a reload too, and works again after reconnecting.
18. [M6] Edit layout, add a widget, resize another, Save: one `SET_LAYOUT` operation; Discard restores the saved layout.
19. [M6] Two members saving the same dashboard's layout: the second gets the Reload / Overwrite dialog.
20. [M8] A workspace dashboard viewed by a member without access to a restricted project shows numbers without that project, and a widget configured on that project shows the no-access message.
21. [M6] Throughput counts an issue closed, reopened and closed again once, in the week of the last close.
22. [M6] For the burn-up fixture series of [16](16-testing-and-verification.md#shared-harnesses), the projected, optimistic and pessimistic dates match the formula, including a cycle on its third day, which forecasts from one clipped window.
23. [M6] An issue that went Todo → In Progress → Done shows lead and cycle time as defined; an issue that has only been in Backlog shows no Status history section.
24. [M6][manual] On a platform where Q13 passes, the app icon badge shows the unread total of the attached workspaces within 30 seconds of a change.
25. [M6] A member's `WATCH` for another member's address is refused, and Manage watchers offers them no add or remove control; an admin's is applied and that person becomes an effective watcher.
26. [M6] A document left in sync `ERROR` for two hours gives each owner and admin one `sync_stuck` that day, and a second one the next day if it is still stuck.
27. [M6] Each type's row carries the ids and payload keys of the per-type table and no issue title or comment text; the inbox line of a `commented` item shows the comment's first line, read from `activity`.
28. [M6] `/$workspace/dashboards/overview` shows the default layout at the listed positions while the scope has no dashboard; saving an edit creates one document named "Overview" and the route changes to it.
29. [M6] Open as view on an `issue_count` widget opens the fixed tab showing exactly the issues the widget counted, offers "Save as new view", and changes no view document.
30. [M6] A widget whose stored `config` has an unknown key renders with its known keys, and saving the layout keeps the unknown key; a config with a higher `version` renders as "Unsupported widget".
31. [M6] An `activity_feed` widget with `types: ["COMMENT"]` lists only comments.

## Later

- Email, Slack, Telegram, Discord and web push delivery (needs a hosted server and an outbound queue).
- Desktop notifications while the app isn't running, raised by the desktop Switchboard.
- Inbox grouping per issue; an archive separate from delete.
- Notifications for initiative updates and cycle starts and ends.
- Per-project notification preferences and per-type inbox muting.
- Hiding issue titles in desktop notifications.
- Agent run widgets (runs, health, workload) and webhook health.
- Custom widget SQL or a query builder.
- Lead and cycle time distribution widgets, cumulative flow diagram.
- Public dashboard links and scheduled digests.
