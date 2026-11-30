# GitHub sync

This spec covers how ticket-landia connects to GitHub, binds repositories to projects, imports issues, keeps tickets and issues in step in both directions, publishes native tickets as issues, and links pull requests to tickets. Types and operation names come from [03-domain-model.md](03-domain-model.md). Ticket fields, statuses and comments are in [05-tickets.md](05-tickets.md).

## Summary

- **One sync engine per workspace, on the Switchboard that owns the workspace drive** ([architecture](02-architecture.md#side-effects)). Connect never talks to GitHub and never holds a GitHub token.
- **Polling is the primary mechanism.** Locally nothing can receive webhooks, so each bound repository is polled every 60 s while the app is in use and every 5 min when idle, with conditional requests that cost no rate limit when nothing changed. A hosted Switchboard can add webhooks; polling then drops to every 10 min as a safety net.
- **Default auth is a GitHub App with the device flow.** The local app ships only the app's client id. No client secret is needed to sign in or to refresh, so none is shipped.
- **Three-way merge per field** against `SyncBase`. Title and description conflict when both sides changed; labels and assignees merge as sets; state never conflicts.
- **Status categories map to issue state.** Moving between open categories never touches GitHub. Closing pushes `state_reason` from the category and `CloseReason`. A reopen from GitHub lands in the project's default `UNSTARTED` status.
- **GitHub-originated operations never cause pushes.** The outbound processor skips bot-signed operations, pushes are computed from state against `SyncBase` rather than replayed from operations, and pushed comments carry a marker.
- **Pull requests link by branch name and magic words.** github-sync keeps their link snapshots current, and the automation processor moves tickets to `prOpenedStatusId` and `prMergedStatusId` when a snapshot changes, forward only, once per event.

## Authentication

### Connection kinds

A `GitHubConnection` in the workspace document names an account and points at a secret on the Switchboard (`secretRef`). The token never appears in document state, operation input, logs or Connect.

| `GitHubAuthKind` | How it is obtained | Refresh | Typical use |
|---|---|---|---|
| `APP_USER` | Device flow against the ticket-landia GitHub App (default) | Every 8 h, automatic | Local sync; a member's own comments everywhere |
| `GH_CLI` | `gh auth token --hostname <host> [--user <login>]`, run by the Switchboard when needed | Re-read every 5 min and after a 401 | Local fallback when the app can't be installed on an org |
| `PERSONAL_TOKEN` | Pasted fine-grained or classic token, or `GH_TOKEN` / `GITHUB_TOKEN` in the Switchboard's environment | None; replaced by hand | GitHub Enterprise; orgs that block apps |
| `APP_INSTALLATION` | The team's own GitHub App: JWT signed with its private key, exchanged for a 1 h installation token | Before expiry, automatic | Hosted Switchboards: background sync and webhooks |

`GH_CLI` and environment tokens only make sense where the Switchboard runs on the user's machine; the hosted Switchboard hides them.

### The ticket-landia GitHub App (local default)

The ticket-landia maintainers register one public GitHub App on github.com with these settings:

| Setting | Value |
|---|---|
| Device flow | Enabled (required; otherwise GitHub answers `device_flow_disabled`) |
| User-to-server token expiration | On (GitHub's default) |
| Webhook | Off. One app has one webhook URL, and local Switchboards can't receive deliveries. |
| Repository permissions | Issues: read and write. Pull requests: read. Metadata: read (mandatory). |
| Where it can be installed | Any account |

The Switchboard config ships `github.appClientId` and `github.appSlug` (for install links); `TICKET_LANDIA_GITHUB_CLIENT_ID` and `TICKET_LANDIA_GITHUB_APP_SLUG` override them, for example to point a hosted deployment at the team's own app. Device flow sign-in is offered for `github.com` only in v1.

**Device flow**, run by the routes under `/api/ticket-landia/github/device` (auth `renown`, caller must be a workspace member):

1. **Connect GitHub** calls `POST …/device/start`. The Switchboard posts `client_id` to `https://github.com/login/device/code` and returns `{userCode, verificationUri, expiresAt}`. Codes last 15 min.
2. The dialog shows the code with **Copy and open**, which copies it and opens `https://github.com/login/device`.
3. The Switchboard polls `https://github.com/login/oauth/access_token` with `client_id`, `device_code` and `grant_type=urn:ietf:params:oauth:grant-type:device_code` at the returned `interval` (default 5 s), adding 5 s on `slow_down`. `access_denied` and `expired_token` end the attempt with a message. Starting again cancels an earlier attempt for the same caller.
4. On success it calls `GET /user`, writes `{accessToken, accessTokenExpiresAt, refreshToken, refreshTokenExpiresAt, login, userId}` to the secret store, and dispatches as the bot `ADD_GITHUB_CONNECTION {host, kind: APP_USER, accountLogin, ownerAddress: caller, secretRef}` and `SET_MEMBER_GITHUB {address: caller, githubLogin, githubUserId}`.
5. It lists `GET /user/installations` and their repositories. If none is installed, the dialog ends with **Install ticket-landia on GitHub** (`https://github.com/apps/<slug>/installations/new`) and a **Check again** button.

A member who already has a token for the same host on this Switchboard, from another workspace, gets a connection that reuses the same `secretRef` without a new device flow. The token store counts how many `GitHubConnection`s, across the Switchboard's workspaces, reference each `secretRef`.

**Tokens and refresh.** User access tokens expire after 8 h; the refresh token lasts 6 months. The Switchboard refreshes 5 min before expiry by posting `client_id`, `grant_type=refresh_token` and `refresh_token`. GitHub requires the client secret for this unless the token came from the device flow, so no secret is involved. A refresh retires both the old access token and the old refresh token, so:

- Refresh is single-flight per secret. Requests that need a token wait for it.
- The new pair is written before it is used. If the write fails, the new pair stays in memory and is used, because the old pair no longer works.
- `bad_refresh_token` or `incorrect_client_credentials` deletes the secret and marks every connection using it, in every workspace, **Reconnect needed**. Every repository using those connections pauses with that error; nothing else breaks.
- While the app is closed nothing refreshes. On the next start the first request refreshes. A connection stays valid as long as the app runs at least once in 6 months.

**What shipping only a client id means:**

- The client id is public by design. Anyone can start a device flow with it, and GitHub shows "ticket-landia" on the approval page. The dialog says: "Only enter a code that ticket-landia showed you just now."
- The refresh token alone can mint access tokens for 6 months, so it is as sensitive as a password. The secret store file is readable only by the Switchboard's OS user, and tokens are never logged.
- The app can't revoke a token itself: GitHub's revoke endpoints require the client secret. **Disconnect** dispatches `REMOVE_GITHUB_CONNECTION` in this workspace only. The token store deletes the secret when no connection references it any more; while others do, the dialog names the workspaces that still use the token. The dialog links to `https://github.com/settings/apps/authorizations` with "To revoke access on GitHub too, click Revoke next to ticket-landia."
- A user token reaches only repositories where the app is installed **and** the user has access. Org owners may have to approve the installation. Members of orgs that won't install it use `GH_CLI` or a personal token.
- A user token shares the user's own limit of 5,000 requests per hour with every other app and token of that user. The [rate budget](#rate-limits-and-backoff) is sized for that.

### Fallbacks

The Connect GitHub dialog has **Use a token instead**, which lists what the Switchboard can find:

- **GitHub CLI**: shown when `gh` is on the Switchboard's `PATH` and logged in to the host; the user picks the account. The connection stores `secretRef: gh-cli:<host>:<login>`, never the token.
- **Environment token**: shown when `GH_TOKEN` or `GITHUB_TOKEN` is set; stored as `secretRef: env:<NAME>`.
- **Paste a token**: fine-grained token with Issues read and write, Pull requests read and Metadata read on the repositories to sync, or a classic token with `repo`. The Switchboard checks it with `GET /user` and a repository read before saving.

These connections get `kind` `GH_CLI` or `PERSONAL_TOKEN`. For GitHub Enterprise hosts they are the only option in v1; the API base is `https://<host>/api/v3`, or `https://api.<host>` for `*.ghe.com`.

### Hosted Switchboards

A hosted Switchboard uses the team's own GitHub App, because installation tokens need the app's private key and webhook deliveries go to the one URL in the app's settings. The admin registers an app with the permissions above, device flow enabled, webhook on, and subscriptions to **Issues**, **Issue comment**, **Pull request** and **Repository**, then sets `TICKET_LANDIA_GITHUB_APP_ID`, `TICKET_LANDIA_GITHUB_CLIENT_ID`, `TICKET_LANDIA_GITHUB_PRIVATE_KEY` and `TICKET_LANDIA_GITHUB_WEBHOOK_SECRET` on the Switchboard.

- **Settings → GitHub → Add installation** lists the app's installations (`GET /app/installations`) and dispatches `ADD_GITHUB_CONNECTION {kind: APP_INSTALLATION, accountLogin: <org>}`. Its `secretRef` names the installation id; the private key stays in the environment.
- Background sync, field pushes and publishing use the installation token, which has its own limit (5,000 per hour, rising with repositories and users up to 12,500). Changes appear on GitHub as `<app>[bot]`.
- Members still connect their own accounts through the same app's device flow, so their comments post as them.
- **Webhooks** are registered with `http.webhooks` and the GitHub preset: HMAC verification of `X-Hub-Signature-256` with the webhook secret, failing closed, and dedupe on `X-GitHub-Delivery`. The settings page shows the payload URL (`PUBLIC_URL` + `/webhooks/<token>`) to paste into the app. A hosted Switchboard without its own app can still create a repository webhook by hand with the same URL and secret.
- A webhook delivery never applies its payload directly, except `issues.deleted`, `issues.transferred` and `issue_comment.deleted`, which polling can't see. Other deliveries schedule an immediate sync of that repository, debounced 2 s, so there is one code path. Webhooks count as healthy while a delivery arrived in the last 24 h.

Members' tokens on a hosted Switchboard live on that server. The Connect GitHub dialog says so on hosted workspaces.

### Permissions and token choice

Issues read covers listing issues, comments and assignable users; Issues write covers editing issues, comments and creating labels; Pull requests read covers listing PRs; Metadata read covers repository details. GitHub silently drops label and assignee changes from a token without push access to the repository; a push detects this by comparing the response with what it sent ([Outbound sync](#outbound-sync)).

- Polling, imports, field pushes, publishing, label creation and live reads use the repository's connection (`Repository.connectionId`).
- Comment create, edit and delete use the comment author's connection, else the rules in [Comments outbound](#comments-outbound).
- The rate-limit pause follows the token, so a paused member's token never blocks the repository connection.

### Mapping GitHub logins to members

- `MemberProfile.githubLogin` and `githubUserId` are written only by the bot through `SET_MEMBER_GITHUB`: when a member connects (verified by `GET /user`), or when an admin sets a login for a member in Settings → Members (checked with `GET /users/<login>`). A member's own connection replaces an admin-set login.
- Matching uses `githubUserId` first, then the login ignoring case. When GitHub reports a changed login for a known user id, the bot updates the profile.
- Inbound assignees and comment authors that match a member display as that member. Assignees are stored as `{address}` for mapped members and `{githubLogin}` otherwise, matching 05's one-of rule.
- On push, a member assignee is sent as their `githubLogin`. Members without a login stay local-only assignees; the assignee chip shows "Not on GitHub".

## Repositories

### Binding

Project settings → Repositories → **Add repository** (admins). The picker lists repositories readable through a chosen connection: for `APP_USER`, the installations' repositories; for other kinds, `GET /user/repos`. Each row shows whether issues are enabled.

| Rule | Detail |
|---|---|
| One repository, one project | A repository (`githubRepoId`) binds to at most one project per workspace. The picker greys out repositories bound elsewhere and names the project. If two admins bind the same repository offline, github-sync syncs the earlier binding and puts "Already bound to project WEB" on the later one. |
| Several repositories per project | Allowed. Each has its own mode, intake status and connection. |
| Default repository | Exactly one per project while any is bound: the first one bound, until an admin picks another. It is the target of "Publish to GitHub" and of `publishNewTickets`. |
| Repository identity | `githubRepoId` is the identity. Owner and name are refreshed from GitHub when it reports a rename or transfer; the bot dispatches `UPDATE_REPOSITORY`. |

Operations (project document; admins, and the bot for renames): `ADD_REPOSITORY {id, host, owner, name, githubRepoId, connectionId, syncMode, intakeStatusId, importClosedSince, isDefault, publishNewTickets, at}`, `UPDATE_REPOSITORY {id, …changed fields}`, `REMOVE_REPOSITORY {id}`. Setting `isDefault` clears it on the others; removing the default makes the first remaining one default. `SET_SYNC_STATUS` stays system-only.

**Removing** a repository asks for confirmation, then github-sync dispatches `STOP_TRACKING {reason: REPOSITORY_REMOVED}` to each tracked ticket of it. Tickets keep their content and their `owner/name#n` reference. Nothing changes on GitHub. Binding the same repository again offers **Resume tracking N tickets**.

### Sync modes

`SyncMode` covers issues and comments. Pull request linking runs for every bound repository whatever the mode.

| Mode | GitHub → ticket-landia | ticket-landia → GitHub |
|---|---|---|
| `OFF` | Nothing. Linked tickets keep their link and show "Sync off". | Nothing |
| `IMPORT` | New issues become tickets; title, description, labels, assignees, state and comments follow GitHub | Nothing. `IMPORT` never sends a write request. Title and description are read-only in the UI and MCP; local label, assignee and status changes stay local and survive the set merge. |
| `TWO_WAY` (default) | As `IMPORT` | Title, description, labels, assignees, state and comments; publishing native tickets |

Changing `IMPORT` or `OFF` to `TWO_WAY` first counts tickets whose local values differ from GitHub and asks: **Send local changes to GitHub** or **Replace local values with GitHub's**. Switching back to `TWO_WAY` from `OFF` resumes from the saved watermark, so changes made on GitHub in between are applied.

### Intake status

`intakeStatusId` is where newly imported open issues land. It defaults to the project's default `BACKLOG` status and must be a `BACKLOG`, `UNSTARTED` or `STARTED` status. Closed issues land by the [state mapping](#github-state-to-status). Imported tickets go to the end of their column. If the intake status is deleted, `DELETE_STATUS` repoints it to `reassignTo`.

### Initial import

Runs right after binding, as a background job with progress on the repository row ("Importing 120 of 342").

1. Labels: list the repository's labels and show the [label mapping](#labels) preview before the import starts.
2. Open issues: `GET /repos/{o}/{r}/issues?state=open&sort=created&direction=asc&per_page=100`. Items with a `pull_request` key are skipped. Ascending creation order makes ticket numbers follow issue order.
3. Closed issues, only when `importClosedSince` is set: `state=closed&since=<date>`, keeping those whose `closed_at` is on or after the date.
4. Comments: for each imported issue with `comments > 0`, all its comments, up to 1,000 per issue. A ticket with more shows "Older comments are on GitHub".
5. The watermark is set to the bind time, so incremental sync picks up anything that changed during the import.

More than 1,000 open issues shows a warning with the count before the import starts and asks to confirm. The import resumes after a restart from its last page.

After the initial import, an issue unknown to github-sync is imported when it is open, or was created after the binding, or closed on or after `importClosedSince`. An old closed issue that only gets a new comment is not imported.

### Labels

Project labels and GitHub labels match by name, ignoring case. 05 makes label names unique per project ignoring case and caps them at 50 characters, so the match is unambiguous.

- **Inbound:** a GitHub label with no project label is created in the project by the bot (`CREATE_LABEL`, with GitHub's color) the first time an imported issue carries it. The binding preview lists these and offers **Create all now**.
- **Outbound:** before pushing a ticket's labels, github-sync creates any label missing on GitHub with `POST /repos/{o}/{r}/labels` (`name`, color without `#`, description cut to 100 characters). A 422 because it already exists refreshes the label cache and continues. A 403 drops that label from the push and shows "Can't create label 'x' on acme/api".
- The repository's label list is cached per repository and refreshed with a conditional request every 10 min while a push needs it.
- Renaming a project label is not propagated as a rename. Tracked tickets that carry it push the new name like any label change, paced by the push queue; the old label stays on GitHub. Deleting a project label removes it from tickets (05), and those removals push.
- Label groups don't sync.

## Inbound sync

### Schedule

A timer in the github-sync Switchboard host plugin runs one loop per Switchboard. Each bound repository has its own next-run time:

| Condition | Interval |
|---|---|
| Workspace in use: a Connect client synced or queried the index in the last 5 min, or an MCP request arrived | 60 s |
| Idle | 5 min |
| Hosted with healthy webhooks | 10 min |
| After an error | 1, 2, 4, 8, 16, then 30 min |
| **Sync now** (repository row, ticket Refresh) | Immediately |
| Switchboard starting | Immediately, then the normal interval |

Only one run per repository is in flight. Requests per token are serial.

### One run

All reads send `If-None-Match` with the ETag stored for that exact URL. A `304` costs no rate limit. Every request sends `X-GitHub-Api-Version` pinned at build time (the docs currently show `2026-03-10`).

| Step | Request | Notes |
|---|---|---|
| 1. Issues | `GET /repos/{o}/{r}/issues?state=all&sort=updated&direction=asc&since=<W − 5 min>&per_page=100` | Skips `OFF` repositories. Skips pull requests. |
| 2. Comments | `GET /repos/{o}/{r}/issues/comments?sort=updated&direction=asc&since=<CW − 5 min>&per_page=100` | Keeps comments whose issue number is a tracked ticket; drops PR comments. |
| 3. Pull requests | `GET /repos/{o}/{r}/pulls?state=all&sort=updated&direction=desc&per_page=50` | All modes. There is no `since`; pages stop at the first PR not newer than the PR watermark. At most 5 pages. |
| 4. Vanished check | See [Missing issues](#missing-deleted-and-transferred-issues) | Every 6 h and after Sync now |

**Watermarks.** `W`, `CW` and the PR watermark are GitHub `updated_at` values kept in github-sync's tables. Items are processed in ascending order, and the watermark advances to each item's `updated_at` after that item is applied, so a crash resumes where it stopped. The 5 min overlap re-reads recent items; they are skipped by the rules below. Because the watermark moves only when something changed, quiet polls hit the same URL and get `304`. A run reads at most 10 pages per step and continues on the next tick.

### Applying an issue

For each issue, github-sync looks up `(githubRepoId, number)` in its link table:

| Found | Action |
|---|---|
| Nothing, and the import rule says import | Body carries a publish marker for a ticket of this workspace → adopt it (see [Publishing](#publishing-native-tickets)). Otherwise create a ticket. |
| A ticket with `tracking: STOPPED` | Skip. Stopped issues are never re-imported. |
| A tracked ticket, and `updated_at` ≤ `github.remoteUpdatedAt` | Skip. This is our own push or an overlap read. |
| A tracked ticket, newer | Run the [three-way merge](#three-way-merge) and dispatch the result. |

**Creating a ticket** is idempotent per issue: github-sync writes the link row first, then checks the index for a ticket with that `github_repo` and `github_number` before creating the document. It creates the document with `INIT_TICKET {projectId, source: GITHUB, title, description, revisionId, statusId, sortKey, labelIds, assignees, createdAt}` (the issue's `created_at`; github-sync makes the `revisionId`) and `LINK_ISSUE` (bot) carrying the snapshot, then records the document id. If two tracked tickets ever point at one issue, the older stays and the other gets `STOP_TRACKING {reason: DUPLICATE_LINK}`.

**`APPLY_REMOTE`** is dispatched by the bot (the Switchboard's key) through the write client. Its input carries guarded changes so a local edit made between the merge's read and the operation is never overwritten:

```text
APPLY_REMOTE {
  at, remoteUpdatedAt, state, stateReason, owner?, name?, url?
  title?:       { value, ifLocal }            # applied only if the current title equals ifLocal
  description?: { value, ifRevisionId, revisionId }   # applied only if descriptionRevisionId equals ifRevisionId
  status?:      { statusId, sortKey, ifStatusId }
  addLabelIds, removeLabelIds, addAssignees, removeAssignees   # deltas, commute with local edits
  base: SyncBase                              # the new agreed values
}
```

The reducer ignores an `APPLY_REMOTE` whose `remoteUpdatedAt` is older than `github.remoteUpdatedAt`. For a guarded field that didn't apply, it keeps the old `base` value of that field, so the next run sees both sides changed and raises a conflict. Applying a description sets `descriptionRevisionId` to the input's `revisionId`, which github-sync makes because reducers never create revision ids, and bumps the `descriptionRevision` counter ([03](03-domain-model.md#ticket-ticket-landiaticket)), so an open editor shows its Reload / Keep mine banner. An inbound reopen of an archived ticket also dispatches `RESTORE`.

### Comments inbound

| Remote comment | Action (bot) |
|---|---|
| Known `commentId`, body hash equals `syncedBodyHash` | Nothing |
| Known, body changed | `APPLY_REMOTE_COMMENT_EDIT` with the new body and hash. If the local body had also changed, GitHub wins; the local text stays in the operation history. |
| Unknown, body has our marker for a local comment of this workspace | Link it: `MARK_PUSHED {comment: {id, github}}`. No new comment. |
| Unknown | `IMPORT_REMOTE_COMMENT {id, body, internal: false, at: created_at, github}` where `id` is a UUID v5 of `<githubRepoId>:<commentId>`, so a repeated dispatch is a no-op |
| Deleted (webhook, deep check, or ticket Refresh) | `APPLY_REMOTE_COMMENT_DELETE` |

These three operations are bot-only ([03](03-domain-model.md#ticket-ticket-landiaticket)); `ADD_COMMENT`, `EDIT_COMMENT` and `DELETE_COMMENT` stay with comment authors. `IMPORT_REMOTE_COMMENT` sets `author` to the bot actor with `githubLogin` set to the comment's GitHub author; the UI shows the member mapped to that login, else `@login`. Replies don't exist on GitHub, so inbound comments are always top level.

Comment deletions don't show in the comments list. They are found by webhooks on hosted Switchboards, by **Refresh** on a ticket (lists that issue's comments), and by a deep check that re-lists the comments of each tracked open issue at most once a day, at most one request per second, all conditional.

### Missing, deleted and transferred issues

Every 6 h, github-sync lists all open issues (conditional, per page) and compares them with tracked tickets whose `github.state` is open. Each missing one is read with `GET /repos/{o}/{r}/issues/{n}`, at most 50 per run:

| Answer | Meaning | Action |
|---|---|---|
| `200`, closed | Closed and the list lagged | Apply normally |
| `301` | Transferred | Follow `Location`. Target bound to the same project: re-point with `LINK_ISSUE` (bot, keep `REMOTE`). Target bound to another project: `STOP_TRACKING {reason: TRANSFERRED}`; that project imports the issue as a new ticket, and the banner links to it. Unbound: `STOP_TRACKING {reason: TRANSFERRED}` and an `ISSUE` link to the new URL. |
| `410` | Deleted | `STOP_TRACKING {reason: DELETED}` |
| `404` | Deleted or moved somewhere we can't read, **or** access lost | First `GET /repos/{o}/{r}`. Repository readable → `STOP_TRACKING {reason: MISSING}`. Not readable → repository error, nothing changes on tickets. |

Webhook `issues.deleted` and `issues.transferred` apply the same rules at once. A stopped ticket shows a banner with the reason and keeps all its content; it can be archived like any ticket.

### Rate limits and backoff

| Rule | Value |
|---|---|
| Background budget | Polling and imports pause when `x-ratelimit-remaining` drops below 1,000 on a user token (below 500 on an installation token), until `x-ratelimit-reset` |
| Interactive reserve | Pushes, publishing and Refresh continue until 100 remain |
| Primary limit hit (`403`/`429`, remaining `0`) | All requests on that token stop until `x-ratelimit-reset` |
| Secondary limit | Wait `retry-after` if present, else 60 s, then double per repeat up to 15 min |
| Concurrency | One request in flight per token |
| Writes | At least 1 s between write requests per token; GitHub allows 80 content-creating requests per minute and 500 per hour |
| Abuse safety | A token that keeps failing with rate limits stops for 1 h and shows the error |

A quiet repository costs nothing per poll because every read is conditional. A change costs one or two requests for the read plus one per changed issue. The repository row shows "Paused until 14:05 (rate limit)".

### Idempotency

Processors and timers deliver at least once. Every inbound effect is safe to repeat:

- `APPLY_REMOTE` ignores stale input and guards each field.
- Imported comments have deterministic ids; `IMPORT_REMOTE_COMMENT` with an existing id does nothing.
- Ticket creation is keyed by the link row and checked against the index.
- Watermarks only move after the item is applied.
- `SET_SYNC_STATUS` is dispatched only when the error, the open-issue count or the hour of `lastSyncedAt` changes, so the project document doesn't grow by an operation per poll. The live "Synced 40 s ago" comes from `GET /api/ticket-landia/github/status`.

## Outbound sync

### What pushes

Only tracked tickets of `TWO_WAY` repositories push. Each push is one `PATCH /repos/{o}/{r}/issues/{n}` carrying only the changed fields.

| Local change | GitHub |
|---|---|
| `SET_TITLE` | `title` |
| `SET_DESCRIPTION` | `body`, rendered as in [Body rendering](#body-rendering) |
| `ADD_LABEL`, `REMOVE_LABEL` | `labels`: the full merged set, after creating missing labels |
| `ADD_ASSIGNEE`, `REMOVE_ASSIGNEE` | `assignees`: the full merged set of logins, at most 10 |
| `SET_STATUS` across the closed line | `state` and `state_reason` per [status mapping](#status-to-github-state) |
| `SET_STATUS` within open categories, or between closed statuses | Nothing |
| `ADD_COMMENT`, `EDIT_COMMENT`, `DELETE_COMMENT` on non-internal comments | Comment create, edit, delete ([below](#comments-outbound)) |
| Priority, estimate, dates, cycle, initiative, parent, relations, agent, attachments list, reactions, watchers, plans | Nothing |

Agents' changes push like members' changes: they act for a human. 05 asks for confirmation when a person's move closes or reopens an issue; MCP calls don't confirm.

### Push queue

The github-sync processor reacts to ticket operations. For an operation **not** signed by the bot that touches a synced field, it upserts one row per ticket in its private `push_queue` table:

- `dueAt` = 10 s after the latest such operation (2 s for a status change across the closed line), and never later than 60 s after the row was first queued. Typing in the description keeps pushing the deadline out; a long editing session still pushes once a minute.
- Bot jobs that change synced fields for reasons other than GitHub (PR automation, sub-ticket rules, label deletion, the Vetra Code migration) call `enqueuePush(ticketId)` directly, because the processor skips bot operations.

The push worker takes due rows per token, one at a time:

1. Read the ticket state. Stop if the ticket isn't tracked, the repository isn't `TWO_WAY`, or nothing differs from `base` (see [Three-way merge](#three-way-merge)).
2. `GET` the issue with its ETag. On `304` the remote equals what we last saw. On `200` with a newer `updated_at`, run the inbound merge for this issue first; it may apply remote changes or raise a conflict. Then recompute.
3. Create missing labels, then send one `PATCH` with the fields where local differs from `base` and that aren't in conflict.
4. Compare the response with what was sent. Labels or assignees that GitHub dropped (no push access, user not assignable) are recorded in the row as rejected; they aren't sent again until the local value changes or the user clicks **Retry**. The ticket shows "GitHub didn't accept: assignee @bob".
5. Dispatch `MARK_PUSHED {at, remoteUpdatedAt: response.updated_at, base: <the pushed fields only>}`.

| Failure | Handling |
|---|---|
| Network error, `5xx` | Retry after 30 s, 2 min, 8 min, 30 min, then hourly for 24 h; then the row stays in error until Retry |
| `401` | Refresh or re-read the token once; then the connection error |
| `403`, `404`, `410`, `422` | No automatic retry. The error shows on the ticket; the row retries when the local value changes or on Retry |
| Rate limited | Wait as in [Rate limits](#rate-limits-and-backoff); not an error |

A crash after the `PATCH` and before `MARK_PUSHED` is harmless: the next run sees local and remote equal and only updates `base`.

### Comments outbound

Only non-internal comments on tracked `TWO_WAY` tickets go out.

| Author | Create | Edit / delete |
|---|---|---|
| Member with a connection on this host | `POST …/issues/{n}/comments` with the author's token | `PATCH` / `DELETE` with the author's token |
| Agent | The token of the human it acts for; body ends with "*Posted by Vetra Code for Alice*" (agent label and member name). If that human has no connection, the rows below apply. | As for that human |
| Member without a connection, repository connection is `APP_INSTALLATION` | Posted as the app, first line "**Alice Smith** wrote:" | Same token |
| Member without a connection, other cases | Not posted. The comment shows "Only in ticket-landia · Connect GitHub to post it". After the author connects, their unposted comments from the last 7 days are offered for posting. | Local only |

Rules:

- Comment operations queue one row per comment, due 2 s later; edits within 10 s coalesce. A ticket's pending publish goes first.
- Every pushed comment ends with the marker `<!-- ticket-landia:comment=<workspaceId>/<commentId> -->`. Inbound strips it, and uses it to link instead of duplicating when a crash lost the `MARK_PUSHED`.
- `MARK_PUSHED {comment: {id, github: {commentId, url, authorLogin, syncedBodyHash}}}` records the link. `syncedBodyHash` is the SHA-256 of the body without the marker.
- Replies post as top-level comments starting with "> Replying to @bob: <first line>".
- Comments that existed before a ticket was published are not posted.
- A comment on a locked issue fails with "The issue is locked on GitHub".
- Reactions don't sync.

### Body rendering

Descriptions and comments are Markdown on both sides. `render()` turns local Markdown into what GitHub gets; `parse()` turns it back. Parts that only make sense in ticket-landia are wrapped so a round trip restores them exactly:

```text
<!-- ticket-landia:md ![design.png](attachment://v1:3f…) -->design.png (attachment in ticket-landia)<!-- /ticket-landia -->
```

- Attachment images and links, and member and agent mentions, are wrapped. GitHub keeps HTML comments in the body source. The visible stand-in is:
  - for an attachment, the file name;
  - for a member mention, `@githubLogin` when the member has a linked GitHub login, so GitHub notifies them; otherwise the display name without `@`;
  - for an agent mention, the agent's label without `@`.
- The [three-way merge](#three-way-merge) compares this rewritten text, through `bodyHash` below, not the stored Markdown. [Notifications](11-notifications-and-dashboards.md#mentions) points here for the mention rule.
- If someone edits the stand-in on GitHub, `parse()` keeps the edited text and drops the wrapper.
- Ticket refs (`TL-42`) are plain text. `#123` and `@login` from GitHub stay as written.
- Image URLs on GitHub stay remote URLs. Images in private repositories need a GitHub session to load.
- `SyncBase.bodyHash` is the SHA-256 of `render(description)` with line endings normalized to `\n` and markers removed. The UI computes the same hash to show "Changes not on GitHub yet".

### Loop prevention

1. The processor skips operations signed by the bot. `APPLY_REMOTE`, `MARK_PUSHED`, `SET_CONFLICT`, the inbound comment operations (`IMPORT_REMOTE_COMMENT`, `APPLY_REMOTE_COMMENT_EDIT`, `APPLY_REMOTE_COMMENT_DELETE`) and imports never enqueue a push.
2. Pushes are computed from state against `base`, not replayed from operations. After an inbound change, `base` equals the new local value, so there is nothing to send.
3. Inbound skips issues whose `updated_at` is not newer than `remoteUpdatedAt`, which `MARK_PUSHED` sets from the `PATCH` response.
4. Comments are matched by `commentId`, by marker, and by `syncedBodyHash`.
5. Values GitHub silently dropped are not re-sent until they change locally.

### Publishing native tickets

A native ticket becomes an issue by request. It never happens implicitly for existing tickets.

- **Publish to GitHub** in the ticket menu or the GitHub property dispatches `REQUEST_PUBLISH {repositoryId, at}`. The repository defaults to the project's default repository; any `TWO_WAY` repository of the project can be chosen.
- **`publishNewTickets`**: the new-ticket dialog's "Publish to `owner/repo`" toggle (05) is on by default, and the creating client dispatches `REQUEST_PUBLISH` right after `INIT_TICKET`. The MCP server does the same for agent-created tickets unless the call says `publish: false`.

The publish worker:

1. Waits until the ticket has had no edits for 30 s, at most 2 min after the request; an explicit Publish click skips the wait.
2. Creates missing labels.
3. If an earlier attempt started and didn't finish, lists issues of the repository updated since that attempt and looks for this ticket's marker; if found, adopts that issue and skips to step 6.
4. Records the attempt, then `POST /repos/{o}/{r}/issues` with `title`, `render(description)` plus `<!-- ticket-landia:ticket=<workspaceId>/<ticketId> -->`, `labels` and `assignees` (mapped logins, at most 10).
5. If the ticket's status is in a closed category, `PATCH` the state and reason.
6. Dispatches `LINK_ISSUE` (bot, keep `LOCAL`) with the issue's snapshot and `base` set to the values sent. This clears the publish request.

The marker is only written at creation; later pushes don't add it. Publishing fails with a ticket error when the repository is not `TWO_WAY`, issues are disabled (`410`), or the token can't create issues. The ticket shows "Publishing to acme/api…" while waiting and **Retry** or **Cancel** after a failure.

### Linking an existing issue

**Link GitHub issue** on a native ticket opens a picker of issues in the project's repositories that no other ticket tracks. The Connect client gets the snapshot from `GET /api/ticket-landia/github/issue?repositoryId&number` and asks **Which title and description to keep?**: GitHub's (default) or this ticket's. It dispatches `LINK_ISSUE {repositoryId, owner, name, number, nodeId, url, state, stateReason, author, remoteUpdatedAt, base, keep: LOCAL | REMOTE, remote: {title, description, labelIds, assignees, statusId}, revisionId?, at}`. With `REMOTE` the reducer replaces title, description, labels, assignees and status. With `LOCAL` it keeps them and the push queue sends them. Labels and assignees are merged as sets either way. When `REMOTE` changes the description, `revisionId` is required and becomes `descriptionRevisionId`; the dispatcher makes it (the client here, github-sync for its own `LINK_ISSUE`).

## Conflicts and status mapping

### Three-way merge

For each field, L is the local value, R the remote value, B the value in `SyncBase`:

| Field | L = B, R ≠ B | L ≠ B, R = B | L ≠ B, R ≠ B |
|---|---|---|---|
| Title | Apply R | Push L | L = R: update `base` only. Otherwise **conflict**. |
| Description (by `bodyHash`) | Apply `parse(R)` | Push `render(L)` | Same hashes: update `base` only. Otherwise **conflict**. |
| Labels (names) | Set merge | Set merge | Set merge |
| Assignees (logins) | Set merge | Set merge | Set merge |
| State (open / closed) | Apply R by the [state mapping](#github-state-to-status) | Push L by the [status mapping](#status-to-github-state) | Both moved to the same side: update `base` only. Local status and remote reason both stay. |

**Set merge:** result = (B ∪ added in L ∪ added in R) − removed in L − removed in R. Apply the result locally if it differs from L, push it if it differs from R, cap at 10 assignees keeping the earliest. Local assignees without a GitHub login and labels GitHub rejected are left out of the merge.

In `IMPORT` mode the merge runs the same way, but nothing is pushed, and a title or description changed on both sides takes GitHub's value instead of raising a conflict.

### Conflicts

- github-sync dispatches `SET_CONFLICT {fields, remote: {title?, body?, bodyHash?}, detectedAt}`. Conflicting fields are neither applied nor pushed; other fields keep syncing.
- If GitHub changes a conflicted field again, `SET_CONFLICT` replaces the remote values.
- The ticket shows a banner: "Title and description changed here and on GitHub." with the GitHub value beside the local one and three actions:
  - **Keep GitHub's**: `RESOLVE_CONFLICT {keep: REMOTE}` sets the fields to the remote values and `base` to them.
  - **Keep mine**: `RESOLVE_CONFLICT {keep: LOCAL}` sets `base` to the remote values, so the local values push.
  - **Merge**: an editor prefilled with the local text, the GitHub text alongside; saving dispatches `RESOLVE_CONFLICT {keep: MERGED, merged: {title?, description?}}`, which sets the fields, sets `base` to the remote values, and pushes.
- Every `RESOLVE_CONFLICT` carries a `revisionId` made by the client. It becomes `descriptionRevisionId` when the resolution changes the description.
- A resolution based on remote values that have since changed again produces a new conflict at the push's pre-read. Members and above may resolve; guests can't.
- The index's `has_conflict` drives a conflict mark on cards and rows and the "Has conflict" filter.
- Comment edits made on both sides don't conflict: GitHub wins.

### Status to GitHub state

| Ticket moves to | Request |
|---|---|
| `COMPLETED` from an open category | `state: closed`, `state_reason: completed` |
| `CANCELED` with `closeReason` `NOT_PLANNED` or none, from an open category | `state: closed`, `state_reason: not_planned` |
| `CANCELED` with `closeReason` `DUPLICATE`, from an open category | `state: closed`, `state_reason: duplicate` |
| `BACKLOG`, `UNSTARTED` or `STARTED` from a closed category | `state: open`, `state_reason: reopened` |
| Another open-category status | Nothing |
| Another closed-category status | Nothing. GitHub ignores `state_reason` unless the state changes; the detail view notes "GitHub still says *completed*". |

### GitHub state to status

| GitHub | Ticket now in | Ticket moves to |
|---|---|---|
| Closed as `completed`, or no reason | An open category | The default `COMPLETED` status |
| Closed as `not_planned` | An open category | The default `CANCELED` status if its `closeReason` is `NOT_PLANNED` or none; else the first `CANCELED` status with `NOT_PLANNED`; else the default `CANCELED` status |
| Closed as `duplicate` | An open category | The first `CANCELED` status with `DUPLICATE`, else as `not_planned` |
| Closed, any reason | A closed category | Stays |
| Open (reopened) | A closed category | The project's default `UNSTARTED` status |
| Open | An open category | Stays |

`github.state` and `github.stateReason` always show GitHub's values, even when the status stays.

### Status configuration

05 keeps status changes from touching GitHub: a status can't change category across the closed line while GitHub-linked tickets use it, and `DELETE_STATUS` reassigns within the same category, so the automation job's `SET_STATUS` never crosses the line. When a status is deleted, `intakeStatusId`, `agentStartedStatusId`, `prOpenedStatusId` and `prMergedStatusId` that point at it become `reassignTo`. Changing a `CANCELED` status's `closeReason` doesn't change closed issues.

### Stop and resume tracking

- **Stop tracking** (members, from the ticket menu) asks "acme/api#12 stays on GitHub. This ticket stops syncing and won't be imported again." and dispatches `STOP_TRACKING {reason: USER}`. The `github` block stays with `tracking: STOPPED` as a reference. Pending pushes are dropped.
- **Resume tracking** is offered for the reasons `USER` and `REPOSITORY_REMOVED` when the repository is bound to the ticket's project in a sync mode other than `OFF`. `RESUME_TRACKING` runs a three-way merge against the stored `base`; fields changed on both sides become a conflict.
- 05 forbids moving a tracked ticket to another project and deleting any ticket with a `github` block.

### Activity entries

| Operation | Entry |
|---|---|
| `LINK_ISSUE` | "Alice linked acme/api#12"; for imports "Imported from acme/api#12 (opened by @octocat)"; after publishing "Published as acme/api#57" |
| `REQUEST_PUBLISH` | "Alice asked to publish to acme/api" |
| `MARK_PUSHED` | Not shown; the local edit it confirms already has an entry |
| `APPLY_REMOTE` | As in 05: "GitHub: title and labels changed by @octocat" |
| `SET_CONFLICT` / `RESOLVE_CONFLICT` | "Conflict with GitHub on title" / "Alice kept GitHub's title" |
| `STOP_TRACKING` / `RESUME_TRACKING` | "Alice stopped tracking acme/api#12", "Deleted on GitHub", "Transferred to acme/web#40" / "Alice resumed tracking" |

## Pull requests

### Polling

Step 3 of each run lists the repository's pull requests ([One run](#one-run)). On binding, PRs updated in the last 14 days are read. Each changed PR is parsed for references. On hosted Switchboards `pull_request` webhooks trigger the same run. The repository's default branch comes from `GET /repos/{o}/{r}` at binding and once a day after.

### References

A PR references a ticket through its head branch or through words in its title and body. Keys match any project in the workspace, ignoring case. Keys of unknown projects or numbers are ignored.

| Source | Pattern | Kind |
|---|---|---|
| Branch name (`head.ref`) | `(?<=^\|/)([A-Za-z][A-Za-z0-9]*-\d+)(?=$\|[-_/])`, for example `alice/tl-42-fix-login` | Closing |
| Closing words | close, closes, closed, closing, fix, fixes, fixed, fixing, resolve, resolves, resolved, resolving, complete, completes, completed, completing, implement, implements, implemented, implementing | Closing |
| Non-closing words | ref, refs, references, part of, related to, relates to, contributes to, toward, towards | Non-closing |
| Skip words | skip, ignore | Removes the automation link and suppresses automation for that ticket and PR |
| GitHub issue refs | Closing word + `#123` or `owner/repo#123` that resolves to a tracked ticket | Closing |

Word matching follows It's a Plan: `(?<=^|[^A-Za-z0-9])(<words>)\s*:?\s+(<KEY-n list>)(?![A-Za-z0-9-])`, case-insensitive, longest words first, lists such as `TL-1, TL-2 and TL-3`. A key that appears with no magic word and not in the branch is not linked.

For `Fixes #123` on a tracked issue, GitHub itself closes the issue when the PR merges into the default branch, and inbound sync then moves the ticket. The PR link and the PR-opened move come from ticket-landia.

### Links and snapshots

- Each reference creates `ADD_LINK {kind: PULL_REQUEST, key: "github.com/acme/api#30", url, title, state, source: AUTOMATION}` on the ticket, signed by the bot.
- Snapshot state is `draft`, `open`, `merged` (`merged_at` set) or `closed`. Changes go through `UPDATE_LINK_SNAPSHOT`. A `merged` snapshot never changes back.
- **Who updates a PR snapshot.** github-sync is authoritative whenever a workspace connection can read the PR's repository, bound to a project or not, whoever added the link; it polls the state of every such linked PR. Otherwise the link's adder (`Link.addedBy`) keeps the snapshot current; for Vetra Code that is `tl_thread_report` ([10](10-agent-api-and-vetra-code.md#vetra-code-integration)). Nobody else rewrites a PR snapshot.
- A reference that disappears from the PR text removes an automation link it created, unless the branch still references the ticket. A link the user removed leaves a tombstone, and automation never adds it again.
- Branch-only links without a PR are not created by polling (Later).

### Automation

github-sync discovers pull requests, adds links and updates snapshots; it doesn't move tickets. The automation processor does ([architecture](02-architecture.md#side-effects)). It reacts to every `ADD_LINK` and `UPDATE_LINK_SNAPSHOT` on a `PULL_REQUEST` link, whoever wrote it: github-sync's polling and webhooks, or Vetra Code reporting through the API. A new link counts as a change to its first state.

| Snapshot change | Condition | Effect |
|---|---|---|
| To `open` (PR opened, reopened or ready for review) | Closing reference, `prOpenedStatusId` set | Move the ticket to `prOpenedStatusId` |
| To `merged` | Closing reference, merged into the repository's default branch, no other PR linked to the ticket is still `open` or `draft`, `prMergedStatusId` set | Move the ticket to `prMergedStatusId` |
| To `closed` or `draft`, or a title change | — | No move |

A null target turns that move off. New projects start with In Review and Done ([03](03-domain-model.md#project-ticket-landiaproject)).

The snapshot doesn't record whether a reference closes the ticket or which branch a merge went into, so the `ADD_LINK` or `UPDATE_LINK_SNAPSHOT` that changes the state carries both in its input; they aren't kept in ticket state. `closing` is true for a link added by a member or an agent (`addedBy` isn't the bot; for example Vetra Code reporting the PR of a thread linked to the ticket), which counts as a closing reference; for a link github-sync added, github-sync sets it from its latest parse (branch or closing word). With `merged`, `mergedIntoDefaultBranch` comes from the snapshot's writer: github-sync compares the PR's base with the repository's default branch, and `tl_thread_report` reports it for the PRs it keeps current.

Rules, as in Vetra Code's auto-advance:

- **Forward only.** Category rank is `BACKLOG` < `UNSTARTED` < `STARTED` < `COMPLETED`; within a category a later `position` is forward. `CANCELED` tickets are never moved.
- **Each event fires once** per ticket, PR and event, recorded in the automation processor's own tables. A member who moves the ticket back keeps it there.
- Moves are `SET_STATUS` signed by the bot, followed by `enqueuePush`; a merge move on a tracked ticket closes its issue if GitHub hasn't already.
- A missing target status falls back to its category's default.

**Stacked PRs:** a PR merged into another PR's branch moves nothing. A merge into the default branch moves the ticket only when no other PR linked to it is still open or draft, so in a stack the last merge into the default branch moves it.

## UI

Layouts and tokens are in [12](12-design-system.md); this section lists behavior.

### Settings → GitHub (workspace)

- **Connections**: account login and avatar, kind, owner, state (Connected · Reconnect needed · Rate limited until 14:05), Disconnect. Members see and manage their own; admins see all.
- **Connect GitHub**: the device-flow dialog (code, Copy and open, countdown, "Waiting for GitHub…"), then the installation step. **Use a token instead** lists GitHub CLI accounts, an environment token, and Paste a token with the required permissions spelled out.
- **Hosted only**: Add installation, webhook payload URL with Copy, webhook health ("Last delivery 3 min ago").

### Project settings → Repositories

- Rows: `owner/name`, mode select, intake status, Default radio, "Publish new tickets" switch, connection, "Synced 40 s ago", open-issue count, error line. Row menu: **Sync now**, Change connection, Remove.
- Add repository: connection picker, repository picker, mode, intake status, "Also import issues closed since" date, then the label preview ("8 labels match, 3 will be created") and Import.
- Errors use the messages in the [table below](#failure-modes-and-limits) and link to the fix (Reconnect, Install app, Choose connection).
- PR targets live in Project settings → Automation (12).

### Ticket detail

The GitHub line (12) shows the mark, `owner/repo#123` (opens the issue), the state pill ("Open", "Closed · completed", "Closed · not planned"), and the sync state:

| State | Text |
|---|---|
| In step | "Synced 2 min ago" |
| Local values differ from `base` | "Sending to GitHub…" |
| Push error | "Couldn't send to GitHub: *message*" with Retry |
| Conflict | Banner, see [Conflicts](#conflicts) |
| Stopped | "Not syncing · *reason*", with Resume when allowed |
| Repository `OFF` or `IMPORT` | "Sync off" / "Imported from GitHub · read-only title and description" |

The menu adds Refresh, Open on GitHub, Stop tracking, Resume tracking, and for native tickets Publish to GitHub and Link GitHub issue. A **GitHub** tab shows the issue's live timeline and milestone, read through the repository connection with a 60 s cache. Linked PRs appear in the links section with their state pill. Per-ticket push state comes from `GET /api/ticket-landia/github/tickets/:id`; conflicts and links come from the document.

### Elsewhere

- Cards and rows of GitHub tickets show the GitHub mark (12), a conflict dot when `has_conflict`, and linked PR state pills.
- Sidebar footer sync status (12) reads `project.syncStatus`: "GitHub sync failed in 2 repositories" links to the first failing project's Repositories page.
- Confirmations: closing or reopening issues (05, `confirmGitHubStateChange`), Stop tracking, Remove repository, switching a mode to `TWO_WAY`, and an import of more than 1,000 issues.
- Comments that didn't post show the reason inline with the fix.

## Failure modes and limits

| Situation | Detection | Behavior and message |
|---|---|---|
| Refresh token rejected or expired | `bad_refresh_token` | Every connection using that token "Reconnect needed"; their repositories pause |
| Authorization revoked on GitHub | `401` after a refresh | Same as above |
| App not installed on the repository's owner | `404` or "not accessible by integration" | "Install ticket-landia on acme" with the install link; other connections can be chosen |
| Repository renamed or transferred | `301` / Repository webhook | `UPDATE_REPOSITORY` with the new owner and name; tickets get new URLs through `APPLY_REMOTE` |
| Repository deleted or access lost | `404` on the repository | Repository error, polling backs off to 30 min, tickets untouched |
| Repository archived | `403` on writes | "acme/api is archived on GitHub"; pushes stop, inbound continues |
| Issues disabled | `410` on issue requests | Repository error; publishing refused |
| Primary or secondary rate limit | Headers | Pause as in [Rate limits](#rate-limits-and-backoff); "Paused until 14:05" |
| Offline | Network errors | Backoff; the sidebar shows offline; nothing is lost because state is diffed against `base` |
| Switchboard off for days | Watermark age | Catches up from the watermark on start, 10 pages per step per tick |
| Issue deleted / transferred / unreadable | See [Missing issues](#missing-deleted-and-transferred-issues) | Ticket stops tracking with the reason |
| Description longer than GitHub accepts | `422` | "GitHub rejected the description: too long"; title and other fields still push |
| Label creation forbidden | `403` | Label left out, message on the ticket |
| Assignee not assignable, or no push access | Response differs from request | "GitHub didn't accept: assignee @bob"; not re-sent until changed |
| Locked issue | `403` on comment | "The issue is locked on GitHub" |
| Same repository bound in two projects | github-sync binding table | Later binding gets "Already bound to project WEB" |
| Same repository in two workspaces | — | Allowed. Each workspace syncs on its own; each sees the other's comments as ordinary GitHub comments, because markers carry the workspace id. |
| Duplicate tracked tickets for one issue | Index | Newer one gets `STOP_TRACKING {reason: DUPLICATE_LINK}` |

Limits used above: 10 assignees per issue; labels 50 / 100 characters (05); 100 issues or comments and 50 PRs per page; 10 pages per step per run (5 for PRs); 50 vanished-issue reads per run; 1,000 comments imported per issue; a warning above 1,000 open issues; 15 min device codes.

## Acceptance criteria

1. Connect GitHub shows a device code; entering it on github.com within 15 min creates an `APP_USER` connection with the right login and sets the member's `githubLogin`. No token string appears in any document state or operation input of the workspace.
2. With the access token's expiry forced into the past, the next request refreshes without a client secret; ten concurrent requests cause exactly one refresh; the stored pair is the new one.
3. A refresh answered with `bad_refresh_token` marks the connection "Reconnect needed" and pauses its repositories; other repositories keep syncing.
4. Binding a repository with 30 open issues, 5 open PRs and 10 issues closed after `importClosedSince` creates 40 tickets and no ticket for a PR. Open ones land in the intake status, closed ones by the state mapping, and ticket numbers follow issue creation order.
5. Ten minutes of polling a quiet repository leaves the token's `x-ratelimit-used` unchanged.
6. A title edited on GitHub shows on the ticket within 90 s while the app is in use, with the activity entry "GitHub: title changed by @login".
7. A title edited locally reaches GitHub within 15 s after the last keystroke stops.
8. Editing the title on both sides between polls creates a conflict and changes neither side. Keep GitHub's, Keep mine and Merge each end with the same title on both sides.
9. Adding label A locally and label B on GitHub between polls ends with both labels on both sides and no conflict. A label missing on GitHub is created with the project label's color.
10. Moving a tracked ticket to Done closes the issue as `completed`; to Canceled with `NOT_PLANNED`, as `not_planned`; to Canceled with `DUPLICATE`, as `duplicate`. Reopening the issue on GitHub moves the ticket to the default `UNSTARTED` status.
11. Moving a tracked ticket between Backlog, Todo and In Progress sends no request to GitHub.
12. A non-internal comment by a connected member appears on GitHub as that member with the marker. Editing and deleting it propagate. An internal comment never reaches GitHub. A comment by an unconnected member stays local with the "Connect GitHub to post it" notice.
13. Killing the Switchboard in the middle of an inbound run and restarting it produces no duplicate tickets or comments.
14. After an inbound change, the request log shows no `PATCH` for that ticket.
15. Publishing a native ticket creates one issue with its title, rendered description, labels and mapped assignees, and links the ticket. Killing the Switchboard between the `POST` and `LINK_ISSUE` and restarting still leaves exactly one issue.
16. An attachment image in a description pushes as a stand-in with a wrapper; a GitHub edit elsewhere in the body round-trips the attachment ref unchanged.
17. Deleting an issue on GitHub stops tracking with reason `DELETED` within 6 h (at once with webhooks). Transferring it to another repository of the same project re-links the ticket; to an unbound repository, stops tracking with reason `TRANSFERRED` and adds an `ISSUE` link.
18. With `x-ratelimit-remaining` below 1,000, polling pauses until reset while a local title edit still pushes.
19. In `IMPORT` mode, the request log shows only `GET` requests, and title and description are read-only in the UI and MCP.
20. Stop tracking leaves the issue unchanged, stops all sync for the ticket, and later polls don't import the issue again.
21. A PR from branch `alice/tl-42-login` adds a PR link to TL-42 with state `draft` or `open`. Marking it ready moves TL-42 to `prOpenedStatusId`. Merging it into the default branch moves TL-42 to `prMergedStatusId`. If the user then moves TL-42 back, it stays.
22. With two PRs linked to TL-42, merging the first leaves the status unchanged; merging the second moves it. A PR merged into a non-default branch moves nothing.
23. "Refs TL-7" links without moving TL-7; "skip TL-7" removes that link; "Fixes #123" on a tracked issue links the PR to its ticket.
24. On a hosted Switchboard, a delivery with a valid `X-Hub-Signature-256` triggers a sync within 5 s, an invalid signature is rejected, and a repeated `X-GitHub-Delivery` is ignored.
25. Removing a repository stops tracking its tickets with reason `REPOSITORY_REMOVED` and sends nothing to GitHub; binding it again offers to resume them.
26. A `PULL_REQUEST` link that Vetra Code adds for a repository no workspace connection can read moves the ticket to `prMergedStatusId` when Vetra Code reports it merged into the default branch, and github-sync sends no request for it.

## Later

- Sub-issues, milestones, issue types, GitHub Projects fields and Issue Status.
- CI check status on linked PRs; create a PR from a ticket.
- Branch links from polling (`create` / `delete` webhooks or branch listing).
- PR closing references from `closingIssuesReferences` (sidebar links, commit-message keywords).
- Reactions sync; copying images embedded on GitHub into attachments; uploading attachments to GitHub.
- Propagating label renames and deletions to GitHub.
- Device flow for GitHub Enterprise Server; registering the hosted app from a manifest.
- GitLab, Gitea, Forgejo, Bitbucket.

## GitHub facts used

Checked against docs.github.com on 2026-11-30.

| Fact | Source |
|---|---|
| Device flow must be enabled in the app's settings; the code request and polling take only `client_id`; codes last 900 s; poll interval 5 s; `slow_down`, `expired_token`, `access_denied`, `device_flow_disabled` | [Generating a user access token](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app) |
| A user token has only permissions both the user and the app have, and reaches only resources both can access; `GET /user/installations` lists them | Same page |
| User tokens expire after 8 h, refresh tokens after 6 months; expiration is on unless the app opts out; refresh needs `client_secret` "unless the user access token was generated using the device flow"; a used refresh token and the old access token stop working | [Refreshing user access tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens) |
| Revoking a token or grant through the API needs Basic auth with `client_id` and `client_secret`; users revoke under Settings → Applications → Authorized GitHub Apps | [OAuth authorizations API](https://docs.github.com/en/rest/apps/oauth-applications), [Reviewing authorized apps](https://docs.github.com/en/apps/using-github-apps/reviewing-and-revoking-authorization-of-github-apps) |
| Installation tokens come from a JWT and last 1 h | [Authenticating as an installation](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation) |
| 5,000 requests/h per user, shared with every app and token acting for that user; installations 5,000 rising to 12,500 (15,000 on Enterprise Cloud); secondary limits: 100 concurrent, 900 REST points/min, 80 content-creating requests/min and 500/h; `retry-after`, `x-ratelimit-reset` | [Rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) |
| A `304` to an authorized conditional request doesn't count against the primary limit; make requests serially; wait 1 s between writes | [Best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api) |
| List issues: `state=all`, `since`, `sort=updated`, `per_page` ≤ 100, includes PRs (`pull_request` key). Update: `state_reason` ∈ `completed`, `not_planned`, `duplicate`, `reopened`, ignored unless the state changes; `labels` and `assignees` replace the set and are silently dropped without push access. Get: `301` transferred, `410` deleted, `404` not readable | [Issues API](https://docs.github.com/en/rest/issues/issues) |
| Repository comment list with `since` and `sort=updated`; per-issue list; edit and delete by id | [Issue comments API](https://docs.github.com/en/rest/issues/comments) |
| Create label with `name`, `color` without `#`, `description` ≤ 100 characters | [Labels API](https://docs.github.com/en/rest/issues/labels) |
| Add up to 10 assignees per request; unassignable users are dropped silently; assignability check returns `204` / `404` | [Assignees API](https://docs.github.com/en/rest/issues/assignees) |
| List PRs has no `since`; `draft`, `merged_at`, `head.ref` in the list | [Pulls API](https://docs.github.com/en/rest/pulls/pulls) |
| Permissions per endpoint (Issues, Pull requests) for user and installation tokens | [Permissions required for GitHub Apps](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps) |
| Transfers only between repositories of the same owner; comments and assignees kept; labels kept if present in the target | [Transferring an issue](https://docs.github.com/en/issues/tracking-your-work-with-issues/administering-issues/transferring-an-issue-to-another-repository) |
| GitHub's closing keywords work only for PRs into the default branch | [Linking a PR to an issue](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue) |
| `closingIssuesReferences` on `PullRequest` | [GraphQL pulls reference](https://docs.github.com/en/graphql/reference/pulls) |
| Webhook headers `X-GitHub-Event`, `X-GitHub-Delivery`, `X-Hub-Signature-256` (`sha256=` HMAC hex, constant-time compare); `issues` actions include `deleted` and `transferred`; `issue_comment` covers PR comments; merged PRs arrive as `closed` with `merged: true`; `repository` `renamed` / `transferred` | [Webhook events](https://docs.github.com/en/webhooks/webhook-events-and-payloads), [Validating deliveries](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) |

**Not verified** (the design doesn't depend on them, or handles both answers):

- Whether a user token can read a public repository where the app isn't installed. The picker and errors assume it can't.
- Whether a GitHub App can have more than one webhook URL. The docs describe one URL per registration; the hosted design assumes one.
- Whether adding a label that doesn't exist creates it. The docs are silent; we create labels first.
- GitHub's maximum lengths for issue titles and bodies. Rejections are handled as `422`.
- Whether 10 is the total assignee cap per issue or only per request. We cap at 10 either way.
- Whether an issue's `updated_at` changes when a comment is added or deleted. Comments are polled separately.
- Whether an issue keeps its `node_id` after a transfer.
- What `state_reason` GitHub sets when a PR closes an issue. Inbound treats a missing reason as completed.
- Whether `duplicate` needs extra input such as the original issue.
- What happens to existing user tokens when a user revokes the app. We treat the next `401` as revoked.
