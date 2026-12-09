# GitHub sync

This spec covers how ticket-landia connects to GitHub, binds repositories to projects, imports GitHub issues, keeps tickets and GitHub issues in step in both directions, publishes native tickets as GitHub issues, and links pull requests to tickets. Types and operation names come from [03-domain-model.md](03-domain-model.md). Ticket fields, statuses and comments are in [05-tickets.md](05-tickets.md).

## Summary

- **One sync engine per workspace, on the Switchboard that owns the workspace drive** ([architecture](02-architecture.md#side-effects)). Connect never talks to GitHub and never holds a GitHub token.
- **Polling is the primary mechanism.** A desktop Switchboard can't receive webhooks, so each bound repository is polled every 60 s while the app is in use and every 5 min when idle, with conditional requests that cost no rate limit when nothing changed. A hosted Switchboard can add webhooks; polling of a repository whose webhooks are healthy then drops to every 10 min as a safety net.
- **Default auth is a GitHub App with the device flow.** The desktop app ships only the app's client id. No client secret is needed to sign in or to refresh, so none is shipped.
- **Three-way merge per field** against `SyncBase`. Title and description conflict when both sides changed; labels and assignees merge as sets; state never conflicts.
- **`remoteUpdatedAt` advances only when the whole remote version is accounted for.** A guarded field that didn't apply, or a field GitHub changed during a push, keeps the GitHub issue marked as newer, so the next run merges it again.
- **Status categories map to GitHub issue state.** Moving between open categories never touches GitHub. Closing pushes `state_reason` from the category and `CloseReason`. A reopen from GitHub lands in the project's default `UNSTARTED` status.
- **GitHub-originated operations never cause pushes.** The outbound processor skips bot-signed ticket operations, pushes are computed from state against `SyncBase` rather than replayed from operations, and pushed comments carry a marker.
- **Pull requests link by branch name and magic words.** github-sync keeps their link snapshots current, and the automation processor moves tickets to `prOpenedStatusId` and `prMergedStatusId` when a snapshot changes, forward only, once per event. Whether a PR closes its ticket is stored on the link (`Link.closing`).
- **An agent reaches GitHub only with its switch on.** "May post to GitHub" gates an agent's comments, publishing and edits to the synced fields of a tracked `TWO_WAY` ticket ([Agents and GitHub](#agents-and-github)).
- **M3 delivers the user-token paths; M8 adds app installations and webhooks.** Device flow, `gh`, pasted tokens, polling, import, two-way sync, publishing and pull requests ship in M3. A team's own GitHub App, installation tokens and webhooks ship in M8 with the hosted Switchboard ([README](README.md#build-order)).

## Authentication

### Prerequisites

The product owner creates two things ([13](13-open-questions.md#prerequisites)):

- A development GitHub App with the settings in [The ticket-landia GitHub App](#the-ticket-landia-github-app-local-default), whose client id the development builds ship.
- A sandbox GitHub organization with the app installed, for the nightly suite ([16](16-testing-and-verification.md#shared-harnesses)).

Neither blocks M3 (decided 2026-12-03). Until the app exists, `github.appClientId` is empty, device flow is hidden, and development and recordings use the `GH_CLI` token source ([Token sources](#token-sources)). Until the organization exists, the private repository `YasielCabrera/ticket-landia-sandbox` is the sandbox.

The production app, its owner and its client id are needed before M7, because the desktop release ships that client id.

### Connection kinds

A `GitHubConnection` in the workspace document names an account and points at a secret on the Switchboard (`secretRef`). The token never appears in document state, operation input, logs or Connect.

| `GitHubAuthKind` | How it is obtained | Refresh | Typical use |
|---|---|---|---|
| `APP_USER` | Device flow against the ticket-landia GitHub App (default) | Every 8 h, automatic | Desktop sync; a member's own comments everywhere |
| `GH_CLI` | `gh auth token --hostname <host> [--user <login>]`, run by the Switchboard when needed | Re-read every 5 min and after a 401 | Desktop fallback when the app can't be installed on an org |
| `PERSONAL_TOKEN` | Pasted fine-grained or classic token, or `GH_TOKEN` / `GITHUB_TOKEN` in the Switchboard's environment | None; replaced by hand | GitHub Enterprise; orgs that block apps |
| `APP_INSTALLATION` | The team's own GitHub App: JWT signed with its private key, exchanged for a 1 h installation token | Before expiry, automatic | Hosted Switchboards: background sync and webhooks (M8) |

`GH_CLI` and environment tokens only make sense where the Switchboard runs on the user's machine; the hosted Switchboard hides them. `host` is `github.com` unless `TICKET_LANDIA_GITHUB_HOSTS` allowlists it, `env:` refs come from an allowlist, `gh` runs through `execFile` with an argument array, and redirects are followed only on the same host ([14 §7](14-security.md#7-github-integration-hardening)).

### Token sources

Every GitHub request goes through one client, built from a token source. Each `GitHubAuthKind` has one source: `APP_USER` reads and refreshes the device-flow pair from the token store, `GH_CLI` runs `gh auth token`, `PERSONAL_TOKEN` reads the stored or environment token, and in M8 `APP_INSTALLATION` mints installation tokens. A source answers a token and its expiry, and is told when GitHub answered `401`. Polling, pushes, publishing and the picker routes take a client and never branch on the kind, so a connection can change kind without touching sync code.

The **Connect GitHub** dialog offers the sources this Switchboard can use, in this order:

1. **GitHub CLI**, when `gh` is on the Switchboard's `PATH` and logged in to the host. It is the first choice whenever it is present, because it needs no app installation and no new sign-in. One button per logged-in account: "Use GitHub CLI (<login>)".
2. **Sign in with GitHub** (device flow), when `github.appClientId` is set. Without a client id the button isn't shown.
3. **Use a token instead**: an environment token, or a pasted token ([Fallbacks](#fallbacks)).

A hosted Switchboard has no local `gh` and offers only the last two, plus app installations in M8.

### The ticket-landia GitHub App (local default)

The ticket-landia maintainers register one public GitHub App on github.com with these settings. Who owns it is an open prerequisite ([Prerequisites](#prerequisites)).

| Setting | Value |
|---|---|
| Device flow | Enabled (required; otherwise GitHub answers `device_flow_disabled`) |
| User-to-server token expiration | On (GitHub's default) |
| Webhook | Off. An app has one webhook URL, and desktop Switchboards can't receive deliveries. A team that wants webhooks registers its own app ([Hosted Switchboards](#hosted-switchboards)). |
| Repository permissions | Issues: read and write. Pull requests: read. Metadata: read (mandatory). |
| Where it can be installed | Any account |

The Switchboard config ships `github.appClientId` and `github.appSlug` (for install links); `TICKET_LANDIA_GITHUB_CLIENT_ID` and `TICKET_LANDIA_GITHUB_APP_SLUG` override them, for example to point a hosted deployment at the team's own app. Device flow sign-in is offered for `github.com` only in v1.

**Grants.** Every way of obtaining a token ends in a grant: the token store's record that one caller may turn one stored secret into a connection. A grant holds `{grantId, callerAddress, secretRef, host, kind, accountLogin, githubUserId}`, lasts 10 minutes and is spent by one `addGitHubConnection`. The client sees only `grantId` and `accountLogin`, so a `secretRef` never comes from a client.

**Device flow**, run by the routes under `/api/ticket-landia/github/device` ([Routes and mutations](#routes-and-mutations); the caller must be a workspace member). The routes store the token and answer a grant. They write no document: the connection is recorded by the `addGitHubConnection` mutation in step 5.

1. **Connect GitHub** calls `POST …/device/start`. The Switchboard posts `client_id` to `https://github.com/login/device/code` and returns `{attemptId, userCode, verificationUri, expiresAt, interval}`. Codes last 15 min.
2. The dialog shows the code with **Copy and open**, which copies it and opens `https://github.com/login/device`.
3. The Switchboard polls `https://github.com/login/oauth/access_token` with `client_id`, `device_code` and `grant_type=urn:ietf:params:oauth:grant-type:device_code` at the returned `interval` (default 5 s), adding 5 s on `slow_down`. `access_denied` and `expired_token` end the attempt with a message. Starting again cancels an earlier attempt for the same caller. Meanwhile the dialog polls `GET …/device/<attemptId>`, which answers `{status: pending | denied | expired | done}`.
4. On success the Switchboard calls `GET /user` and writes `{accessToken, accessTokenExpiresAt, refreshToken, refreshTokenExpiresAt, login, userId}` to the token store under a new `secretRef` owned by the caller's address, and makes a grant for it. The poll route then answers `{status: done, grantId, accountLogin}`. The token itself never leaves the Switchboard.
5. Connect calls the `addGitHubConnection {workspaceId, id, grantId}` mutation ([18](18-index-api.md#administrative-mutations)) with a new connection `id`. The mutation checks that the caller is a member and completed that grant, and dispatches as the bot `ADD_GITHUB_CONNECTION {connection: {id, host, kind: APP_USER, accountLogin, ownerAddress: caller, secretRef, createdAt}}` with the values of the grant. Connect then calls `setMemberGitHub {workspaceId, connectionId: id}`, which dispatches `SET_MEMBER_GITHUB {address: caller, githubLogin, githubUserId}` with the login and user id GitHub reported for that token. Neither value comes from an argument.
6. The dialog lists the installations the token reaches (`GET /user/installations`) and their repositories, through the picker routes. If none is installed, the dialog ends with **Install ticket-landia on GitHub** (`https://github.com/apps/<slug>/installations/new`) and a **Check again** button, which calls the same picker route with `refresh=true`.

A member who already has a token for the same host on this Switchboard, from another workspace, gets a connection that reuses the same `secretRef` without a new device flow: the dialog lists the caller's stored secrets (`GET …/github/secrets`), asks for a grant on the chosen one (`POST …/github/grants`) and calls `addGitHubConnection` with it. The token store counts how many `GitHubConnection`s, across the Switchboard's workspaces, reference each `secretRef`.

**Who adds and removes connections.** `ADD_GITHUB_CONNECTION` and `REMOVE_GITHUB_CONNECTION` are bot-only. Both run through mutations that check the caller first ([03](03-domain-model.md#workspace-ticket-landiaworkspace)):

| Mutation | Caller | Effect |
|---|---|---|
| `addGitHubConnection {workspaceId, id, grantId}` | A member, for a grant the member completed: a device flow, a pasted token, a stored secret of their own, or on a desktop a `gh-cli:` or `env:` ref from the allowlist ([14 §7](14-security.md#7-github-integration-hardening)). An admin, for an `APP_INSTALLATION` grant. | Dispatches `ADD_GITHUB_CONNECTION` and spends the grant. Errors: `GRANT_NOT_FOUND` (unknown, expired, spent, or another caller's), `DUPLICATE_CONNECTION` (the workspace already has a connection for that secret). |
| `removeGitHubConnection {workspaceId, id}` | The connection's `ownerAddress`, or an admin | Dispatches `REMOVE_GITHUB_CONNECTION {id}`. The token store deletes the secret when no connection references it any more. Error: `CONNECTION_NOT_FOUND`. |
| `setMemberGitHub {workspaceId, address?, connectionId?}` | A member, with a connection of their own. An admin, only to clear another member's mapping (`connectionId: null`). | Dispatches `SET_MEMBER_GITHUB` with the login and user id GitHub reports for that connection, or with nulls to clear. |

Removing a connection is never refused because a repository uses it. A repository whose `connectionId` names no connection of the workspace is paused with the error "Needs a connection" until an admin picks another one ([Failure modes](#failure-modes-and-limits)). Its tickets keep their content and their links, and pending pushes stay queued.

**Tokens and refresh.** User access tokens expire after 8 h; the refresh token lasts 6 months. The Switchboard refreshes 5 min before expiry by posting `client_id`, `grant_type=refresh_token` and `refresh_token`. GitHub requires the client secret for this unless the token came from the device flow, so no secret is involved. A refresh retires both the old access token and the old refresh token, so:

- Refresh is single-flight per secret. Requests that need a token wait for it.
- The new pair is written before it is used. If the write fails, the new pair stays in memory and is used, because the old pair no longer works.
- `bad_refresh_token` or `incorrect_client_credentials` deletes the secret and marks every connection using it, in every workspace, **Reconnect needed**. Every repository using those connections pauses with that error; nothing else breaks.
- While the app is closed nothing refreshes. On the next start the first request refreshes. A connection stays valid as long as the app runs at least once in 6 months.

**What shipping only a client id means:**

- The client id is public by design. Anyone can start a device flow with it, and GitHub shows "ticket-landia" on the approval page. The dialog says: "Only enter a code that ticket-landia showed you just now."
- The refresh token alone can mint access tokens for 6 months, so it is as sensitive as a password. The secret store file is readable only by the Switchboard's OS user, and tokens are never logged.
- The app can't revoke a token itself: GitHub's revoke endpoints require the client secret. **Disconnect** calls `removeGitHubConnection`, which removes the connection in this workspace only. The token store deletes the secret when no connection references it any more; while others do, the dialog names the workspaces that still use the token. The dialog links to `https://github.com/settings/apps/authorizations` with "To revoke access on GitHub too, click Revoke next to ticket-landia."
- A user token reaches only repositories where the app is installed **and** the user has access. Org owners may have to approve the installation. Members of orgs that won't install it use `GH_CLI` or a personal token.
- A user token shares the user's own limit of 5,000 requests per hour with every other app and token of that user. The [rate budget](#rate-limits-and-backoff) is sized for that.

### Fallbacks

The Connect GitHub dialog has **Use a token instead**, which lists what the Switchboard can find:

- **GitHub CLI**: shown when `gh` is on the Switchboard's `PATH` and logged in to the host; the user picks the account. The connection stores `secretRef: gh-cli:<host>:<login>`, never the token.
- **Environment token**: shown when `GH_TOKEN` or `GITHUB_TOKEN` is set; stored as `secretRef: env:<NAME>`.
- **Paste a token**: fine-grained token with Issues read and write, Pull requests read and Metadata read on the repositories to sync, or a classic token with `repo`. The dialog sends it in the body of `POST …/github/tokens`; a token never travels in a GraphQL request ([14 §6](14-security.md#6-secrets)). The Switchboard checks it with `GET /user` and a repository read, stores it, and answers `{grantId, accountLogin}`.

The first two come from `GET …/github/local-accounts`, which a hosted Switchboard doesn't serve; picking one asks for a grant with `POST …/github/grants`. In each case Connect then calls `addGitHubConnection` with the `grantId`, and `setMemberGitHub`, as in step 5 of the device flow. These connections get `kind` `GH_CLI` or `PERSONAL_TOKEN`. For GitHub Enterprise hosts they are the only option in v1; the API base is `https://<host>/api/v3`, or `https://api.<host>` for `*.ghe.com`.

### Hosted Switchboards

This section ships in M8. A hosted Switchboard uses the team's own GitHub App, because installation tokens need the app's private key and webhook deliveries go to the one URL in the app's settings. The admin registers an app with the permissions above, device flow enabled, webhook on, and subscriptions to **Issues**, **Issue comment**, **Pull request** and **Repository**, then sets `TICKET_LANDIA_GITHUB_APP_ID`, `TICKET_LANDIA_GITHUB_CLIENT_ID`, `TICKET_LANDIA_GITHUB_PRIVATE_KEY` and `TICKET_LANDIA_GITHUB_WEBHOOK_SECRET` on the Switchboard.

- **Settings → GitHub → Add installation** lists the app's installations (`GET …/github/app/installations`, which calls GitHub's `GET /app/installations`). An admin picks one, Connect asks for a grant on it (`POST …/github/grants`) and calls `addGitHubConnection`, which dispatches `ADD_GITHUB_CONNECTION` with `kind: APP_INSTALLATION` and `accountLogin: <org>`. Its `secretRef` names the installation id; the private key stays in the environment.
- Background sync, field pushes and publishing use the installation token, which has its own limit (5,000 per hour, rising with repositories and users up to 12,500). Changes appear on GitHub as `<app>[bot]`.
- Members still connect their own accounts through the same app's device flow, so their comments post as them.

Members' tokens on a hosted Switchboard live on that server. The Connect GitHub dialog says so on hosted workspaces.

#### Webhooks

A GitHub App has one webhook URL, so the team's app has **one endpoint per Switchboard**, and the Switchboard routes each delivery to the workspaces and repositories it concerns.

1. **Register.** The github-sync factory calls `module.http.webhooks.register` for one family, `github`, with `methods: ["POST"]`, `verify: { scheme: "hmac-prefixed", secret: TICKET_LANDIA_GITHUB_WEBHOOK_SECRET }` (`x-hub-signature-256`, `sha256=<digest>`, failing closed), `dedupe: { field: { header: "x-github-delivery" } }` with the default 300 s window, and the default 1 MiB body cap. `register` replaces a family of the same name, so the call is safe each time the factory runs.
2. **The app's endpoint** is `endpointFor("app")`. Settings → GitHub shows its URL (`PUBLIC_URL` + `/webhooks/<token>`) for the admin to paste into the app's settings. **Rotate** revokes the endpoint and makes a new one, and the admin pastes the new URL.
3. **Route a delivery.** The handler reads `installation.id` and `repository.id` from the payload:
   1. Find the `APP_INSTALLATION` connections on this Switchboard whose installation id equals `installation.id`. None: answer `200` and drop the delivery.
   2. Among the repositories bound through those connections, in every workspace, find the ones whose `githubRepoId` equals `repository.id`. None: answer `200` and drop the delivery ([14 §7](14-security.md#7-github-integration-hardening)).
   3. For each match, record the delivery time on that repository and act as in step 4. One repository bound in two workspaces gets two matches.
4. **Act.** A delivery never applies its payload directly, except `issues.deleted`, `issues.transferred` and `issue_comment.deleted`, which polling can't see. A `repository` `renamed` or `transferred` delivery refreshes the repository's owner and name (`UPDATE_REPOSITORY`). Every other delivery schedules an immediate sync of that repository, debounced 2 s, so there is one code path.
5. **Health is per repository.** A repository's webhooks are healthy while a delivery for it arrived in the last 24 h. A healthy repository is polled every 10 min; any other at the normal interval ([Schedule](#schedule)). A quiet repository therefore returns to normal polling, which costs nothing because every poll is conditional.

As built (2026-12-06): the delivery times live in a private `repository_deliveries` table, which is what the health check and the status route read. The platform drops a repeated delivery id inside a 300 s window, so a redelivery in that time never reaches the handler. A `repository` `renamed` or `transferred` delivery makes the Switchboard read the repository again from GitHub instead of applying the payload's names.

**Repository webhooks made by hand.** A hosted Switchboard without its own app can still receive deliveries. The repository row offers **Webhook URL**, which is `endpointFor("repo:<repositoryId>")` in the same family, to paste into the repository's webhook settings on GitHub with the same secret. A delivery to such an endpoint is acted on only when its `repository.id` equals that repository's `githubRepoId`; it needs no `installation.id`. **Rotate** on the row replaces the URL. These are the only per-repository endpoints.

Webhook URLs take no bearer token. Switchboard serves them as public routes, which `REQUIRE_AUTHENTICATED_CALLER` doesn't cover, so a new or rotated endpoint works at once and none is added to the exempt list ([Q34](../../spikes/q34/README.md), [14 §2](14-security.md#2-network-exposure)). The HMAC is each delivery's proof.

### Permissions and token choice

Issues read covers listing issues, comments and assignable users; Issues write covers editing issues, comments and creating labels; Pull requests read covers listing PRs; Metadata read covers repository details. GitHub silently drops label and assignee changes from a token without push access to the repository; a push detects this by comparing the response with what it sent ([Outbound sync](#outbound-sync)).

- Polling, imports, field pushes, publishing, label creation and live reads use the repository's connection (`Repository.connectionId`).
- Comment create, edit and delete use the comment author's connection, else the rules in [Comments outbound](#comments-outbound).
- The rate-limit pause follows the token, so a paused member's token never blocks the repository connection.

### Mapping GitHub logins to members

- `MemberProfile.githubLogin` and `githubUserId` are written only by the bot through `SET_MEMBER_GITHUB`, behind the `setMemberGitHub` mutation ([18](18-index-api.md#administrative-mutations)). A member sets their own mapping by naming one of their connections; the login and user id are the ones `GET /user` returned for that connection's token, never arguments. An admin can clear another member's mapping in Settings → Members and can't set one.
- Matching uses `githubUserId` first, then the login ignoring case. When GitHub reports a changed login for a known user id, the bot updates the profile.
- Inbound assignees and comment authors that match a member display as that member. Assignees are stored as `{address}` for mapped members and `{githubLogin}` otherwise, matching 05's one-of rule.
- On push, a member assignee is sent as their `githubLogin`. Members without a login stay local-only assignees; the assignee chip shows "Not on GitHub".
- A changed login changes what a push sends for that member, so github-sync queues the tickets it affects ([Push queue](#push-queue)).
- When the member who owns a connection leaves the workspace, the connection is removed from it and every repository bound through it pauses with "Needs a connection" until an admin picks one ([04](04-identity-and-access.md#removing-a-member)).

## Repositories

### Binding

Project settings → Repositories → **Add repository** (admins). The picker lists repositories readable through a chosen connection: for `APP_USER`, the installations' repositories; for other kinds, `GET /user/repos`. Each row shows whether GitHub issues are enabled.

| Rule | Detail |
|---|---|
| One repository, one project | A repository (`githubRepoId`) binds to at most one project per workspace. The picker greys out repositories bound elsewhere and names the project. If two admins bind the same repository offline, github-sync syncs the earlier binding and puts "Already bound to project WEB" on the later one. |
| Several repositories per project | Allowed. Each has its own mode, intake status and connection. |
| Default repository | Exactly one per project while any is bound: the first one bound, until an admin picks another. It is the target of "Publish to GitHub" and of `publishNewTickets`. |
| Repository identity | `githubRepoId`, GitHub's numeric repository id, is the identity. `Repository.id` names one binding and changes when the repository is removed and bound again. Every ticket link stores both: `GitHubIssueLink.repositoryId` (the binding) and `GitHubIssueLink.githubRepoId` (the identity). Owner and name are refreshed from GitHub when it reports a rename or transfer; the bot dispatches `UPDATE_REPOSITORY`. |

Operations (project document; admins, and the bot for renames): `ADD_REPOSITORY {repository, at}`, where `repository` mirrors the `Repository` type (`id, host, owner, name, githubRepoId, connectionId, syncMode, intakeStatusId, importClosedSince?, isDefault, publishNewTickets`, [03](03-domain-model.md#operation-catalog)); `UPDATE_REPOSITORY {id, …changed fields}`; `REMOVE_REPOSITORY {id}`. Setting `isDefault` clears it on the others; removing the default makes the first remaining one default. `SET_SYNC_STATUS` stays system-only.

**The GitHub issue link table.** github-sync keeps one private row per linked GitHub issue, keyed by `(githubRepoId, number)`, with the ticket's document id and its tracking state. The key uses the identity, never the binding, so the rows survive a removal and a new binding. The table is rebuilt from `Ticket.github` of every ticket ([03](03-domain-model.md#switchboard-private-tables)).

**Removing** a repository asks for confirmation, then github-sync dispatches `STOP_TRACKING {reason: REPOSITORY_REMOVED}` to each tracked ticket of it. Tickets keep their content and their `owner/name#n` reference. Nothing changes on GitHub. A new binding of the same repository waits for this job to finish before its import starts.

**Binding the same repository again** creates a new `Repository.id`, so the stopped tickets hold a `repositoryId` that names no binding. github-sync finds them through the link table: the tickets of this project whose `github.githubRepoId` equals the new binding's `githubRepoId` and whose `stoppedReason` is `REPOSITORY_REMOVED`. The Add repository dialog offers **Resume tracking N tickets**; N comes from the binding preview route. When the admin accepts, the dialog calls `POST …/github/repositories/<repositoryId>/resume-tracking` ([Routes and mutations](#routes-and-mutations)), and github-sync does this for each ticket, as the bot:

1. If the repository's owner or name changed while it was unbound, dispatch `REPOINT_GITHUB_ISSUE` with the current values ([Missing GitHub issues](#missing-deleted-and-transferred-github-issues)).
2. Dispatch `RESUME_TRACKING {repositoryId}` with the new binding's id. The reducer stores it as `github.repositoryId` and sets `tracking: TRACKED` ([Stop and resume tracking](#stop-and-resume-tracking)).

Tickets stopped for the reason `USER` stay stopped. The initial import of the new binding creates no ticket for a GitHub issue that has a link row, stopped or not.

### Sync modes

`SyncMode` covers GitHub issues and comments. Pull request linking runs for every bound repository whatever the mode.

| Mode | GitHub → ticket-landia | ticket-landia → GitHub |
|---|---|---|
| `OFF` | Nothing. Linked tickets keep their link and show "Sync off". | Nothing |
| `IMPORT` | New GitHub issues become tickets; title, description, labels, assignees, state and comments follow GitHub | Nothing. `IMPORT` never sends a write request. Title and description are read-only in the UI and MCP; local label, assignee and status changes stay local and survive the set merge. |
| `TWO_WAY` (default) | As `IMPORT` | Title, description, labels, assignees, state and comments; publishing native tickets |

Changing `IMPORT` or `OFF` to `TWO_WAY` asks first, because local values may differ from GitHub:

1. The dialog reads `GET …/github/repositories/<repositoryId>/differences`, which answers how many tracked tickets have a synced field that differs from `base`, and asks **Send local changes to GitHub** or **Replace local values with GitHub's**.
2. The dialog posts the answer to `POST …/github/repositories/<repositoryId>/mode-switch {keep: LOCAL | REMOTE}`, which records it in the repository binding table and writes no document. The admin's client then dispatches `UPDATE_REPOSITORY {id, syncMode: TWO_WAY}` itself.
3. github-sync reacts to the `UPDATE_REPOSITORY` ([Push queue](#push-queue)). It first runs one inbound pass from the saved watermark, so changes made on GitHub in between are applied. With `LOCAL` it then queues a push for every tracked ticket of the repository that still differs from `base`. With `REMOTE` it dispatches, for each such ticket, an `APPLY_REMOTE` that sets the differing fields to GitHub's values and `base` to them, and queues nothing.
4. With no recorded answer, which happens when the mode was changed offline or by another client, github-sync pushes nothing for the repository and shows the question on the repository row ("N tickets differ from GitHub") until an admin answers it.

### Intake status

`intakeStatusId` is where newly imported open GitHub issues land. It defaults to the project's default `BACKLOG` status and must be a `BACKLOG`, `UNSTARTED` or `STARTED` status. Closed GitHub issues land by the [state mapping](#github-state-to-status). Imported tickets go to the end of their column. If the intake status is deleted, `DELETE_STATUS` repoints it to `reassignTo`.

### Initial import

Runs right after binding, as a background job with progress on the repository row ("Importing 120 of 342").

1. Labels: list the repository's labels and show the [label mapping](#labels) preview before the import starts.
2. Open GitHub issues: `GET /repos/{o}/{r}/issues?state=open&sort=created&direction=asc&per_page=100`. Items with a `pull_request` key are skipped. For each page the import builds the new documents' headers, which fix their ids, calls the allocator's `reserveNumbers(projectId, ticketIds[])` with those ids in GitHub issue order ([02](02-architecture.md#allocator-protocol)), and then creates the documents. Ticket numbers therefore follow GitHub issue creation order, whatever order the allocator processor sees the documents in. A ticket's id derives from its workspace, repository and GitHub issue number, so a crash between the link row and the document leaves nothing to duplicate.
3. Closed GitHub issues, only when `importClosedSince` is set. Then step 2 reads `state=all` in the same order and keeps the open GitHub issues and those whose `closed_at` is on or after the date, so numbers follow creation order across open and closed GitHub issues. A separate `state=closed&since=<date>` pass would number every closed GitHub issue after every open one.
4. Comments: for each imported GitHub issue with `comments > 0`, all its comments, up to 1,000 per GitHub issue. A ticket with more shows "Older comments are on GitHub".
5. The watermark is set to the bind time, so incremental sync picks up anything that changed during the import.

More than 1,000 open GitHub issues shows a warning with the count before the import starts and asks to confirm. The import resumes after a restart from its last page.

After the initial import, a GitHub issue unknown to github-sync is imported when it is open, or was created after the binding, or closed on or after `importClosedSince`. An old closed GitHub issue that only gets a new comment is not imported.

### Labels

Project labels and GitHub labels match by name, ignoring case. 05 makes label names unique per project ignoring case and caps them at 50 characters, so the match is unambiguous.

- **Inbound:** a GitHub label with no project label is created in the project by the bot (`CREATE_LABEL`, with GitHub's color) the first time an imported GitHub issue carries it. The binding preview lists these and offers **Create all now**.
- **Outbound:** before pushing a ticket's labels, github-sync creates any label missing on GitHub with `POST /repos/{o}/{r}/labels` (`name`, color without `#`, description cut to 100 characters). A 422 because it already exists refreshes the label cache and continues. A 403 drops that label from the push and shows "Can't create label 'x' on acme/api".
- The repository's label list is cached per repository and refreshed with a conditional request every 10 min while a push needs it.
- Renaming a project label is not propagated as a rename. Tracked tickets that carry it push the new name like any label change, paced by the push queue; the old label stays on GitHub. Deleting a project label removes it from tickets (05), and those removals push.
- Label groups don't sync.

## Inbound sync

### Schedule

An interval started by the github-sync processor factory runs one loop per Switchboard process, guarded by a lock row ([02](02-architecture.md#side-effects)). Each bound repository has its own next-run time:

| Condition | Interval |
|---|---|
| Workspace in use: a Connect client synced or queried the index in the last 5 min, or an MCP request arrived | 60 s |
| Idle | 5 min |
| The repository's webhooks are healthy ([Webhooks](#webhooks), M8) | 10 min |
| After an error | 1, 2, 4, 8, 16, then 30 min |
| **Sync now** (repository row, ticket Refresh) | Immediately |
| Switchboard starting | Immediately, then the normal interval |

Only one run per repository is in flight. Requests per token are serial.

### One run

All reads send `If-None-Match` with the ETag stored for that exact URL. A `304` costs no rate limit. Every request sends `X-GitHub-Api-Version` pinned at build time (the docs currently show `2026-03-10`).

| Step | Request | Notes |
|---|---|---|
| 1. GitHub issues | `GET /repos/{o}/{r}/issues?state=all&sort=updated&direction=asc&since=<W − 5 min>&per_page=100` | Skips `OFF` repositories. Skips pull requests. |
| 2. Comments | `GET /repos/{o}/{r}/issues/comments?sort=updated&direction=asc&since=<CW − 5 min>&per_page=100` | Keeps comments whose GitHub issue number is a tracked ticket; drops PR comments. |
| 3. Pull requests | `GET /repos/{o}/{r}/pulls?state=all&sort=updated&direction=desc&per_page=50` | All modes. There is no `since`, so the list is read newest first down to the PR watermark and applied oldest first ([Polling](#polling)). At most 5 pages per tick. |
| 4. Linked PRs elsewhere | `GET /repos/{o}/{r}/pulls/{n}` for each linked PR in a repository no project binds | Every 5 min, per workspace ([Links and snapshots](#links-and-snapshots)) |
| 5. Vanished check | See [Missing GitHub issues](#missing-deleted-and-transferred-github-issues) | Every 6 h and after Sync now |

**Watermarks.** `W`, `CW` and the PR watermark are GitHub `updated_at` values kept in github-sync's cursor table. GitHub issues and comments arrive in ascending order, and `W` or `CW` advances to each item's `updated_at` after that item is applied, so a crash resumes where it stopped. The PR list arrives newest first, so its watermark moves only after a full pass ([Polling](#polling)). The 5 min overlap re-reads recent items; they are skipped by the rules below. Because a watermark moves only when something changed, quiet polls hit the same URL and get `304`. A run reads at most 10 pages per step and continues on the next tick.

The cursor table also keeps, per tracked GitHub issue, `seenUpdatedAt`: the `updated_at` of the newest version of the GitHub issue whose merge is finished. It lets a version that changed no synced field be skipped without an operation on the ticket ([Applying a GitHub issue](#applying-a-github-issue)).

### Applying a GitHub issue

For each GitHub issue, github-sync looks up `(githubRepoId, number)` in its link table:

| Found | Action |
|---|---|
| Nothing, and the import rule says import | Body carries a publish marker for a ticket of this workspace → adopt it (see [Publishing](#publishing-native-tickets)). Otherwise create a ticket. |
| A ticket with `tracking: STOPPED` | Skip. Stopped GitHub issues are never re-imported. |
| A tracked ticket | Apply the skip rule. Unless it says skip, run the merge procedure. |

**What `remoteUpdatedAt` means.** Let `known` be the later of the ticket's `github.remoteUpdatedAt` and the cursor table's `seenUpdatedAt` for the GitHub issue. Every synced field of the GitHub issue as GitHub had it at `known` is accounted for on the ticket: it equals `base`, or it is held in `conflict.remote`. Each rule below keeps that true, so a remote change is never marked as seen before it is merged.

**Skip rule.** Compare the GitHub issue's `updated_at` with `known`:

| `updated_at` | Action |
|---|---|
| Older than `known` | Skip. This is an overlap read. |
| Equal to `known` | Compare the GitHub issue's title, body hash, labels, assignees and state with `base`, and a conflicted field with `conflict.remote`. All equal: skip, because this is our own push or a version already merged. Any difference: merge. GitHub's `updated_at` has a resolution of one second, so another person's edit can carry the same value as our push. |
| Newer than `known` | Merge. |

**Merge procedure**, for one GitHub issue version R:

1. Read the ticket's current state: the local values, `base`, `conflict` and `remoteUpdatedAt`.
2. Run the [three-way merge](#three-way-merge).
3. If the result changes no local value, no `base` field and no conflict, dispatch nothing. Set `seenUpdatedAt` to R's `updated_at` and stop. A new comment, a reaction or a milestone change on GitHub ends here, so it adds no operation to the ticket.
4. If the result has conflicts that `conflict` doesn't already hold with the same remote values, dispatch `SET_CONFLICT` ([Conflicts](#conflicts)).
5. If the result applies a field, changes a set, changes the state or updates `base`, dispatch `APPLY_REMOTE` with a guard on each field it applies.
6. Go back to step 1. The pass after a clean apply stops at step 3. A pass after a failed guard sees the field changed on both sides and raises the conflict in step 4.
7. After three passes in one run, leave the GitHub issue for the next run. `seenUpdatedAt` hasn't moved, so the next run merges this version again.

**Creating a ticket** is idempotent per GitHub issue: github-sync writes the link row first, then checks the index for a ticket with that `github_repo` and `github_number` before creating the document. It creates the document with `INIT_TICKET {projectId, source: GITHUB, title, description, revisionId, statusId, sortKey, labelIds, assignees, createdAt, createdBy}` (the GitHub issue's `created_at`; `createdBy` is the bot actor with `githubLogin` set to the GitHub issue's author; github-sync makes the `revisionId`) and `LINK_GITHUB_ISSUE` (bot) carrying the snapshot, then records the document id. If two tracked tickets ever point at one GitHub issue, the older stays and the other gets `STOP_TRACKING {reason: DUPLICATE_LINK}`.

**`APPLY_REMOTE`** is dispatched by the bot (the Switchboard's key) through the write client. Its input carries guarded changes so a local edit made between the merge's read and the operation is never overwritten:

```text
APPLY_REMOTE {
  at, remoteUpdatedAt, state, stateReason, owner?, name?, url?
  title?:       { value, ifLocal }            # applied only if the current title equals ifLocal
  description?: { value, ifRevisionId, revisionId }   # applied only if descriptionRevisionId equals ifRevisionId
  status?:      { statusId, sortKey, ifStatusId }
  addLabelIds, removeLabelIds, addAssignees, removeAssignees   # deltas, commute with local edits
  base: SyncBase                              # the new agreed values; a conflicted field repeats its current base value
}
```

The reducer applies it in this order:

1. No `github` block: `NotLinked`. A `remoteUpdatedAt` older than `github.remoteUpdatedAt`: do nothing. That is not an error.
2. For each guarded field present in the input (`title`, `description`, `status`): when its guard holds, set the value and set that field's part of `base` from the input (`base.title`, `base.bodyHash`, `base.state`). When its guard fails, change nothing: the local value stays, and that field's part of `base` keeps its old value.
3. For each of those three fields absent from the input, set its part of `base` from the input. github-sync leaves a field out when there is no value to apply: both sides already hold the same value, which it sends as the new `base`, or the field is unchanged or in conflict, for which it repeats the current `base` value.
4. Apply the label and assignee deltas, and set `base.labels` and `base.assignees` from the input. `addAssignees` is applied up to the ticket's limit of 10 and the entries beyond it are ignored; `APPLY_REMOTE` never throws `AssigneeLimit`.
5. Set `state`, `stateReason` and, when present, `owner`, `name` and `url`. They show what GitHub says and take part in no merge.
6. Set `github.remoteUpdatedAt` and `syncedAt` only when every guard in the input held. When one failed, `remoteUpdatedAt` keeps its old value, so the GitHub issue still counts as newer and the merge procedure handles it again.

Applying a description sets `descriptionRevisionId` to the input's `revisionId`, which github-sync makes because reducers never create revision ids, and bumps the `descriptionRevision` counter ([03](03-domain-model.md#ticket-ticket-landiaticket)), so an open editor shows its Reload / Keep mine banner. An inbound reopen of an archived ticket also dispatches `RESTORE`.

### Comments inbound

| Remote comment | Action (bot) |
|---|---|
| Known `commentId`, body hash equals `syncedBodyHash` | Nothing |
| Known, body changed | `APPLY_REMOTE_COMMENT_EDIT {id, body: parseComment(remote body), syncedBodyHash}`. If the local body had also changed, GitHub wins; the local text stays in the operation history. |
| Unknown, body has our marker for a local comment of this workspace | Link it: `MARK_PUSHED {comment: {id, github}}`. No new comment. |
| Unknown | `IMPORT_REMOTE_COMMENT {id, body, internal: false, at: created_at, github}` where `id` is a UUID v5 of `<githubRepoId>:<commentId>`, so a repeated dispatch is a no-op |
| Deleted (webhook, deep check, or ticket Refresh) | `APPLY_REMOTE_COMMENT_DELETE {id}` |

The body hash is the SHA-256 of the comment body exactly as GitHub holds it, with line endings normalized to `\n`. For a comment ticket-landia posted, that is the decorated body as sent, with its attribution line, reply quote and marker ([Comments outbound](#comments-outbound)); `syncedBodyHash` stores the same hash, so an untouched comment always compares equal. `parseComment()` turns a remote body back into the local one: it strips the attribution line, the reply quote and the marker, then applies `parse()` ([Body rendering](#body-rendering)). A body that someone edited on GitHub so that a decoration no longer matches keeps that text.

These three operations are bot-only ([03](03-domain-model.md#ticket-ticket-landiaticket)); `ADD_COMMENT`, `EDIT_COMMENT` and `DELETE_COMMENT` stay with comment authors. `IMPORT_REMOTE_COMMENT` sets `author` to the bot actor with `githubLogin` set to the comment's GitHub author; the UI shows the member mapped to that login, else `@login`. Replies don't exist on GitHub, so inbound comments are always top level.

Comment deletions don't show in the comments list. They are found by webhooks on hosted Switchboards, by **Refresh** on a ticket (lists that GitHub issue's comments), and by a deep check that re-lists the comments of each tracked open GitHub issue at most once a day, at most one request per second, all conditional.

### Missing, deleted and transferred GitHub issues

Every 6 h, github-sync lists all open GitHub issues (conditional, per page) and compares them with tracked tickets whose `github.state` is open. Each missing one is read with `GET /repos/{o}/{r}/issues/{n}`, at most 50 per run:

| Answer | Meaning | Action |
|---|---|---|
| `200`, closed | Closed and the list lagged | Apply normally |
| `301` | Transferred | Follow `Location`. Target bound to the same project: re-point with `REPOINT_GITHUB_ISSUE` (below), then merge the GitHub issue as usual. Target bound to another project: `STOP_TRACKING {reason: TRANSFERRED}`; that project imports the GitHub issue as a new ticket, and the banner links to it. Unbound: `STOP_TRACKING {reason: TRANSFERRED}` and an `GITHUB_ISSUE` link to the new URL. |
| `410` | Deleted | `STOP_TRACKING {reason: DELETED}` |
| `404` | Deleted or moved somewhere we can't read, **or** access lost | First `GET /repos/{o}/{r}`. Repository readable → `STOP_TRACKING {reason: MISSING}`. Not readable → repository error, nothing changes on tickets. |

**`REPOINT_GITHUB_ISSUE {repositoryId, githubRepoId, owner, name, number, nodeId, url, at}`** is bot-only. It replaces those seven fields of the ticket's `github` block and leaves everything else as it was: `base`, `conflict`, `remoteUpdatedAt`, the tracking state and the ticket's content. It fails with `NotLinked` on a ticket without a `github` block. github-sync uses it when the GitHub issue itself moved (a transfer inside the project) and when a new binding finds the repository renamed ([Binding](#binding)). `LINK_GITHUB_ISSUE` can't do this job, because it refuses a ticket that is already linked (`AlreadyLinked`). After a `REPOINT_GITHUB_ISSUE`, github-sync moves the link table row to the new `(githubRepoId, number)`.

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

A quiet repository costs nothing per poll because every read is conditional. A change costs one or two requests for the read plus one per changed GitHub issue. The repository row shows "Paused until 14:05 (rate limit)".

### Idempotency

Processors and timers deliver at least once. Every inbound effect is safe to repeat:

- `APPLY_REMOTE` ignores stale input and guards each field.
- Imported comments have deterministic ids; `IMPORT_REMOTE_COMMENT` with an existing id does nothing.
- Ticket creation is keyed by the link row and checked against the index.
- Watermarks only move after the item is applied. The PR watermark moves only after a full pass.
- A merge that changes nothing writes no operation; it only moves `seenUpdatedAt` in the cursor table. Losing that table costs one repeated merge per GitHub issue, which again changes nothing.
- `SET_SYNC_STATUS` is dispatched only when a repository's `lastError` appears, changes or clears, with `lastSyncedAt` and `openGitHubIssueCount` as of that moment, so the project document grows neither with polls nor with time ([03](03-domain-model.md#project-ticket-landiaproject), D9). The live "Synced 40 s ago" and the live open-issue count come from `GET /api/ticket-landia/github/status`.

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

05 asks for confirmation when a person's move closes or reopens a GitHub issue; MCP calls don't confirm.

### Agents and GitHub

An agent acts for a human, and each agent has a switch, "may post to GitHub" (`AgentEntry.mayPostToGitHub`, default off, D14 and D23). The switch gates everything an agent could make visible on GitHub:

| Agent action | Switch on | Switch off |
|---|---|---|
| Edit a synced field (title, description, labels, assignees, state) of a tracked ticket in a `TWO_WAY` repository | Pushes like a member's change | The MCP route returns `denied: github_posting` and writes nothing ([10](10-agent-api.md#limits-on-agents)) |
| Non-internal comment on such a ticket | Posts with the member's token ([Comments outbound](#comments-outbound)) | `denied: github_posting` |
| Publish a native ticket | `REQUEST_PUBLISH` | The `publish` default resolves to `false`; an explicit `publish: true` returns `denied: github_posting` |
| Edit a native ticket, or a tracked ticket in an `OFF` repository; edit the labels, assignees or status of a tracked ticket in an `IMPORT` repository; internal comments | Allowed | Allowed |
| Edit the title or description of a tracked ticket in an `IMPORT` repository | `denied: import_read_only`: they are read-only for everyone ([Sync modes](#sync-modes)) | The same |

"State" here means a status move across the closed line, and that line stays shut for agents whatever the switch says ([10](10-agent-api.md#limits-on-agents)). Moving a tracked ticket among open statuses sends nothing to GitHub, so it is allowed with the switch off.

The route's check is the main one. github-sync repeats it, because an agent's key can sign an operation that never passed the route. For every ticket operation whose signer's app key is a registered agent key, the processor reads that agent's entry in the workspace document:

1. `mayPostToGitHub` is true, `access` is `TICKETS` and the agent isn't revoked: treat the operation as a member's.
2. Otherwise, for an operation that touches a synced field: queue nothing, and add the touched fields to `heldFields` on the ticket's `push_queue` row, with `holdReason: AGENT`. The push worker leaves held fields out of every `PATCH`, as it does for conflicted fields.
3. Otherwise, for a non-internal `ADD_COMMENT`, `EDIT_COMMENT` or `DELETE_COMMENT`: don't post, edit or delete on GitHub. For `REQUEST_PUBLISH`: don't publish.
4. The ticket shows "Not sent to GitHub: changed by an agent that may not post" with **Send to GitHub**. A hold on a field ends when a member's operation changes that field, or when a member clicks **Send to GitHub**, which calls the Retry route.

**Automation that an agent sets off (D29).** An agent can't move a tracked ticket across the closed line itself, but two automations can do it on the back of an agent's operation: the merge move, when an agent links a pull request that is already merged ([Automation](#automation)), and the sub-ticket rules, when an agent closes a native parent whose children are tracked ([05](05-tickets.md#sub-tickets)). The automation still moves the ticket in ticket-landia. When the operation that set the move off was signed by an agent's key, the automation calls `enqueuePush` with the state held: `state` goes into `heldFields` with `holdReason: AGENT_AUTOMATION`, nothing is sent, and the ticket shows "Not sent to GitHub: closed by automation after an agent's change" with **Send to GitHub**. The hold follows a cascade, so a move set off by a held move is held too. This applies to every agent, whatever its switch says, like the closed line itself. Automation tells the two merge cases apart by the link's first snapshot: an agent's `tl_ticket_link` adds the link with no snapshot state, and when github-sync's first `UPDATE_LINK_SNAPSHOT` of that link already says `merged`, the PR merged before the agent linked it. A merge move that follows a later change on GitHub (the pull request merges after the agent linked it) was set off by github-sync's snapshot update and not by the agent, and pushes as usual.

### Push queue

The github-sync processor reacts to ticket operations. For an operation **not** signed by the bot that touches a synced field, it upserts one row per ticket in its private `push_queue` table:

- `dueAt` = 10 s after the latest such operation (2 s for a status change across the closed line), and never later than 60 s after the row was first queued. Typing in the description keeps pushing the deadline out; a long editing session still pushes once a minute.
- Bot jobs that change synced fields for reasons other than GitHub (PR automation, sub-ticket rules, label deletion) call `enqueuePush(ticketId)` directly, because the processor skips bot-signed ticket operations.

Some changes outside the ticket alter what a push would send. The processor also reacts to these operations, whoever signed them, and queues every tracked ticket of a `TWO_WAY` repository that they affect. It finds the tickets through the index tables joined with its link table.

| Operation | Tickets queued |
|---|---|
| Project `UPDATE_LABEL` that changes a label's name | Tracked tickets of the project that carry the label. The push sends the new name; the old label stays on GitHub ([Labels](#labels)). |
| Project `UPDATE_REPOSITORY` that changes `syncMode` to `TWO_WAY` | Per the recorded answer of the mode switch ([Sync modes](#sync-modes)) |
| Project `UPDATE_REPOSITORY` that changes `connectionId` | Tracked tickets of the repository with a pending or failed push |
| Workspace `SET_MEMBER_GITHUB`, or `UPSERT_MEMBER_PROFILE` that changes `githubLogin` | Tracked tickets that have the member as an assignee. The member can now be sent as a GitHub assignee, or must be sent under the new login. |
| P16 **Confirm** ([Status configuration](#status-configuration)) | The tickets held for that status |

These rows are due 10 s after the operation. A queued ticket whose values equal `base` costs one state read and no request.

The push worker takes due rows per token, one at a time:

1. Read the ticket state. Stop if the ticket isn't tracked, the repository isn't `TWO_WAY`, the repository is waiting for a mode-switch answer, or nothing differs from `base` (see [Three-way merge](#three-way-merge)).
2. `GET` the GitHub issue with its ETag. On `304` the remote equals what we last saw. On `200`, apply the skip rule of [Applying a GitHub issue](#applying-a-github-issue); unless it says skip, run the merge procedure for this GitHub issue first. It may apply remote changes or raise a conflict. Then read the ticket state again and recompute what differs.
3. Create missing labels, then send one `PATCH` with the fields where local differs from `base` and that are neither in conflict nor held.
4. Compare the response with what was sent. Labels or assignees that GitHub dropped (no push access, user not assignable) are recorded in the row as rejected; they aren't sent again until the local value changes or the user clicks **Retry**. The ticket shows "GitHub didn't accept: assignee @bob".
5. Treat the response as a remote read of the fields the `PATCH` did **not** send. GitHub returns the whole GitHub issue, and someone may have changed another field between step 2 and the `PATCH`. Run the three-way merge on those fields only, against the ticket state read again, and dispatch its result as in the merge procedure (`SET_CONFLICT`, then `APPLY_REMOTE` with `remoteUpdatedAt` set to the response's `updated_at` and the pushed fields repeating their current `base`).
6. Dispatch `MARK_PUSHED` with `base` holding the pushed fields only, as GitHub returned them. Its `remoteUpdatedAt` is the response's `updated_at` when step 5 left nothing unmerged: the merge found nothing, or its operations applied with every guard holding. Otherwise it repeats the ticket's current `github.remoteUpdatedAt`, so the next inbound run sees the GitHub issue as newer and merges it again.

```text
MARK_PUSHED {
  at
  remoteUpdatedAt                  # advances github.remoteUpdatedAt; never moves it back
  base?: SyncBasePatch             # { title?, bodyHash?, labels?, assignees?, state? }: every SyncBase field optional;
                                   # only the fields present are written to github.base
  comment?: { id, github: { commentId, url, authorLogin, syncedBodyHash } }   # links a pushed comment; then base is absent
}
```

A field the `PATCH` sent overwrites what GitHub had. GitHub offers no conditional write, so an edit made on GitHub to that same field between step 2 and the `PATCH` is lost; the window is one request long. For labels and assignees the `PATCH` replaces the whole set, with the same window.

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
| Agent that may post to GitHub ([Agents and GitHub](#agents-and-github)) | The token of the human it acts for; body ends with "*Posted by Claude Code for Alice*" (agent label and member name). If that human has no connection, the rows below apply. | As for that human |
| Agent that may not | Not posted | Local only |
| Member without a connection, repository connection is `APP_INSTALLATION` | Posted as the app, first line "**Alice Smith** wrote:" | Same token |
| Member without a connection, other cases | Not posted. The comment shows "Only in ticket-landia · Connect GitHub to post it". After the author connects, their unposted comments from the last 7 days are offered for posting. | Local only |

Rules:

- Comment operations queue one row per comment, due 2 s later; edits within 10 s coalesce. A ticket's pending publish goes first.
- The body sent is the **decorated body**, built in this order: the attribution line "**Alice Smith** wrote:" when the app posts for a member; the reply quote; `render(body)`; the agent attribution line; the marker.
- Every pushed comment ends with the marker `<!-- ticket-landia:comment=<workspaceId>/<commentId> -->`.
- **Posting once.** Before the `POST`, the worker records the attempt time on the comment's queue row. When a row already has an attempt time (the last try failed, timed out or was cut by a crash), the worker first lists the GitHub issue's comments with `GET …/issues/{n}/comments?since=<attempt time − 1 min>` and looks for this comment's marker. Found: it adopts that comment with `MARK_PUSHED` and sends no `POST`. Not found: it records a new attempt time and posts. Inbound sync adopts by marker too ([Comments inbound](#comments-inbound)), so whichever sees the comment first links it.
- `MARK_PUSHED {comment: {id, github: {commentId, url, authorLogin, syncedBodyHash}}}` records the link. `syncedBodyHash` is the SHA-256 of the decorated body as sent, marker included, with line endings normalized to `\n`. It is the hash inbound sync computes for the same comment, and `parseComment()` removes the decorations when a remote edit comes back.
- Replies post as top-level comments starting with "> Replying to @bob: <first line>".
- Comments that existed before a ticket was published are not posted (P17).
- A comment on a locked GitHub issue fails with "The GitHub issue is locked on GitHub".
- Reactions don't sync.

### Body rendering

Descriptions and comments are Markdown on both sides. `render()` turns local Markdown into what GitHub gets; `parse()` turns it back. Parts that only make sense in ticket-landia are wrapped so a round trip restores them exactly:

```text
<!-- ticket-landia:file=k3JxQ9… -->[design.png](https://tl.acme.dev/file/k3JxQ9…)<!-- /ticket-landia -->
```

- Attachment images and links, and member and agent mentions, are wrapped. GitHub keeps HTML comments in the body source. A mention's wrapper (`ticket-landia:md`) holds the mention's own Markdown. An attachment's wrapper (`ticket-landia:file`) holds only an opaque id. The visible stand-in is:
  - for an attachment, a link named after the file (see below);
  - for a member mention, `@githubLogin` when the member has a linked GitHub login, so GitHub notifies them; otherwise the display name without `@`;
  - for an agent mention, the agent's label without `@`.
- **An attachment ref never goes to GitHub.** `attachment://v1:<sha256>` holds the file's hash, and the hash is a capability: anyone who learns it can put it in a document of their own and read the bytes through that document ([14](14-security.md)). `render()` therefore writes an opaque id in both the wrapper and the stand-in:
  1. For each attachment image or link in the body, github-sync looks up, or creates, a row in its private `attachment_links` table: a random 128-bit id, the workspace, the ticket, the attachment ref and the Markdown fragment it replaces.
  2. The wrapper holds that id and nothing else.
  3. The stand-in is a link to `<TICKET_LANDIA_CONNECT_URL>/file/<opaque id>`, named after the file. That Connect route ([12 §6](12-design-system.md#6-route-map)) asks the owner which ticket the id belongs to (`GET files/<opaque id>` in [Routes and mutations](#routes-and-mutations), with the reader's token) and opens that ticket, where a signed-in reader sees the file. The id alone serves no bytes, and no route answers it without a token. A Switchboard without `TICKET_LANDIA_CONNECT_URL`, which is every desktop, writes the file name and "(attachment in ticket-landia)" in place of the link, so the link form arrives with the hosted shape in M8.
  4. `parse()` puts the row's Markdown fragment back in place of the wrapper. An id the table doesn't know keeps the visible stand-in as plain text.

  `attachment_links` can't be rebuilt from documents, so it belongs in the Switchboard database backup ([03](03-domain-model.md#switchboard-private-tables)). The same rule and table serve comment bodies.
- The [three-way merge](#three-way-merge) compares this rewritten text, through `bodyHash` below, not the stored Markdown. [Notifications](11-notifications-and-dashboards.md#mentions) points here for the mention rule.
- If someone edits the stand-in on GitHub, `parse()` keeps the edited text and drops the wrapper.
- Ticket refs (`TL-42`) are plain text. `#123` and `@login` from GitHub stay as written.
- Image URLs on GitHub stay remote URLs. Images in private repositories need a GitHub session to load.
- **`SyncBase.bodyHash`** is the SHA-256 of the description's **hash form**, a text that depends on neither a member's GitHub login nor the Switchboard's URL:
  1. Start from the local Markdown. For a remote body, that is `parse(body)`.
  2. Replace each member mention with `@<handle>` (`MemberProfile.handle`), each agent mention with the agent's label, and each attachment image or link with its file name.
  3. Normalize line endings to `\n`.

  Both sides of a comparison use the hash form: `bodyHash(description)` for the local value and `bodyHash(parse(remote body))` for the remote one. A member who links or changes a GitHub account changes no hash, so no description counts as edited and nothing is pushed for it; the visible `@login` on GitHub is refreshed by the next real push of that description. The UI computes the same hash to show "Changes not on GitHub yet".

### Loop prevention

1. The processor skips ticket operations signed by the bot. `APPLY_REMOTE`, `MARK_PUSHED`, `SET_CONFLICT`, `REPOINT_GITHUB_ISSUE`, the inbound comment operations (`IMPORT_REMOTE_COMMENT`, `APPLY_REMOTE_COMMENT_EDIT`, `APPLY_REMOTE_COMMENT_DELETE`) and imports never enqueue a push.
2. Pushes are computed from state against `base`, not replayed from operations. After an inbound change, `base` equals the new local value, so there is nothing to send.
3. Inbound skips a GitHub issue whose `updated_at` is older than what the ticket has accounted for, and one with an equal `updated_at` whose values equal `base` ([Applying a GitHub issue](#applying-a-github-issue)). The echo of a push is the second case: `MARK_PUSHED` sets `remoteUpdatedAt` from the `PATCH` response and `base` to the values sent. An equal `updated_at` with different values is another person's edit, and it is merged.
4. Comments are matched by `commentId`, by marker, and by `syncedBodyHash`.
5. Values GitHub silently dropped are not re-sent until they change locally.

### Publishing native tickets

A native ticket becomes a GitHub issue by request. It never happens implicitly for existing tickets.

- **Publish to GitHub** in the ticket menu or the GitHub property dispatches `REQUEST_PUBLISH {repositoryId, at}`. The repository defaults to the project's default repository; any `TWO_WAY` repository of the project can be chosen.
- **`publishNewTickets`**: the new-ticket dialog's "Publish to `owner/repo`" toggle (05) is on by default, and the creating client dispatches `REQUEST_PUBLISH` right after `INIT_TICKET`. The MCP server does the same for tickets created by an agent that may post to GitHub, unless the call says `publish: false`. For an agent that may not, the default resolves to `false` and the result says `published: false` with the reason ([Agents and GitHub](#agents-and-github)).

The publish worker:

1. Waits until the ticket has had no edits for 30 s, at most 2 min after the request. A ticket that has been quiet for 30 s when the request arrives publishes at once.
2. Creates missing labels.
3. If an earlier attempt started and didn't finish, lists GitHub issues of the repository updated since that attempt and looks for this ticket's marker; if found, adopts that GitHub issue and skips to step 6.
4. Records the attempt, then `POST /repos/{o}/{r}/issues` with `title`, `render(description)` plus `<!-- ticket-landia:ticket=<workspaceId>/<ticketId> -->`, `labels` and `assignees` (mapped logins, at most 10).
5. If the ticket's status is in a closed category, `PATCH` the state and reason.
6. Dispatches `LINK_GITHUB_ISSUE` (bot, keep `LOCAL`) with the GitHub issue's snapshot and `base` set to the values sent. This clears the publish request.

The marker is only written at creation; later pushes don't add it. Publishing fails with a ticket error when the repository is not `TWO_WAY`, issues are disabled (`410`), or the token can't create issues. The ticket shows "Publishing to acme/api…" while waiting and **Retry** or **Cancel** (`CANCEL_PUBLISH`) after a failure.

### Linking an existing GitHub issue

**Link GitHub issue** on a native ticket (members) runs in three steps:

1. A picker lists the GitHub issues of the project's repositories that no ticket tracks (`GET …/github/issues?projectId&query`). Picking one reads its snapshot with `GET …/github/issue?repositoryId&number`, and the dialog asks **Which title and description to keep?**: GitHub's (default) or this ticket's.
2. On confirm the client calls `POST …/github/issue/prepare {repositoryId, number}`. The route reads the GitHub issue again, so the link starts from a fresh snapshot. As the bot, it creates the project labels the GitHub issue carries and the project lacks (`CREATE_LABEL`, with GitHub's color): a member may link a GitHub issue, but only admins and the bot may create labels. It answers with every `LINK_GITHUB_ISSUE` field except `keep`, `revisionId` and `at`, with labels and assignees already mapped to `labelIds` and `Assignee`s and the state mapped to a `statusId`.
3. The client dispatches `LINK_GITHUB_ISSUE`:

```text
LINK_GITHUB_ISSUE {
  repositoryId, githubRepoId, owner, name, number, nodeId, url
  state, stateReason, author, remoteUpdatedAt
  base: SyncBase                         # GitHub's values at the read
  keep: LOCAL | REMOTE
  remote: { title, description, labelIds, assignees, statusId }   # description is parse(body)
  revisionId?, at
}
```

With `REMOTE` the reducer replaces title, description, labels, assignees and status. With `LOCAL` it keeps them and the push queue sends them. Labels and assignees are merged as sets either way. When `REMOTE` changes the description, `revisionId` is required and becomes `descriptionRevisionId`; the dispatcher makes it (the client here, github-sync for its own `LINK_GITHUB_ISSUE`). A ticket that already has a tracked link refuses it with `AlreadyLinked`; github-sync changes where an existing link points with `REPOINT_GITHUB_ISSUE` ([Missing GitHub issues](#missing-deleted-and-transferred-github-issues)).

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

**Set merge:** result = (B ∪ added in L ∪ added in R) − removed in L − removed in R. Apply the result locally if it differs from L, push it if it differs from R. Local assignees without a GitHub login and labels GitHub rejected are left out of the merge.

**Assignee cap.** A ticket holds at most 10 assignees, counting the local ones without a GitHub login. When the merged result would exceed that, the merge drops remote-only entries, which are logins that came from GitHub and that the ticket doesn't have yet, last in GitHub's order first, until 10 remain. It never drops a local assignee. The capped set is what `base.assignees` records and what the next push sends, so the dropped logins are removed on GitHub. The reducer applies the same cap to `APPLY_REMOTE` and doesn't throw `AssigneeLimit` for the bot ([Applying a GitHub issue](#applying-a-github-issue)).

In `IMPORT` mode the merge runs the same way, but nothing is pushed, and a title or description changed on both sides takes GitHub's value instead of raising a conflict.

### Conflicts

- github-sync dispatches `SET_CONFLICT`. Conflicting fields are neither applied nor pushed; other fields keep syncing.

  ```text
  SET_CONFLICT {
    fields: ["title" | "description"]       # the fields in conflict after this operation
    remote: {
      title?                                # GitHub's title, when title is in fields
      description?                          # parse(remote body): local Markdown, ready to show and to keep
      bodyHash?                             # bodyHash of that description, the value base takes on resolve
    }
    detectedAt
  }
  ```

  The reducer stores `remote` in `conflict.remote` (`JSONText`). It holds the parsed description, not GitHub's raw body, so the banner and **Keep GitHub's** need no second parse and no wrapper ever reaches the editor. `SET_CONFLICT` leaves `remoteUpdatedAt` alone; the conflict it records is what accounts for the remote value.
- If GitHub changes a conflicted field again, `SET_CONFLICT` replaces the remote values. A merge that finds the same remote values again dispatches nothing.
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

05 keeps status changes from touching GitHub: the UI and MCP refuse a category change across the closed line while GitHub-linked tickets use the status, and `DELETE_STATUS` reassigns within the same category, so the automation job's `SET_STATUS` never crosses the line. A category change made offline can still slip past that check. github-sync then pushes no state for the tickets in that status and sets a project sync error, "Status X changed category while N GitHub tickets used it", with **Confirm** (push the close or reopen for all of them) and **Revert** (move the status back to its previous category); until one is chosen those tickets show "Not synced: status category changed" (P16). github-sync keeps the hold in its binding table with the status id, its previous category and the ticket ids, and the status route lists it. **Confirm** (admins) calls `POST …/github/projects/<projectId>/status-holds/<statusId>/confirm`, which clears the hold and queues a push for each held ticket. **Revert** is the admin's own `UPDATE_STATUS {id, category}` with the previous category from the status route; github-sync clears the hold when it sees the category back on its old side of the line. When a status is deleted, `intakeStatusId`, `agentStartedStatusId`, `prOpenedStatusId` and `prMergedStatusId` that point at it become `reassignTo`. Changing a `CANCELED` status's `closeReason` doesn't change closed GitHub issues.

### Stop and resume tracking

- **Stop tracking** (members, from the ticket menu) asks "acme/api#12 stays on GitHub. This ticket stops syncing and won't be imported again." and dispatches `STOP_TRACKING {reason: USER}`. The `github` block stays with `tracking: STOPPED` as a reference. Pending pushes are dropped.
- **Resume tracking** is offered for the reasons `USER` and `REPOSITORY_REMOVED` when a repository with the link's `githubRepoId` is bound to the ticket's project in a sync mode other than `OFF`. The match is on `githubRepoId`, because the binding's `Repository.id` may have changed since the ticket stopped ([Binding](#binding)). The client dispatches `RESUME_TRACKING {repositoryId, at}` with that binding's id. The reducer sets `github.repositoryId` to it, sets `tracking: TRACKED` and clears `stoppedReason`; a ticket that isn't stopped fails with `NotStopped`. github-sync then reads the GitHub issue and runs the merge procedure against the stored `base`; fields changed on both sides become a conflict.
- 05 forbids moving a tracked ticket to another project and deleting any ticket with a `github` block.

### Activity entries

| Operation | Entry |
|---|---|
| `LINK_GITHUB_ISSUE` | "Alice linked acme/api#12"; for imports "Imported from acme/api#12 (opened by @octocat)"; after publishing "Published as acme/api#57" |
| `REQUEST_PUBLISH` | "Alice asked to publish to acme/api" |
| `MARK_PUSHED` | Not shown; the local edit it confirms already has an entry |
| `IMPORT_REMOTE_COMMENT` | The comment itself, as for `ADD_COMMENT` ([tickets](05-tickets.md#activity-timeline)): the row (`import_remote_comment`, family `COMMENT`) carries the comment's id and excerpt and names no GitHub user; the comment shows its author's login. |
| `APPLY_REMOTE` | "GitHub: title and labels changed". The entry lists the fields that changed and names no GitHub user. |
| `SET_CONFLICT` / `RESOLVE_CONFLICT` | "Conflict with GitHub on title" / "Alice kept GitHub's title" |
| `STOP_TRACKING` / `RESUME_TRACKING` | "Alice stopped tracking acme/api#12", "Deleted on GitHub", "Transferred to acme/web#40" / "Alice resumed tracking" |
| `REPOINT_GITHUB_ISSUE` | "Now tracks acme/web#40" when the GitHub issue moved; not shown when only the owner or name changed |

The GitHub issues list says that a GitHub issue changed, not who changed it, and github-sync makes no extra request (the GitHub issue events API) to find out. Comments are different: every comment carries its author's login, and an imported comment shows that author ([Comments inbound](#comments-inbound)).

## Pull requests

### Polling

Step 3 of each run lists the repository's pull requests ([One run](#one-run)). The list has no `since` parameter and is read newest first, so a PR can't be applied as its page arrives: a crash halfway would leave the newest PRs applied and older ones unread. One **pass** therefore collects first and applies after.

The cursor table holds the PR watermark `PW` per repository, an `updated_at`. At binding it is the bind time minus 14 days, so the first pass reads the PRs updated in the last 14 days.

1. **Start.** Request page 1. A `304` ends the pass: nothing changed. Otherwise remember `passStart`, the `updated_at` of the first PR on the page.
2. **Collect.** Walk the pages in order. Keep every PR whose `updated_at` is at or after `PW`, in a pass buffer in the cursor table, keyed by PR number so a PR read twice is kept once. Stop at the first PR older than `PW`, or at the last page.
3. **Budget.** A tick reads at most 5 pages. A pass that needs more keeps its buffer and continues on the next tick. It resumes at the last page it read, not the one after, because PRs updated in between moved to the front and pulled the ones behind them forward. When that page holds no PR already in the buffer, it steps back one more page and checks again. A continuing tick first requests page 1 again and keeps its ETag as the baseline for step 4.
4. **Check for movement.** A tick that read more than one page ends with a conditional request for page 1, against the ETag page 1 had when the tick began. `304` means no PR changed while the tick read, so none slipped between two pages. `200` means one did: the tick's pages are read again on the next tick. The buffer is kept.
5. **Apply.** When the walk has reached `PW`, apply the buffered PRs oldest first: parse each for [references](#references), then add, update or remove links ([Links and snapshots](#links-and-snapshots)). Every one of those operations is safe to repeat.
6. **Advance.** After the last PR is applied, set `PW` to `passStart` and clear the buffer. A crash before this step leaves `PW` where it was, and the next pass collects and applies the same PRs again, which changes nothing.

A PR updated while a pass runs has an `updated_at` after `passStart`, so the next pass collects it. On hosted Switchboards `pull_request` webhooks trigger the same pass. The repository's default branch comes from `GET /repos/{o}/{r}` at binding and once a day after.

### References

A PR references a ticket through its head branch or through words in its title and body. Keys match any project in the workspace, ignoring case. Keys of unknown projects or numbers are ignored.

| Source | Pattern | Kind |
|---|---|---|
| Branch name (`head.ref`) | `(?<=^\|/)([A-Za-z][A-Za-z0-9]*-\d+)(?=$\|[-_/])`, for example `alice/tl-42-fix-login` | Closing |
| Closing words | close, closes, closed, closing, fix, fixes, fixed, fixing, resolve, resolves, resolved, resolving, complete, completes, completed, completing, implement, implements, implemented, implementing | Closing |
| Non-closing words | ref, refs, references, part of, related to, relates to, contributes to, toward, towards | Non-closing |
| Skip words | skip, ignore | Removes the automation link and suppresses automation for that ticket and PR ([Automation](#automation)) |
| GitHub issue refs | Closing word + `#123` or `owner/repo#123` that resolves to a tracked ticket | Closing |

Word matching follows It's a Plan: `(?<=^|[^A-Za-z0-9])(<words>)\s*:?\s+(<KEY-n list>)(?![A-Za-z0-9-])`, case-insensitive, longest words first, lists such as `TL-1, TL-2 and TL-3`. A key that appears with no magic word and not in the branch is not linked.

For `Fixes #123` on a tracked GitHub issue, GitHub itself closes the GitHub issue when the PR merges into the default branch, and inbound sync then moves the ticket. The PR link and the PR-opened move come from ticket-landia.

### Links and snapshots

- Each reference creates `ADD_LINK {id, kind: PULL_REQUEST, key: "github.com/acme/api#30", url, title, state, source: AUTOMATION, closing}` on the ticket, signed by the bot.
- Snapshot state is `draft`, `open`, `merged` (`merged_at` set) or `closed`. Changes go through `UPDATE_LINK_SNAPSHOT {id, title?, state?, closing?, mergedIntoDefaultBranch?}`. A `merged` snapshot never changes back.
- **`closing` is stored on the link** (`Link.closing`, [03](03-domain-model.md#ticket-ticket-landiaticket)). It says whether the PR closes the ticket, and the merge rule reads it from state.
  - Whoever adds the link sets it. The UI and `tl_ticket_link` send `closing: true`: a person or an agent who links a PR to a ticket means that the PR does the ticket's work. github-sync sends the result of its parse: true for a branch match or a closing word, false for a non-closing word.
  - github-sync corrects it after each parse of the PR. On a link it added, `closing` follows the latest parse. On a link someone else added, it raises `closing` to true when the parse finds a closing reference and never lowers it for a non-closing word. A skip word sets it to false on any link.
  - A PR link with no `closing` value counts as non-closing.
- **Who updates a PR snapshot.** github-sync is authoritative whenever it can read the PR's repository, whoever added the link. Otherwise nobody updates it: the link keeps the snapshot it was added with, and automation doesn't fire for it. Nobody but github-sync rewrites a PR snapshot.
- **Linked PRs in repositories no project binds** aren't covered by step 3, so step 4 of the run reads them one by one, every 5 minutes per workspace. The same step reads a link that a person or an agent added to a PR of a bound repository while it has no snapshot yet, because step 3 only sees PRs updated since its watermark:
  1. Take the `PULL_REQUEST` links of the workspace's tickets whose repository no project binds and whose snapshot isn't `merged`, and the links of bound repositories with no snapshot state. A `closed` PR leaves the list 30 days after its last change.
  2. For each repository, pick a connection: one through which the workspace binds another repository of the same host and owner. With none, github-sync isn't authoritative for that repository and sends no request. A connection that answers `404` or `403` for a repository isn't tried for it again for 24 hours.
  3. Read each PR with `GET /repos/{o}/{r}/pulls/{n}` and its stored ETag, least recently checked first, at most 100 per run. A `304` costs nothing.
  4. The reads count against the background budget of [Rate limits](#rate-limits-and-backoff): they stop when the token's remaining requests drop below the threshold and resume after the reset.
  5. A changed state or title is written with `UPDATE_LINK_SNAPSHOT`; with `merged`, `mergedIntoDefaultBranch` compares the PR's base with `base.repo.default_branch` from the same response.
- A reference that disappears from the PR text removes an automation link it created, unless the branch still references the ticket. A link the user removed leaves a tombstone, and automation never adds it again.
- Branch-only links without a PR are not created by polling (Later).

### Automation

github-sync discovers pull requests, adds links and updates snapshots; it doesn't move tickets. The automation processor does ([architecture](02-architecture.md#side-effects)). It reacts to every `ADD_LINK` and `UPDATE_LINK_SNAPSHOT` on a `PULL_REQUEST` link, whoever wrote it: github-sync's polling and webhooks, or a person or an agent adding the link. A new link counts as a change to its first state.

| Snapshot change | Condition | Effect |
|---|---|---|
| To `open` (PR opened, reopened or ready for review) | The link's `closing` is true, `prOpenedStatusId` set | Move the ticket to `prOpenedStatusId` |
| To `merged` | The link's `closing` is true, the PR merged into the repository's default branch, no **other** `PULL_REQUEST` link of the ticket with `closing: true` is `open` or `draft`, `prMergedStatusId` set | Move the ticket to `prMergedStatusId` |
| To `closed` or `draft`, a title change, or a change of `closing` | — | No move of its own; it may release a waiting merge (below) |

A null target turns that move off. New projects start with In Review and Done ([03](03-domain-model.md#project-ticket-landiaproject)).

`closing` is read from the link in ticket state ([Links and snapshots](#links-and-snapshots)), so the rule doesn't depend on which operation touched the link last. Which branch a merge went into isn't in state: the `UPDATE_LINK_SNAPSHOT` that sets `merged` carries `mergedIntoDefaultBranch` in its input, and automation records it in its fired-events table. It comes from the snapshot's writer: github-sync compares the PR's base with the repository's default branch. `ADD_LINK` has no such field, so github-sync adds a link to a PR that is already merged with `ADD_LINK` followed by an `UPDATE_LINK_SNAPSHOT {state: merged, mergedIntoDefaultBranch}`, and automation evaluates the merge on the second.

**The fired-events table** is automation's own ([03](03-domain-model.md#switchboard-private-tables)). It has one row per ticket, PR key and event, with a state:

| Event | State | Meaning |
|---|---|---|
| `opened` | `fired` | The PR-opened move was evaluated for this pair. It doesn't run again. |
| `merged` | `fired` | The merge move was evaluated with every condition met. It doesn't run again. |
| `merged` | `waiting` | The PR merged into the default branch with `closing: true`, but another closing PR of the ticket was still `open` or `draft`. |
| `suppressed` | — | A skip word named this ticket in this PR. No event fires for the pair. |

**The merge rule, step by step.** When a `PULL_REQUEST` link of a ticket changes to `merged`:

1. Stop if the pair has a `suppressed` row, a `merged` row in state `fired`, or `closing` isn't true, or `mergedIntoDefaultBranch` isn't true.
2. Read the ticket's other `PULL_REQUEST` links with `closing: true`. If one is `open` or `draft`, write the `merged` row as `waiting` and stop.
3. Otherwise write the row as `fired` and move the ticket, subject to the rules below.

**Re-evaluation.** A waiting merge is checked again whenever a sibling stops blocking it. When a `PULL_REQUEST` link of a ticket changes to `closed` or `merged`, is removed, or has its `closing` set to false, automation reads the ticket's `waiting` rows and runs steps 2 and 3 for each. So when the last open closing PR of a ticket is closed without merging, the ticket moves for the PR that merged earlier.

**Skip words.** When github-sync's parse finds a skip word naming a ticket:

1. It calls `suppressPr(ticketId, key)`, a function the automation module exports, which writes the `suppressed` row. github-sync never writes automation's tables itself ([02](02-architecture.md#read-path)).
2. If github-sync added the ticket's link to that PR, it dispatches `REMOVE_LINK`. A link someone else added stays, and github-sync sets its `closing` to false.
3. Automation fires nothing for a suppressed pair, whoever writes the snapshot, and a suppressed link doesn't block a sibling's merge, because its `closing` is false or the link is gone.
4. The row stays when the skip word is later removed from the PR. It is deleted only when a member links the PR to the ticket by hand: automation deletes it when it sees an `ADD_LINK` with source `USER` for that key.

Rules:

- **Forward only.** Category rank is `BACKLOG` < `UNSTARTED` < `STARTED` < `COMPLETED`; within a category a later place in the project's status list is forward. `CANCELED` tickets are never moved.
- **Each event fires once** per ticket, PR and event, recorded in the fired-events table. A member who moves the ticket back keeps it there.
- Moves are `SET_STATUS` signed by the bot with `reason: PR_OPENED` or `PR_MERGED`, followed by `enqueuePush`; a merge move on a tracked ticket closes its GitHub issue if GitHub hasn't already. A merge move that an agent's `ADD_LINK` set off holds the state instead ([Agents and GitHub](#agents-and-github), D29).
- A missing target status falls back to its category's default.

**Stacked PRs:** a PR merged into another PR's branch moves nothing. A merge into the default branch moves the ticket only when no other closing PR linked to it is still open or draft, so in a stack the last merge into the default branch moves it. A PR linked with a non-closing word ("Refs TL-7") never blocks a merge move.

## Routes and mutations

Connect reaches GitHub features in three ways: operations it dispatches itself, the three mutations of the index subgraph, and the HTTP routes below. The routes are registered with `module.http` by the github-sync processor factory's outer function, once per process and not once per drive ([02](02-architecture.md#processor-instances)), and run only on the Switchboard that owns the workspace; Connect sends them to the owner ([18](18-index-api.md#endpoint-routing)), and a replica serves none of them.

**One auth mode.** Every route uses `auth: "renown"`, the mode of [14 §2](14-security.md#route-authentication): the Switchboard verifies the Renown bearer token and the handler reads the caller from `ctx.user`. A request without a valid token gets `401`. The routes also check the `Origin` header ([14 §2](14-security.md#2-network-exposure)).

**Workspace and role.** A route takes `workspaceId` as a query parameter (`GET`) or a body field (`POST`), unless its path names a project, a repository or a ticket, from which it resolves the workspace. It then checks the caller's role in that workspace's rosters. A caller who can't read the workspace, project or ticket gets `404`; one who can read it and lacks the role gets `403`. Errors are JSON `{code, message}` with the codes of [18](18-index-api.md#errors), and a rate-limited call answers `429` with `retryAfter`.

**Tokens travel only in a route body, and only inward.** No route and no mutation returns a token, and no GraphQL argument carries one ([14 §6](14-security.md#6-secrets)).

Paths are relative to `/api/ticket-landia/github`. "Member" means member or above; guests reach only the routes whose role is "Anyone who can read the ticket".

| Method and path, or field | Role | Does | Result | From |
|---|---|---|---|---|
| `POST device/start` | Member | Starts a device flow and cancels the caller's earlier attempt | `{attemptId, userCode, verificationUri, expiresAt, interval}` | M3 |
| `GET device/<attemptId>` | The member who started it | Reports the attempt; on success stores the token and makes a grant | `{status: pending \| denied \| expired \| done, grantId?, accountLogin?}` | M3 |
| `POST tokens` | Member | Body `{host, token}`. Checks the pasted token with `GET /user` and a repository read, stores it, makes a grant | `{grantId, accountLogin}` | M3 |
| `GET local-accounts` | Member, on a desktop only | `gh` account discovery (`gh auth status`) and the allowlisted environment tokens that are set | `[{source: "gh-cli" \| "env", host, login?, name?}]` | M3 |
| `GET secrets` | Member | The caller's own stored secrets on this Switchboard | `[{secretId, host, kind, accountLogin, workspaces}]` | M3 |
| `POST grants` | Member; admin for an installation | Body `{source}`: a `gh-cli` account, an `env` name, one of the caller's `secretId`s, or an `installationId`. Makes a grant for something the Switchboard already holds | `{grantId, accountLogin}` | M3; installations M8 |
| `addGitHubConnection`, `removeGitHubConnection`, `setMemberGitHub` (mutations) | See [Authentication](#authentication) | Dispatch `ADD_GITHUB_CONNECTION`, `REMOVE_GITHUB_CONNECTION`, `SET_MEMBER_GITHUB` as the bot | [18](18-index-api.md#administrative-mutations) | M3 |
| `GET app/installations` | Admin, hosted only | The installations of the team's app. GitHub's installation object has no repository count, so each installation costs one `GET /installation/repositories?per_page=1`; `repositoryCount` is `null` when that call fails | `[{installationId, accountLogin, repositoryCount}]` | M8 |
| `GET connections/<connectionId>/installations` | The connection's owner, or an admin | The installations an `APP_USER` token reaches. `refresh=true` (**Check again**) skips the 60 s cache | `[{installationId, accountLogin}]`, and the install link when empty | M3 |
| `GET connections/<connectionId>/repositories` | Admin | The repository picker: `installationId?`, `query?`, `cursor?` | `{repositories: [{githubRepoId, owner, name, private, githubIssuesEnabled, boundToProject?}], nextCursor}` | M3 |
| `GET connections/<connectionId>/repositories/<githubRepoId>/preview?projectId` | Admin | The binding preview: label mapping, open-issue count, tickets that can resume tracking | `{labels: {matching, toCreate, missing: [{name, color}]}, openGitHubIssues, resumable}`; **Create all now** creates `missing` | M3 |
| `POST repositories/<repositoryId>/resume-tracking` | Admin | **Resume tracking N tickets** ([Binding](#binding)); github-sync dispatches `REPOINT_GITHUB_ISSUE` and `RESUME_TRACKING` as the bot | `{resumed}` | M3 |
| `POST repositories/<repositoryId>/sync` | Admin | **Sync now**: runs the repository's next run at once | `{queued: true}` | M3 |
| `GET repositories/<repositoryId>/differences` | Admin | The mode-switch count: tracked tickets with a synced field that differs from `base` | `{differing}` | M3 |
| `POST repositories/<repositoryId>/mode-switch` | Admin | Body `{keep: LOCAL \| REMOTE}`. Records the answer; the client then dispatches `UPDATE_REPOSITORY` | `{recorded: true}` | M3 |
| `POST projects/<projectId>/status-holds/<statusId>/confirm` | Admin | P16 **Confirm**: clears the hold and queues a push for each held ticket | `{queued}` | M3 |
| P16 **Revert** | Admin | No route: the admin's own `UPDATE_STATUS {id, category}`, with the previous category from the status route | — | M3 |
| `GET status?workspaceId` | Member | Live sync status: per repository the last and next run, the pause reason, import progress, webhook health, the open mode-switch question and the status holds; per connection Connected, Reconnect needed or Rate limited; and whether Sign in with GitHub is offered | `{repositories: [...], connections: [{id, state, pausedUntil}], deviceFlow}` | M3 |
| `GET tickets/<ticketId>` | Anyone who can read the ticket | A ticket's push state: queued, sending, error, rejected values, held fields, unposted comments | `{push, comments, publish}` | M3 |
| `POST tickets/<ticketId>/refresh` | Member | Ticket **Refresh**: reads the GitHub issue and its comments now, which also finds deleted comments | `{queued: true}` | M3 |
| `POST tickets/<ticketId>/retry` | Member | **Retry** and **Send to GitHub**: body `{commentId?}`. Clears the error, the rejected values and the agent holds of the ticket, or of one comment, and queues it | `{queued: true}` | M3 |
| `GET tickets/<ticketId>/timeline` | Anyone who can read the ticket | The GitHub tab: the GitHub issue's timeline and milestone, read through the repository connection, cached 60 s | `{events, milestone}` | M3 |
| `GET files/<opaque id>` | Anyone who can read the ticket | Resolves an attachment stand-in's id ([Body rendering](#body-rendering)); `404` for an unknown id or a ticket the caller can't read | `{workspaceSlug, ticketKey, ticketId, attachmentId}` | M3 (the Connect route that opens it, M8) |
| `GET issues?projectId&query` | Member | The picker of **Link GitHub issue**: GitHub issues of the project's repositories that no ticket tracks | `[{repositoryId, number, title, state}]` | M3 |
| `GET issue?repositoryId&number` | Member | One GitHub issue's snapshot for the keep-which dialog | `{title, description, labels, assignees, state}` | M3 |
| `POST issue/prepare` | Member | Body `{repositoryId, number}`. Reads the GitHub issue again, maps labels and assignees, and creates missing project labels as the bot | Every `LINK_GITHUB_ISSUE` field except `keep`, `revisionId` and `at` | M3 |
| `GET webhooks?workspaceId`, `POST webhooks/rotate` | Admin, hosted only | The app endpoint's URL and each hand-made repository endpoint; rotate takes `{key}` | `[{key, url, lastDeliveryAt}]` | M8 |

The mutations, `resume-tracking` (admin) and `issue/prepare` (member) make the bot write a document, and each checks the role first. A member may link a GitHub issue, but only admins and the bot may create labels, so `issue/prepare` is where the labels a GitHub issue carries are mapped to project labels and the missing ones created (`CREATE_LABEL`, bot). Every other write a user makes here is an operation the user's own client signs: `LINK_GITHUB_ISSUE`, `REQUEST_PUBLISH`, `CANCEL_PUBLISH`, `RESOLVE_CONFLICT`, `STOP_TRACKING`, `RESUME_TRACKING`, and the repository operations of [Binding](#binding).

The file, ticket, project and repository routes, and `github/issue`, `issue/prepare` and `status`, answer 404 for a restricted project the caller can't read, or leave it out of a list ([04](04-identity-and-access.md#project-restriction)).

Webhook deliveries don't come through these routes. They arrive at `/webhooks/<token>` and are verified by their signature ([Webhooks](#webhooks)).

## UI

Layouts and tokens are in [12](12-design-system.md); this section lists behavior.

### Settings → GitHub (workspace)

- **Connections**: account login and avatar, kind, owner, state (Connected · Reconnect needed · Rate limited until 14:05), Disconnect. Members see and manage their own; admins see all.
- **Connect GitHub**: the device-flow dialog (code, Copy and open, countdown, "Waiting for GitHub…"), then the installation step. **Use a token instead** lists GitHub CLI accounts, an environment token, and Paste a token with the required permissions spelled out.
- **Hosted only** (M8): Add installation, and the app's one webhook payload URL with Copy and Rotate. Webhook health is per repository and shows on each repository row ("Last delivery 3 min ago").

### Project settings → Repositories

- Rows: `owner/name`, mode select, intake status, Default radio, "Publish new tickets" switch, connection, "Synced 40 s ago", open-issue count, error line. Row menu: **Sync now**, Change connection, Remove, and on a hosted Switchboard without its own app, **Webhook URL**.
- A repository whose connection was removed shows "Needs a connection" with **Choose connection**, which dispatches `UPDATE_REPOSITORY {id, connectionId}`.
- Add repository: connection picker, repository picker, mode, intake status, "Also import GitHub issues closed since" date, then the label preview ("8 labels match, 3 will be created") and Import.
- Errors use the messages in the [table below](#failure-modes-and-limits) and link to the fix (Reconnect, Install app, Choose connection).
- PR targets live in Project settings → Automation (12).

### Ticket detail

The GitHub line (12) shows the mark, `owner/repo#123` (opens the GitHub issue), the state pill ("Open", "Closed · completed", "Closed · not planned"), and the sync state:

| State | Text |
|---|---|
| In step | "Synced 2 min ago" |
| Local values differ from `base` | "Sending to GitHub…" |
| Push error | "Couldn't send to GitHub: *message*" with Retry |
| Conflict | Banner, see [Conflicts](#conflicts) |
| Stopped | "Not syncing · *reason*", with Resume when allowed |
| Repository `OFF` or `IMPORT` | "Sync off" / "Imported from GitHub · read-only title and description" |

The menu adds Refresh, Open on GitHub, Stop tracking, Resume tracking, and for native tickets Publish to GitHub and Link GitHub issue. A **GitHub** tab shows the GitHub issue's live timeline and milestone, read through the repository connection with a 60 s cache. Linked PRs appear in the links section with their state pill. Per-ticket push state comes from `GET /api/ticket-landia/github/tickets/:id`; conflicts and links come from the document.

### Elsewhere

- Cards and rows of GitHub tickets show the GitHub mark (12), a conflict dot when `has_conflict`, and linked PR state pills.
- Sidebar footer sync status (12) reads `project.syncStatus`: "GitHub sync failed in 2 repositories" links to the first failing project's Repositories page.
- Confirmations: closing or reopening GitHub issues (05, `confirmGitHubStateChange`), Stop tracking, Remove repository, switching a mode to `TWO_WAY`, and an import of more than 1,000 GitHub issues.
- Comments that didn't post show the reason inline with the fix.

## Failure modes and limits

| Situation | Detection | Behavior and message |
|---|---|---|
| Refresh token rejected or expired | `bad_refresh_token` | Every connection using that token "Reconnect needed"; their repositories pause |
| Authorization revoked on GitHub | `401` after a refresh | Same as above |
| Connection removed, or its owner left the workspace | `Repository.connectionId` names no connection of the workspace | "Needs a connection" on the repository; it pauses, pending pushes stay queued, tickets untouched, until an admin picks a connection |
| App not installed on the repository's owner | `404` or "not accessible by integration" | "Install ticket-landia on acme" with the install link; other connections can be chosen |
| Repository renamed or transferred | `301` / Repository webhook | `UPDATE_REPOSITORY` with the new owner and name; tickets get new URLs through `APPLY_REMOTE` |
| Repository deleted or access lost | `404` on the repository | Repository error, polling backs off to 30 min, tickets untouched |
| Repository archived | `403` on writes | "acme/api is archived on GitHub"; pushes stop, inbound continues |
| Issues disabled | `410` on GitHub issue requests | Repository error; publishing refused |
| Primary or secondary rate limit | Headers | Pause as in [Rate limits](#rate-limits-and-backoff); "Paused until 14:05" |
| Offline | Network errors | Backoff; the sidebar shows offline; nothing is lost because state is diffed against `base` |
| Switchboard off for days | Watermark age | Catches up from the watermark on start, 10 pages per step per tick |
| GitHub issue deleted / transferred / unreadable | See [Missing GitHub issues](#missing-deleted-and-transferred-github-issues) | Ticket stops tracking with the reason |
| Description longer than GitHub accepts | `422` | "GitHub rejected the description: too long"; title and other fields still push |
| Label creation forbidden | `403` | Label left out, message on the ticket |
| Assignee not assignable, or no push access | Response differs from request | "GitHub didn't accept: assignee @bob"; not re-sent until changed |
| Locked GitHub issue | `403` on comment | "The GitHub issue is locked on GitHub" |
| Same repository bound in two projects | github-sync binding table | Later binding gets "Already bound to project WEB" |
| Same repository in two workspaces | — | Allowed. Each workspace syncs on its own; each sees the other's comments as ordinary GitHub comments, because markers carry the workspace id. |
| Duplicate tracked tickets for one GitHub issue | Index | Newer one gets `STOP_TRACKING {reason: DUPLICATE_LINK}` |

Limits used above: 10 assignees per GitHub issue; labels 50 / 100 characters (05); 100 GitHub issues or comments and 50 PRs per page; 10 pages per step per run (5 for PRs); 50 vanished-issue reads per run; 100 reads of linked PRs in unbound repositories per run; 1,000 comments imported per GitHub issue; a warning above 1,000 open GitHub issues; 15 min device codes; 10 min grants.

## Acceptance criteria

Each criterion carries the milestone that delivers it ([README](README.md#build-order)). `[staging]` criteria run in the nightly suite against the sandbox organization ([16](16-testing-and-verification.md#ci-jobs)); the others run against the recorded GitHub double. No product path adds a second member before M8, so a criterion tagged earlier that names a second member, a non-admin or an unconnected member runs against rosters the seed generator filled and a second test identity ([16](16-testing-and-verification.md#shared-harnesses)).

1. [M3] Connect GitHub shows a device code; entering it on github.com within 15 min creates an `APP_USER` connection with the right login and sets the member's `githubLogin`. No token string appears in any document state, operation input, GraphQL request or GraphQL response of the workspace.
2. [M3] With the access token's expiry forced into the past, the next request refreshes without a client secret; ten concurrent requests cause exactly one refresh; the stored pair is the new one.
3. [M3] A refresh answered with `bad_refresh_token` marks the connection "Reconnect needed" and pauses its repositories; other repositories keep syncing.
4. [M3] Every route tagged M3 in [Routes and mutations](#routes-and-mutations) answers `401` without a valid Renown bearer token, `404` for a workspace the caller can't read and `403` for a caller below the role in the table. No route response contains a token, and `addGitHubConnection` with another member's `grantId`, or a spent one, returns `GRANT_NOT_FOUND`.
5. [M3] Removing a connection that a repository uses succeeds. The repository shows "Needs a connection", sends no request and keeps its pending pushes, and it syncs again after an admin picks another connection. A member who isn't an admin can't remove another member's connection.
6. [M3] Binding a repository with 30 open GitHub issues, 5 open PRs and 10 GitHub issues closed after `importClosedSince` creates 40 tickets and no ticket for a PR. Open ones land in the intake status, closed ones by the state mapping, and ticket numbers follow GitHub issue creation order.
7. [M3] Ten minutes of polling a quiet repository (the recorded GitHub double with the clock advanced, [16](16-testing-and-verification.md#shared-harnesses)) sends only conditional requests.
8. [M3][staging] In the nightly sandbox run, ten minutes of polling a quiet repository leave `x-ratelimit-used` unchanged.
9. [M3] A title edited on GitHub (recorded, clock advanced one poll interval) shows on the ticket after the next run, with the activity entry "GitHub: title changed". The entry names no GitHub user, and the request log shows no call to the GitHub issue events API.
10. [M3][staging] In the nightly sandbox run, a title edited on GitHub shows on the ticket within 90 s of wall time.
11. [M3] A title edited locally reaches GitHub within 15 s after the last keystroke stops.
12. [M3] Editing the title on both sides between polls creates a conflict and changes neither side. Keep GitHub's, Keep mine and Merge each end with the same title on both sides. `conflict.remote` holds the parsed description, with no wrapper comment in it.
13. [M3] A local title edit that lands between the merge's read and its `APPLY_REMOTE` stays: the guard fails, `github.remoteUpdatedAt` and `base.title` keep their old values, a label added in the same GitHub issue version still arrives, and the same run raises a title conflict that holds GitHub's title.
14. [M3] With a local title edit queued, a description edited on GitHub between the push's pre-read and its `PATCH` (the double returns the new body in the `PATCH` response) ends with the pushed title on GitHub and GitHub's description on the ticket. No second `PATCH` is sent, and `github.remoteUpdatedAt` equals the response's `updated_at` only after the description is applied.
15. [M3] A GitHub issue version whose `updated_at` equals `github.remoteUpdatedAt` and whose title differs from `base.title` is merged. One whose values all equal `base` is skipped, and one with an older `updated_at` is skipped.
16. [M3] A GitHub issue version that changes no synced field (a new milestone) adds no operation to the ticket, and the next run doesn't merge that version again.
17. [M3] Adding label A locally and label B on GitHub between polls ends with both labels on both sides and no conflict. A label missing on GitHub is created with the project label's color.
18. [M3] A GitHub issue with 10 assignees, merged into a ticket that has 2 assignees without a GitHub login, ends with 10 assignees on the ticket, both local ones among them, and no `AssigneeLimit` error.
19. [M3] Moving a tracked ticket to Done closes the GitHub issue as `completed`; to Canceled with `NOT_PLANNED`, as `not_planned`; to Canceled with `DUPLICATE`, as `duplicate`. Reopening the GitHub issue on GitHub moves the ticket to the default `UNSTARTED` status.
20. [M3] Moving a tracked ticket between Backlog, Todo and In Progress sends no request to GitHub.
21. [M3] A non-internal comment by a connected member appears on GitHub as that member with the marker. Editing and deleting it propagate. An internal comment never reaches GitHub. A comment by an unconnected member stays local with the "Connect GitHub to post it" notice.
22. [M3] A comment whose `POST` succeeded and whose response was lost is adopted by its marker on the retry, so the GitHub issue has one comment. An untouched pushed comment compares equal on the next poll and produces no `APPLY_REMOTE_COMMENT_EDIT`; a remote edit of it comes back without the attribution line, the reply quote and the marker.
23. [M3] Killing the Switchboard in the middle of an inbound run and restarting it produces no duplicate tickets or comments.
24. [M3] After an inbound change, the request log shows no `PATCH` for that ticket.
25. [M3] Renaming a project label queues the tracked tickets that carry it and pushes the new name. A member who links a GitHub account queues the tickets they are assigned to, and no ticket's `bodyHash` changes, so no description is pushed.
26. [M3] Switching a repository from `IMPORT` to `TWO_WAY` with "Replace local values with GitHub's" sends no `PATCH`; with "Send local changes to GitHub" it pushes each differing ticket once; with no recorded answer it pushes nothing and the repository row shows the question.
27. [M3] Publishing a native ticket creates one GitHub issue with its title, rendered description, labels and mapped assignees, and links the ticket. Killing the Switchboard between the `POST` and `LINK_GITHUB_ISSUE` and restarting still leaves exactly one GitHub issue.
28. [M3] A member who isn't an admin links a native ticket to a GitHub issue that carries a label the project lacks. The label is created by the bot, and the ticket has it after `LINK_GITHUB_ISSUE`.
29. [M3] An attachment image in a description pushes as a stand-in with a wrapper that holds an opaque id. The GitHub issue body contains no `attachment://` ref and no SHA-256 of the file, and a GitHub edit elsewhere in the body round-trips the attachment ref unchanged. On a desktop the stand-in is the file name with "(attachment in ticket-landia)" and no link.
30. [M3] Deleting a GitHub issue on GitHub stops tracking with reason `DELETED` within 6 h. Transferring it to another repository of the same project re-points the ticket with `REPOINT_GITHUB_ISSUE` and keeps its `base` and its content; to an unbound repository, stops tracking with reason `TRANSFERRED` and adds an `GITHUB_ISSUE` link.
31. [M3] With `x-ratelimit-remaining` below 1,000, polling pauses until reset while a local title edit still pushes.
32. [M3] In `IMPORT` mode, the request log shows only `GET` requests, and title and description are read-only in the UI. The MCP side is criterion 41.
33. [M3] Stop tracking leaves the GitHub issue unchanged, stops all sync for the ticket, and later polls don't import the GitHub issue again.
34. [M3] Removing a repository stops tracking its tickets with reason `REPOSITORY_REMOVED` and sends nothing to GitHub. Binding it again, under a new `Repository.id`, offers to resume them, matched on `githubRepoId`. Accepting sets each ticket's `github.repositoryId` to the new binding, and the new binding's import creates no second ticket for those GitHub issues.
35. [M3] A PR from branch `alice/tl-42-login` adds a PR link to TL-42 with state `draft` or `open` and `closing: true`. Marking it ready moves TL-42 to `prOpenedStatusId`. Merging it into the default branch moves TL-42 to `prMergedStatusId`. If the user then moves TL-42 back, it stays.
36. [M3] With two closing PRs linked to TL-42, merging the first leaves the status unchanged and merging the second moves it. Closing the second without merging also moves it, for the first PR's merge. A PR merged into a non-default branch moves nothing, and an open PR that only says "Refs TL-42" doesn't hold the move back.
37. [M3] "Refs TL-7" links without moving TL-7. "skip TL-7" removes that link, and a later report of that PR as merged moves nothing. "Fixes #123" on a tracked GitHub issue links the PR to its ticket.
38. [M3] With 120 PRs updated since the watermark, one pass reads three pages, applies the PRs oldest first and advances the watermark once, after the last one. Killing the Switchboard halfway through the apply and restarting applies every PR and adds no link twice.
39. [M3] A linked PR in a repository no project binds, readable through a connection of the workspace, has its snapshot updated within 5 minutes of its merge. With the token's remaining requests under the background threshold, no such read is sent.
40. [M3] A `PULL_REQUEST` link to a repository no workspace connection can read keeps the snapshot it was added with and moves no ticket, and github-sync sends no request for it.
41. [M4] With "may post to GitHub" off, an agent's `tl_ticket_update` of the title of a tracked `TWO_WAY` ticket returns `denied: github_posting` and writes nothing. The same call succeeds on a native ticket and on a tracked ticket of an `OFF` repository; on a tracked ticket of an `IMPORT` repository it returns `denied: import_read_only`, and a label change succeeds. `tl_ticket_create` without `publish` creates the ticket and answers `published: false` with a reason; with `publish: true` it returns `denied: github_posting`.
42. [M4] An operation that an agent's key signed without passing the route, and that changes the title of a tracked `TWO_WAY` ticket while the agent may not post, is not pushed. The ticket shows "Not sent to GitHub", and **Send to GitHub** by a member pushes it.
43. [M8] On a hosted Switchboard with the team's app, one webhook endpoint serves every repository. A recorded delivery sent by the test with a valid `X-Hub-Signature-256` triggers a sync within 5 s of the repository whose `githubRepoId` equals the payload's `repository.id`, in every workspace that binds it. An invalid signature is rejected, a repeated `X-GitHub-Delivery` is ignored, and a delivery about an unbound repository or an unknown installation changes nothing and gets `200`.
44. [M8] Webhook health is per repository: a repository with a delivery in the last 24 h is polled every 10 min, and another repository of the same installation with no delivery keeps the normal interval.
45. [M8] An `issues.deleted` delivery stops tracking the ticket at once, without waiting for the 6 h check.
46. [M4] An agent links an already-merged pull request to a tracked ticket: the ticket moves to the merged status, no request reaches GitHub, and the ticket shows the hold with **Send to GitHub**; a member's click closes the GitHub issue. An agent closes a native parent with `closeChildrenWhenParentCloses` on: its tracked children move, and their GitHub issues stay open until a member sends them. A pull request that merges after an agent linked it closes the GitHub issue with no hold.
47. [M8] On a hosted Switchboard with `TICKET_LANDIA_CONNECT_URL` set, an attachment's stand-in links to `<that origin>/file/<opaque id>`. `GET files/<opaque id>` answers `401` without a token and `404` to a caller who can't read the ticket, and the Connect route opens the ticket for one who can.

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
| List GitHub issues: `state=all`, `since`, `sort=updated`, `per_page` ≤ 100, includes PRs (`pull_request` key). Update: `state_reason` ∈ `completed`, `not_planned`, `duplicate`, `reopened`, ignored unless the state changes; `labels` and `assignees` replace the set and are silently dropped without push access. Get: `301` transferred, `410` deleted, `404` not readable | [Issues API](https://docs.github.com/en/rest/issues/issues) |
| Repository comment list with `since` and `sort=updated`; per-issue list; edit and delete by id | [Issue comments API](https://docs.github.com/en/rest/issues/comments) |
| Create label with `name`, `color` without `#`, `description` ≤ 100 characters | [Labels API](https://docs.github.com/en/rest/issues/labels) |
| Add up to 10 assignees per request; unassignable users are dropped silently; assignability check returns `204` / `404` | [Assignees API](https://docs.github.com/en/rest/issues/assignees) |
| List PRs has no `since`; `draft`, `merged_at`, `head.ref` in the list | [Pulls API](https://docs.github.com/en/rest/pulls/pulls) |
| Permissions per endpoint (Issues, Pull requests) for user and installation tokens | [Permissions required for GitHub Apps](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps) |
| Transfers only between repositories of the same owner; comments and assignees kept; labels kept if present in the target | [Transferring a GitHub issue](https://docs.github.com/en/issues/tracking-your-work-with-issues/administering-issues/transferring-an-issue-to-another-repository) |
| GitHub's closing keywords work only for PRs into the default branch | [Linking a PR to a GitHub issue](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/linking-a-pull-request-to-an-issue) |
| `closingIssuesReferences` on `PullRequest` | [GraphQL pulls reference](https://docs.github.com/en/graphql/reference/pulls) |
| Webhook headers `X-GitHub-Event`, `X-GitHub-Delivery`, `X-Hub-Signature-256` (`sha256=` HMAC hex, constant-time compare); `issues` actions include `deleted` and `transferred`; `issue_comment` covers PR comments; merged PRs arrive as `closed` with `merged: true`; `repository` `renamed` / `transferred` | [Webhook events](https://docs.github.com/en/webhooks/webhook-events-and-payloads), [Validating deliveries](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries) |

**Not verified** (the design doesn't depend on them, or handles both answers):

- Whether a user token can read a public repository where the app isn't installed. The picker and errors assume it can't.
- Whether a GitHub App can have more than one webhook URL. The docs describe one URL per registration; the hosted design assumes one.
- Whether adding a label that doesn't exist creates it. The docs are silent; we create labels first.
- GitHub's maximum lengths for GitHub issue titles and bodies. Rejections are handled as `422`.
- Whether 10 is the total assignee cap per GitHub issue or only per request. We cap at 10 either way.
- Whether a GitHub issue's `updated_at` changes when a comment is added or deleted. Comments are polled separately.
- Whether a GitHub issue keeps its `node_id` after a transfer.
- What `state_reason` GitHub sets when a PR closes a GitHub issue. Inbound treats a missing reason as completed.
- Whether `duplicate` needs extra input such as the original GitHub issue.
- What happens to existing user tokens when a user revokes the app. We treat the next `401` as revoked.
