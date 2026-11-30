# Agent API and Vetra Code

Agents read and change tickets and plans through a domain MCP server on the Switchboard that owns the workspace. Vetra Code is the first client. It replaces its own tickets feature with calls to this server, and its existing tickets migrate in. This spec defines the server and its tools, how agents are identified, what changes in Vetra Code, what Vetra Code loses, and the migration.

Vetra Code paths below are relative to the Vetra Code repository at commit `18b1945357`.

## Summary

- The `tl_*` tools at `/api/ticket-landia/mcp` do everything the 13 `t3_ticket_*` tools did, plus search, discovery, relations, the agent field and plan history.
- Each agent has its own `did:key`, delegated by a member. Every write is a typed operation that the agent's client signs. The Switchboard never signs for an agent.
- The client that holds the key is Vetra Code itself, or the `ticket-landia-mcp` bridge for other MCP clients. It hides the signing step from the model.
- Vetra Code drops its ticket service, tables, UI and toolkit. It keeps the features that live in chat (`#` chips, thread links, Create with agent, Start thread, tool-call cards) and calls ticket-landia for all of them.
- Agents still can't close or reopen GitHub-linked tickets.
- An importer moves each Vetra Code environment's tickets, plans, comments and files into a workspace. It can be re-run safely and ends with a verification report.

## MCP server

### Transport

- MCP Streamable HTTP at `/api/ticket-landia/mcp`, mounted with `http.nodeRoute` on the Switchboard that owns the workspace drive ([architecture](02-architecture.md#side-effects)). Local: `http://127.0.0.1:<port>/api/ticket-landia/mcp`. Hosted: `https://<host>/api/ticket-landia/mcp`.
- The stock Switchboard `/mcp` stays for developers. Agents don't use it: it signs writes as the Switchboard and has no domain operations.
- One session serves one workspace for one agent key. The bearer token selects the workspace.
- **Reads.** Lists, search and counts query the index tables with the caller's read filter ([read path](02-architecture.md#read-path)). Reading one ticket or plan loads the document from the owning reactor, so it includes changes the index hasn't processed yet. Activity and reverse relations come from the index.
- **Writes** are typed operations on ticket and plan documents, signed by the agent key ([Signing writes](#signing-writes)). They pass the same checks as writes from Connect: the in-document grants where they are enforced, plus the route's own checks in [Limits on agents](#limits-on-agents).
- The route runs on the owning Switchboard, so a reducer error such as `StaleRevision` comes back in the same call. An agent's write can still fail later if an offline member's edit with an earlier timestamp syncs after it ([plans](07-plans.md#edits-that-lose-after-sync)).

### Signing writes

The Switchboard can't sign as the agent, and a model can't sign at all. So every write takes two steps. The agent's client runs both, and the model sees one tool call:

1. The client forwards the model's call, adding a fresh `revisionId` when the call changes a ticket description or plan content (reducers never create revision ids). The route validates the input and the caller's permissions, resolves references, checks revisions against current state, and builds a batch: headers for new documents, then operations with their ids and timestamps. It returns no content, only `_meta["ticket-landia/sign"] = {prepareId, expiresAt, items}`. A batch expires after 60 seconds.
2. The client signs each item with the agent key, in the format Connect's Renown signer uses, and calls `tl_commit {prepareId, items}`.
3. The route checks that the items equal the prepared ones apart from their signatures, that the signer's app key is the session's key, and that the batch hasn't expired. It submits the items as pre-signed actions, waits for the reducers, and returns the original tool's result or error. A second `tl_commit` with the same `prepareId` returns the first result.
4. A batch that touches several documents can partly fail, for example when a document is created but a later operation is refused. Its result then lists `applied` and `failed` items. Batches on one document apply or fail together, because the route validates first.

The Switchboard could hold agent keys and skip step 2, but then a hosted Switchboard could sign as any member's agent and attribution would prove nothing. Keeping keys with the agent is what [identity](04-identity-and-access.md#agent-identities) decided.

### Clients

| Client | Used by | Keeps the key in |
|---|---|---|
| Vetra Code server (built in) | Agents in Vetra Code threads, and Vetra Code's own calls | Vetra Code's server secret store |
| `ticket-landia-mcp` stdio bridge (`npx ticket-landia-mcp`) | Any other MCP client: Claude Code, Codex, Cursor | The OS keychain, else `~/.config/ticket-landia/agents/<workspace>.json` with mode 0600 |

Both are built on `@ticket-landia/agent-client`, which handles pairing, key storage, bearer tokens, signing, the commit step, `tools/list` passthrough and uploads of local files. Bridge commands: `ticket-landia-mcp pair <url>` runs [pairing](#pairing); `ticket-landia-mcp serve [--workspace <slug>] [--project <key>]` serves MCP over stdio.

### Sessions and access levels

- The bearer is a JWT the client mints with the agent's `did:key` in Renown's bearer format. It is valid for 1 hour and the client renews it.
- The route accepts it when the signature is valid, the key is in `workspace.agents` with no `revokedAt` and not past its expiry, Renown holds a credential delegating the key to `onBehalfOf` (in workspaces with enforcement on), and `onBehalfOf` is still a member.
- What the session may do is the intersection of the member's role and the agent's access level:

| Access level | Tools listed | Vetra Code equivalent |
|---|---|---|
| `read-only` | Discovery, ticket and plan reads, search, plan history | Outside client with **Read only** |
| `tickets` (default) | All tools | Outside client with **Tickets only**; thread agents |

A guest's agent can only comment. A read-only session doesn't list write tools. There is no admin level in v1, because no tool changes project configuration.

### Project context

Ticket keys are unique in a workspace, so `TL-42` never needs context. Context matters only for creating tickets, for lists without a project, and for legacy `T-42` refs. The project comes from the first of:

1. the `project` parameter;
2. the per-call context the client sends in `_meta["ticket-landia/context"].project`; Vetra Code sends the project mapped to the thread's Vetra project ([Pairing](#pairing));
3. the agent's default project, chosen at pairing;
4. the workspace's `settings.defaultProjectId`.

With none of these, `tl_ticket_create` fails with `project_required` and lists the projects, and `tl_ticket_list` covers all projects. With one, `tl_ticket_list` covers that project unless `project` is `*`, just as a Vetra Code thread listed its own project's tickets.

The context object is `{project?, thread?: {environmentId, threadId, title}, label?}`. Clients set it; the model never does. The route treats it as a hint from an authenticated key: it picks defaults, thread links and display labels, never permissions.

### References

| Parameter | Accepts |
|---|---|
| `ticket` | `TL-42`; a provisional key `TL-·k3f9`; `acme/api#123` (the ticket linked to that issue, case-insensitive); a legacy `T-42`; a document id |
| `plan` | `TL-42/P1`; `acme/api#123/P1`; `T-42/P1`; a provisional plan ref; a plan document id |
| `project` | Key (`TL`), exact name or document id; `*` in lists |
| `status` | Status id; status name in the ticket's project, case-insensitive; a category (`backlog`, `unstarted`, `started`, `completed`, `canceled`); or a Vetra Code category (`open`, `active`, `closed`) |
| Labels | Names in the ticket's project, case-insensitive |
| `cycle` | A cycle id; or a cycle name in the ticket's project, case-insensitive, only when exactly one cycle has it (several fail with `ambiguous_reference`); `current` in lists |
| `initiative` | An initiative id |
| Members | `me` (the member the agent acts for), an address, a GitHub login, or a display name that matches exactly one member |

A category in a filter means all its statuses. In a write it means the category's default status. Vetra Code categories map as: `open` is BACKLOG and UNSTARTED in filters and the UNSTARTED default in writes; `active` is STARTED; `closed` is COMPLETED and CANCELED in filters and the COMPLETED default in writes.

A legacy `T-42` is looked up in the context project's `legacyRefs`, then in every project's. A real key wins: if a project has key `T`, `T-42` is that project's ticket 42. Several matches fail with `ambiguous_reference`. A provisional key matches by the document id fragment within its project; no match is `not_found` and several are `ambiguous_reference`. Vetra Code translates old Vetra ticket and plan ids found in old threads before it forwards a call ([Add](#add)).

### Tools

Writes return the updated summary, so agents don't need a follow-up read. Tool annotations (`readOnlyHint`, `idempotentHint`, `destructiveHint`) follow Vetra Code's for the matching tool.

#### Discovery

| Tool | Parameters | Behavior |
|---|---|---|
| `tl_workspace_get` | none | Workspace name, slug and URL; the caller (member name and address, agent label, access level, role); context and default project; the projects the caller can see (key, name, archived). Replaces `t3_project_list` for tickets-only clients. |
| `tl_project_get` | `project?` | Statuses in order (id, name, category, default, close reason), labels (name, color, group), current and upcoming cycles, members (name, address, GitHub login), repositories (owner/name, sync mode), and automation targets. |
| `tl_search` | `query` (1–500), `project?`, `limit?` (≤50, default 10) | Ranked full-text search over key, title, description, comments and labels, with a highlighted snippet. A query that parses as a reference (`TL-42`, `TL-42/P1`, `acme/api#12`, `T-42`) puts that ticket or plan first. Vetra Code's `#` picker uses it. |

#### Tickets

| Tool | Parameters | Behavior |
|---|---|---|
| `tl_ticket_list` | `project?`, `status?`, `assignee?` (or `none`), `agent?` (`me`, `any`, `none`), `labels?` (all must match), `priority?`, `cycle?`, `initiative?`, `parent?`, `thread?` (a Vetra thread key), `source?` (`native`, `github`), `query?` (≤500), `includeArchived?` (false), `limit?` (≤200, default 50), `cursor?` | Most recently updated first. Returns `{tickets, nextCursor, statuses}`; `statuses` is the project's set when one project is in scope. Archived tickets and GitHub tickets with tracking stopped are left out unless `includeArchived`. |
| `tl_ticket_get` | `ticket`, `activityBefore?`, `activityLimit?` (default 20, ≤200), `commentsBefore?`, `commentsLimit?` (default 50) | The summary plus description, `descriptionRevision`, relations in both directions, links, attachments with the plans that use them, comment threads (latest page, oldest first), activity (oldest first, with `activityNextBefore` when there is more), and plans. |
| `tl_ticket_create` | `title`, `project?`, `description?`, `status?`, `priority?`, `assignees?`, `labels?`, `estimate?`, `startDate?`, `dueDate?`, `cycle?`, `initiative?`, `parent?`, `links?` (≤100), `attachments?`, `linkCaller?` (true), `publish?` | Creates a native ticket, in the UNSTARTED default unless `status` is given. With a thread in context and `linkCaller` true, adds a THREAD link. Waits up to 2 seconds for the number; if it hasn't arrived, returns the provisional key with `numberPending: true`. `publish` defaults to `publishNewTickets` of the project's default repository; when true, the batch adds `REQUEST_PUBLISH` ([GitHub](08-github-sync.md#publishing-native-tickets)). |
| `tl_ticket_update` | `ticket`, `expectedRevision?`, `title?`, `description?`, `status?`, `priority?`, `addAssignees?`, `removeAssignees?`, `addLabels?`, `removeLabels?`, `estimate?`, `startDate?`, `dueDate?`, `cycle?`, `initiative?`, `parent?`, `attachments?`, `removeAttachmentIds?` (≤100) | Omitted fields stay; `null` clears estimate, dates, cycle, initiative and parent. `expectedRevision` is the ticket's `descriptionRevision` counter and is required only with `description`. The route translates it to `expectedRevisionId` from the state it read and fails at once with `stale_revision` when it is already old; the agent client generates the new `revisionId` (`SET_DESCRIPTION` compare-and-set). Other fields are last-writer-wins ([concurrency](02-architecture.md#concurrency)). A status change puts the ticket at the top of its new status, as in [tickets](05-tickets.md#editing). Removing a file a plan uses is refused. |
| `tl_ticket_move` | `ticket`, `project`, `status?`, `labels?` | `MOVE_TO_PROJECT`. The ticket gets a new number in the target project and its old key keeps resolving. Without `status`, status and labels map as in [tickets](05-tickets.md#move-to-another-project); dropped labels are listed in the result. Follows the move rules there, including that tickets can't move into or out of a restricted project in v1 ([03](03-domain-model.md#ticket-ticket-landiaticket)). Replaces linking a ticket to a Vetra project. |
| `tl_ticket_link` | `ticket`, `target`: `{kind: "pull_request", ref or url}`, `{kind: "issue", ref}`, `{kind: "branch", repository, name}` or `{kind: "url", url, title?}` | `ADD_LINK` with source AGENT and a placeholder snapshot that sync fills in. Linking an existing link succeeds and leaves it unchanged. A matching tombstone is cleared. THREAD links come only from context and the [integration tools](#vetra-code-integration). |
| `tl_ticket_unlink` | `ticket`, `kind`, `key` (normalized, as `tl_ticket_get` returns it, e.g. `github.com/acme/api#12`) | `REMOVE_LINK`, which writes a tombstone so automation won't add the link back. Removing a missing link succeeds. |
| `tl_ticket_relate` | `ticket`, `kind` (`blocks`, `blocked_by`, `relates`, `duplicates`, `duplicate_of`), `target`, `remove?` | Adds or removes a relation. `blocked_by` and `duplicate_of` are stored on the target ticket. |
| `tl_ticket_set_agent` | `ticket`, `working` (boolean), `note?` (≤200) | `SET_AGENT` with the caller's agent id, or `CLEAR_AGENT` when `working` is false. The ticket shows "Vetra Code is working on this". |

#### Comments

| Tool | Parameters | Behavior |
|---|---|---|
| `tl_comment_add` | `ticket`, `body` (≤20,000), `parentCommentId?`, `internal?` (true) | `ADD_COMMENT`. Internal comments never leave ticket-landia. With `internal: false` on a GitHub-linked ticket, the comment syncs to the issue like the member's own ([GitHub](08-github-sync.md)). Replaces `t3_ticket_note`. |
| `tl_comment_edit` | `ticket`, `commentId`, `body` | `EDIT_COMMENT`, only on comments this agent key wrote. |

#### Plans

Plan behavior is in [plans](07-plans.md).

| Tool | Parameters | Behavior |
|---|---|---|
| `tl_plan_list` | `ticket` | Plan summaries by number, archived ones included, without bodies. |
| `tl_plan_get` | `plan`, `includeResolved?`, `revision?` | Summary, body, the ticket attachments the body references, and comment threads in document order: `{id, author, body, createdAt, quote?, source?, sourceContext?, location, outdated, resolved, replies}`, where `location` is `current`, `moved` or `outdated`. With `revision`, returns that revision's title and body without comments. `failedWrites` lists the caller's plan operations that failed after sync in the last 24 hours. `plan.revision` is the `expectedRevision` for updates. |
| `tl_plan_history` | `plan`, `before?`, `limit?` (default 20) | Revisions newest first: number, author, time, title, size change, `restoredFrom`. |
| `tl_plan_create` | `ticket`, `title`, `body?`, `attachments?` | A new Draft plan. Waits up to 2 seconds for the plan number and may return a provisional ref. |
| `tl_plan_update` | `plan`, `expectedRevision`, `title?`, `body?` or `edits?` (≤50), `status?` (`active`, `archived`), `reviewStatus?` (`draft`, `ready`), `resolveCommentIds?` (≤100), `attachments?` | `UPDATE_PLAN` with every rule in [plans](07-plans.md#update_plan-is-a-compare-and-set). The route fills `expectedRevisionId` from the state it read, and fails at once with `stale_revision` when the revision is already old. The agent client generates `revisionId`. |
| `tl_plan_comment` | `plan`, `body`, `parentCommentId?`, `quote?` | A whole-plan comment, an anchored comment (`quote` is Markdown source copied exactly, occurring once), or a reply. The anchor comes from `anchorFromSourceQuote` on the current body. |
| `tl_plan_reopen_comment` | `plan`, `commentId` | `REOPEN_PLAN_COMMENT`. Reopening an open comment succeeds. |

#### Attachments

| Tool | Parameters | Behavior |
|---|---|---|
| `tl_attachment_upload` | `name`, `mimeType`, `sizeBytes`, `sha256` | Reserves an upload with the Switchboard's attachment service and returns `{ref, uploadUrl, expiresAt}`. |

Write tools take `attachments: [{path, alias?}]`. The client reads the file, uploads it and sends `{attachmentRef, name, mimeType, sizeBytes}`; a body may place the file with `attachment-alias://<alias>`, which the client rewrites to the stored ref. Clients that can read files hide `tl_attachment_upload` from the model. The Switchboard never reads a path an agent names. Limits are those of [tickets](05-tickets.md#attachments).

#### Vetra Code integration

These are listed to every `tickets` session, and both clients hide them from models.

| Tool | Parameters | Behavior |
|---|---|---|
| `tl_thread_attach` | `thread {environmentId, threadId, title, state}`, `tickets`, `plans?`, `advance`, `explicit?` | For each ticket, and the ticket of each plan, adds a THREAD link with source AUTOMATION, skipped when a tombstone exists. With `explicit` (a person asked), the source is USER and the tombstone is cleared. When the link is new and `advance` is true, moves a BACKLOG or UNSTARTED ticket to the project's `agentStartedStatusId` and sets the agent field, with this thread's `threadKey`, if it is empty. |
| `tl_thread_report` | `thread {environmentId, threadId, title, state}`, `pullRequests?: [{repository, number, url, title, state, mergedIntoDefaultBranch?}]` | Updates the title and state snapshot of every THREAD link to this thread. Adds PULL_REQUEST links with source AUTOMATION for the thread's pull requests (tombstones respected). Keeps the snapshots of the PULL_REQUEST links its key added current when github-sync isn't authoritative for them ([GitHub](08-github-sync.md#links-and-snapshots)); with `merged`, it passes `mergedIntoDefaultBranch` on for [PR automation](08-github-sync.md#automation). On `state: archived`, clears the ticket's agent field when its `agentId` is this key's agent and its `threadKey` is this thread's `vetra/<environmentId>/<threadId>`. |
| `tl_commit` | `prepareId`, `items` | Step 2 of [Signing writes](#signing-writes). |

### Results

A ticket summary is `{id, ref, numberPending, url, project {key, name}, title, status {id, name, category}, priority, assignees [{name, address?, githubLogin?}], agent {label, note, since}?, labels, estimate, startDate, dueDate, cycle?, initiative?, parent?, source, github {repository, number, state, url}?, archived, descriptionRevision, plans [{ref, title, reviewStatus, status, revision, openCommentCount}], commentCount, linkCount, createdAt, createdBy, updatedAt}`. A plan summary is `{id, ref, numberPending, url, ticket {id, ref}, title, status, reviewStatus, revision, openCommentCount, createdBy, updatedBy, updatedAt}`. Actors render as text, for example "Vetra Code on alice-laptop (for Alice)". Results go in `structuredContent`, with a short text copy for clients that only read text.

### Errors

Errors are tool results with `isError: true` and `structuredContent: {code, message, details}`. Each message tells the agent what to do next.

| Code | When | Details |
|---|---|---|
| `not_found` | A ticket, plan, comment, label, status, cycle, initiative, member or project the caller can't see. A restricted project looks the same as a missing one. | `{kind, ref}`; `provisional: true` for an unmatched provisional key |
| `ambiguous_reference` | A legacy, provisional or name reference matches several | `{candidates: [{ref, title}]}` |
| `project_required` | A create with no project context | `{projects}` |
| `invalid_input` | Schema errors; unknown label names (the project's labels are listed); `body` with `edits`; an edit or a quote matching zero or several places; a reply with a quote | `{field, index?, matches?}` |
| `stale_revision` | A description or plan content change, or Draft → Ready, against an old revision | `{expected, actual}`; for a plan: "The plan changed since you read it. Read it again with tl_plan_get and reapply your change." |
| `denied` | Access level, role, the closed line, an archived plan, a revoked or expired key, editing someone else's comment, removing a file a plan uses | `{reason}`: `access_level`, `role`, `github_closed_line`, `archived`, `revoked`, `expired`, `not_author`, `used_by_plan` |
| `prepare_expired` | `tl_commit` after 60 seconds | Clients retry the original call once |
| `unavailable` | The Switchboard doesn't own this workspace, is starting or stopping, or the index is more than 30 seconds behind for a list | `{retryAfter}` |

### Parity with Vetra Code's tools

| Vetra Code tool | ticket-landia tool | What changes |
|---|---|---|
| `t3_ticket_list` | `tl_ticket_list` | Refs are `TL-42`. `status` takes an id, a name, one of five categories, or the old three. `project` replaces `projectId` and `thread` replaces `threadId`; `label` is a name; `kind` local/github becomes `source` native/github. New filters: assignee, agent, priority, cycle, initiative, parent, archived. A cursor replaces `truncated`. The default scope is still the caller's project. |
| `t3_ticket_get` | `tl_ticket_get` | Adds comment threads, relations, priority, assignees, dates and the agent field. Activity comes from operation history. `summary.revision` becomes `descriptionRevision`. |
| `t3_ticket_create` | `tl_ticket_create` | Needs a project from the parameter or context; outside clients no longer pass a project link. `linkCaller` links the thread; the project is a field, not a link. Labels must exist. Adds priority, assignees, dates, estimate, parent, cycle, initiative and `publish`. The number may be pending. |
| `t3_ticket_update` | `tl_ticket_update` | `expectedRevision` is needed only with `description`; title, labels and status are last-writer-wins. Labels are added and removed by name instead of replaced. A GitHub ticket's title, description and labels are editable when its repository syncs `TWO_WAY` (the change goes to GitHub). The closed-line rule stays. |
| `t3_ticket_link` | `tl_ticket_link` | Kinds are pull request, issue, branch and URL. Project links are gone (use `tl_ticket_move`). Thread links come from context. An existing link is still left unchanged. |
| `t3_ticket_unlink` | `tl_ticket_unlink` | `targetKey` becomes `key`. Tombstones work the same. |
| `t3_ticket_note` | `tl_comment_add` | Notes are comments. `internal` defaults to true, so notes still never reach GitHub. Replies are possible. |
| `t3_ticket_plan_list` | `tl_plan_list` | Same, with `TL-42/P1` refs. |
| `t3_ticket_plan_get` | `tl_plan_get` | Same thread shape plus `location`, `revision` for older versions, and `failedWrites`. |
| `t3_ticket_plan_create` | `tl_plan_create` | Same. The plan number may be pending. |
| `t3_ticket_plan_update` | `tl_plan_update` | Same rules: `expectedRevision`, `edits`, Draft/Ready, `resolveCommentIds`, archive. |
| `t3_ticket_plan_comment` | `tl_plan_comment` | Same. |
| `t3_ticket_plan_reopen_comment` | `tl_plan_reopen_comment` | Same. |
| `t3_project_list` (tickets-only clients) | `tl_workspace_get` | Lists projects with keys. |
| `t3_attachment_prepare_upload` | `tl_attachment_upload` | Uploads to the Switchboard's attachment service. |

New: `tl_workspace_get`, `tl_project_get`, `tl_search`, `tl_ticket_move`, `tl_ticket_relate`, `tl_ticket_set_agent`, `tl_comment_edit`, `tl_plan_history`, and the integration tools.

### Limits on agents

- **GitHub closed line.** An agent can't move a GitHub-linked ticket into or out of a COMPLETED or CANCELED status; the route returns `denied: github_closed_line`. This keeps Vetra Code's rule, for three reasons. Closing or reopening an issue notifies everyone subscribed on GitHub and is visible outside the workspace, and agents tend to call work done before a person has checked it. Merged pull requests already close tickets through [GitHub automation](08-github-sync.md), so agents rarely need to. And Vetra Code users rely on this guard today. Agents can still move these tickets among BACKLOG, UNSTARTED and STARTED statuses, edit them and comment. Native tickets have no such limit.
- No deletes of tickets, plans or comments. Agents may edit their own comments.
- No project configuration: statuses, labels, members, repositories, automation. No cycle or initiative management: agents set a ticket's cycle and initiative but don't create, edit or transfer cycles or initiatives. Unknown label names fail rather than create labels.
- Agents add and remove links but never rewrite an existing link's snapshot. Only `tl_thread_report` updates snapshots: of THREAD links to its thread, and of PULL_REQUEST links its key added when github-sync isn't authoritative for them ([who updates a PR snapshot](08-github-sync.md#links-and-snapshots)).
- The route enforces these limits, and agent keys are meant to write only through it. They are not a boundary against a client that misuses its key; such a client can still act only within its member's role.

## Identity and attribution

### Pairing

A Vetra Code environment authorizes once per workspace, following [identity](04-identity-and-access.md#agent-identities):

1. In ticket-landia, a member opens **Settings → Agents → Authorize agent**, enters a label ("Vetra Code on alice-laptop"), picks an access level and optionally a default project. The Switchboard stores a pending pairing and shows an 8-character code (single use, valid 10 minutes), the server URL, and **Open in Vetra Code**, which opens `vetra://ticket-landia/pair?url=<server>&workspace=<slug>&code=<code>`.
2. In Vetra Code, **Settings → ticket-landia → Connect workspace** takes the URL and code, or the deep link fills them in. Vetra Code generates a P-256 `did:key`, keeps the private key in its server secret store, and calls `POST /api/ticket-landia/agents/pair {code, did, client: "vetra-code", clientVersion, environmentId, environmentLabel}`.
3. ticket-landia shows the request to the member who made the code: "Vetra Code on alice-laptop (did:key:z…a1b2) wants to act for you in Acme." **Approve** has the member sign a Renown credential that delegates that `did:key` to their address, as vetra-app's "Authorize agent" does. ticket-landia requests 90 days. If Renown caps delegations at 7 days ([open question Q8](13-open-questions.md#powerhouse-behavior-to-verify)), the agent renews weekly and Vetra Code shows a renewal prompt. In a local workspace without enforcement, approval only registers the key.
4. The Switchboard dispatches `REGISTER_AGENT` with the label, key, member, access level and default project, and marks the pairing used.
5. Vetra Code polls `GET /api/ticket-landia/agents/pair/<id>` and receives the agent id, the workspace's name and slug, and its projects.
6. Vetra Code proposes a project mapping: each Vetra project whose repository identity matches a ticket-landia project's repository maps to it, and the user maps the rest by hand or leaves them unmapped. The mapping lives in Vetra Code and supplies the per-call project context.

One environment may connect to several workspaces, with one key each. Several environments may connect to one workspace, each with its own key, and their agents share one board.

### Thread attribution

Every write from a Vetra Code thread is signed by that environment's key, so it shows as "Vetra Code on alice-laptop (for Alice)". The thread itself is recorded three ways:

- **A THREAD link** on the ticket. `key` is `vetra/<environmentId>/<threadId>`; `url` is `vetra://threads/<environmentId>/<threadId>`, Vetra Code's existing deep link; `title` is the thread title; `state` is the last reported thread state (`running`, `waiting`, `idle`, `error`, `archived`). The source is AGENT when the agent created the ticket, AUTOMATION when the link was added on send, and USER when a person linked it. ticket-landia shows the title, a state chip with "updated 3 min ago", and **Open in Vetra Code**.
- **`Actor.label`** "Vetra Code · Fix login redirect" on comments, plans and plan comments the thread writes, taken from the context `label`.
- **`agent_calls`**, a Switchboard table of call id, agent id, tool, thread key, label, operation ids and time. The activity timeline joins it to show the thread next to the agent, and it is the audit log of agent calls.

### Expiry and revocation

- **Settings → Agents** lists each agent's label, member, access level, last call and credential expiry. Vetra Code shows a banner 7 days before expiry; with 7-day delegations ([Q8](13-open-questions.md#powerhouse-behavior-to-verify)) that is the weekly renewal prompt. **Renew** in either app repeats the approval step.
- The member who authorized an agent, or an admin, can **Revoke** it. Removing a member revokes their agents. Vetra Code's **Disconnect** revokes its own entry.
- `REVOKE_AGENT` sets `revokedAt`. From then on the Switchboard refuses the key's bearer tokens on the MCP, GraphQL and sync routes and drops its prepared batches. Renown's trust policy ignores expiry and revocation, so the Switchboard checks both itself.
- Past operations keep their attribution and show "· revoked" after the agent's name.

## Vetra Code changes

### Remove

| Area | What goes |
|---|---|
| Ticket service | `apps/server/src/ticket/`: `TicketService.ts`, `Tickets.ts`, `TicketGitHub.ts`, `TicketGitHubSync.ts`, `TicketLinkReactor.ts`, `TicketAttachments.ts`, `ticketRpcLayer.ts`, `ticketPlanEdits.ts`, and the ticket sync job in the scheduler. `TicketDrafting.ts` stays, rewritten. |
| MCP | `apps/server/src/mcp/toolkits/tickets/` and its registration in `McpHttpServer.ts`. The **Tickets only** restriction for outside clients: the option in `McpOAuth.ts`, `--tools tickets` in `apps/server/src/cli/auth.ts`, and `vetra_auth_session_mcp_tools`. Outside agents that want tickets use the bridge. |
| RPC and capabilities | The `tickets.*` RPCs and their rules in `RpcAuthorization.ts`; `capabilities.tickets` and `capabilities.ticketIssueLinks`; `settings.ticketAutoAdvance`. |
| Tables | `ticket_statuses`, `tickets`, `tickets_fts`, `ticket_links`, `ticket_link_tombstones`, `ticket_attachments`, `ticket_activity`, `ticket_counter`, `ticket_number_counters`, `ticket_number_aliases`, `ticket_plans`, `ticket_plan_comments`, `ticket_github_sources`, `ticket_github_sync_pending`, and ticket files under `<stateDir>/attachments`. A new Vetra migration drops them only after [cutover](#cutover) is confirmed, and writes `statev2.tickets-backup.sqlite` first. `ticket_drafts` stays. |
| Contracts and shared | `packages/contracts/src/ticket.ts`, `ticketPlan.ts`, `ticketIssue.ts`, `ticketRpc.ts`; `packages/shared/src/ticketPlanAnchors.ts`, which moves to ticket-landia. |
| Client state | `packages/client-runtime/src/state/ticketEntities.ts`, `ticketCommands.ts`, `state/tickets.ts`. |
| Web | `apps/web/src/components/tickets/` except the files kept below; `routes/tickets.*`; `routes/_chat.settings.tickets.tsx`; `components/settings/TicketsSettingsPanel.tsx`; the ticket parts of `components/issue/TicketIssueDetailPanel.tsx`. Sidebar and command-palette ticket entries open ticket-landia instead. |

Vetra Code's thread issue tools (`list_issues`, `create_issue`, `link_issue` and the rest) are a separate system and stay.

### Add

| Area | What comes |
|---|---|
| Connection | `apps/server/src/ticketLandia/`: connections (server URL, workspace, agent id, key reference, project mapping, status), pairing, and a client on `@ticket-landia/agent-client`. **Settings → ticket-landia**: connect, disconnect, renew, the project mapping table, connection status, and **Move tickets from Vetra Code** ([migration](#migration-from-vetra-code)). |
| Toolkit | A proxy toolkit under the existing `tickets` MCP capability, so thread agents and **All tools** outside clients get the `tl_*` tools. It lists ticket-landia's tools minus the integration and protocol tools; adds the context (mapped project, thread, label); runs the commit step; resolves `{path}` attachments under Vetra Code's existing sandbox (workspace, worktree or OS temp directory, never the Vetra home) and uploads them; adds an optional `workspace` parameter when more than one workspace is connected; and translates old Vetra ticket and plan ids through the legacy map. |
| Legacy map | `legacy_ticket_refs (environment_id, old_ticket_id, old_plan_id, workspace, new_id, new_ref)`, filled by the migration, so old chips, old `/tickets/<key>` links and old ids in transcripts still find the ticket. |
| Deep links | `vetra://ticket-landia/pair` and `vetra://ticket-landia/start` in the desktop URL handler (`apps/desktop`) and the parser in `packages/shared/src/promptLinks.ts`. |
| Right panel | An embedded web view surface in `apps/desktop`, and a ticket-landia resource kind in `rightPanelStore.ts` and `components/chat/RightPanelSurfaceContent.tsx` that replaces the `ticket:` and `ticket-plan:` tabs. |
| Context records | New composer records `ticket-landia-ticket {workspace, ticketId, ref, title, body (≤4,000 snapshot), links (≤50), plans (≤50)}` and `ticket-landia-plan {workspace, ticketId, planId, ref, title, revision, openCommentCount, reviewStatus}`. Old `ticket` and `ticket-plan` records still decode and render through the legacy map. |
| Kept web files, rewritten | `TicketContextChip`, `composerTicketItems`, `ticketContextRecord`, `CreateTicketDialog`, `TicketDraftComposer`, `createTicketDraft.logic`, `ticketCapture`, `useTicketCapture`, `ticketToolCall`, `TicketToolCallCard`, `components/chat/ThreadTicketsPanel.tsx`, `ThreadTicketStatusSummary.tsx`. |

### Composer chips and prompts

- Typing `#` queries `tl_search` in each connected workspace, debounced 150 ms, and shows up to 5 tickets and 5 plans above pull requests. `#TL-42` matches exactly, `#TL-42/` lists that ticket's plans, `#TL-42/P1` names a plan, and other words search titles. Tickets in the thread's mapped project rank first. GitHub tickets with tracking stopped are left out.
- Chips show `TL-42 Title` with a status dot, or `TL-42/P1 Title` with Draft or Ready, in the composer and in sent messages.
- The prompt text in `packages/shared/src/composerContextReferences.ts` keeps its untrusted-data warnings and points at the new tools. Calls use document ids, which survive moves; refs are for display.
  - Ticket: "The user attached ticket TL-42, and this thread is linked to it. Read the whole ticket with tl_ticket_get(ticket="<id>") and keep its status and links current via tl_ticket_* as the work moves." Plans listed on the ticket stay "context only; implement a plan only if it is attached or named" and point at `tl_plan_get`.
  - Plan: "The user attached plan TL-42/P1: this plan is the work to do. Before starting, read its current body and open comments with tl_plan_get(plan="<id>"), and resolve each comment with tl_plan_update as you address it. This thread is linked to ticket TL-42."

### Thread links and status moves

These replace `TicketLinkReactor`'s thread rules:

- When a user message carrying ticket or plan chips is sent in a thread that isn't a Create-with-agent draft, Vetra Code calls `tl_thread_attach {advance: true}`.
- ticket-landia adds the THREAD link unless a person removed it before. For a new link, it moves a BACKLOG or UNSTARTED ticket to the project's `agentStartedStatusId` (In Progress in new projects; null means no move) and sets the agent field when empty. Moves only go forward and happen once per link; a person moving the ticket back is final.
- Vetra Code calls `tl_thread_report`, debounced 5 seconds, when a linked thread's title or state changes, when its pull requests change, and when it is archived.
- These calls never block sending. Failed calls wait in a queue in Vetra Code and retry for 24 hours.
- The per-environment auto-advance settings are gone. Each project sets its targets in ticket-landia.

### Pull requests

- ticket-landia's GitHub sync links pull requests by branch name and magic words and keeps their snapshots current; the automation processor moves tickets when a snapshot shows the PR opened or merged ([GitHub](08-github-sync.md#automation)). This replaces Vetra Code's pull request rules.
- Vetra Code still knows which pull requests a thread opened, including ones whose branch and description don't name the ticket. `tl_thread_report` adds them as PULL_REQUEST links. When no workspace connection can read the repository, Vetra Code's reports keep their snapshots current ([who updates a PR snapshot](08-github-sync.md#links-and-snapshots)). Automation reacts to a snapshot change whoever wrote it, so pull request moves work even when ticket-landia has no GitHub connection for that repository, as long as Vetra Code reports.
- GitHub tickets close when their issue closes, as before.

### Create with agent and capture

- **Create with agent** stays in Vetra Code: `CreateTicketDialog`, `TicketDraftComposer`, `ticket_drafts` and `TicketDrafting.ts`. The project picker lists ticket-landia projects, mapped ones first. The analyzer prompt asks for exactly one `tl_ticket_create` with Problem, Evidence (`file:line`) and Acceptance criteria sections and a status that isn't closed; the proxy supplies the draft's project and links the source thread. The toast "TL-42 created" comes from the analyzer's `tl_ticket_create` result; "No ticket was filed" stays.
- **Write it myself** opens ticket-landia's new-ticket page prefilled with `title`, `description`, `project` and `thread`, in the right panel on desktop.
- The capture entry points stay where they are and open the dialog with the captured context: the assistant-reply selection toolbar, diff line comments, file preview lines, the file tree context menu, the thread menu's "Create ticket…", and the command palette's "Create ticket from this thread". `mod+alt+k` opens the new-ticket page.
- **Save as plan on TL-42** on a proposed plan calls `tl_plan_create`.

### Start a thread from a ticket

- ticket-landia's ticket and plan menus have **Start in Vetra Code** with Start thread, Ask agent to plan, Implement plan and Ask agent to revise. Each opens `vetra://ticket-landia/start?workspace=<server URL>/<slug>&ticket=<id>&plan=<id>&action=start|plan|implement|revise`, a new route beside Vetra Code's existing `vetra://new` and `vetra://threads/…`.
- Vetra Code checks that the workspace is connected, offering to connect if it isn't. It reads the ticket and plan through its client; the URL carries ids only, never prompt text. It picks the Vetra project from the mapping: one mapped project starts there, several show a menu, and none show every project. It offers **Start in new worktree**, then opens an unsent draft thread with chips and an instruction:
  - plan: "Write an implementation plan for TL-42 with tl_plan_create(ticket="<id>"). Do not change code."
  - implement: the plan chip and the ticket chip, without an instruction;
  - revise: "Revise the plan text of TL-42/P1 to address its open comments: edit it with tl_plan_update(plan="<id>") and resolve each comment it addresses. Do not change code." Without open comments: "Revise the plan text of TL-42/P1 with tl_plan_update(plan="<id>"). Do not change code."
- Nothing is sent until the user sends it.
- Inside Vetra Code's embedded panel, the menu posts the same request to the host instead of going through the OS. When no handler answers, ticket-landia shows **Copy agent prompt**.

### Right panel, links and the Tickets section

- **Desktop.** Ticket and plan pages open in the right panel in an embedded web view (an Electron `WebContentsView` with its own persistent partition) that loads ticket-landia's embed mode (`?embed=vetra-code`: the ticket or plan page only, no sidebar, theme from the host). The user signs in to ticket-landia once in that partition. Links to ticket-landia pages stay in the panel; other links open in the browser. Tabs are labeled "TL-42 Title" and "TL-42/P1 Title".
- **Web build.** ticket-landia opens in a new browser tab. An iframe would need third-party storage for the Renown session, which browsers block.
- Links to ticket-landia pages in chat, and bare refs such as `TL-42` whose key belongs to a connected workspace, open in the right panel. Old `/tickets/<key>` links resolve through the legacy map.
- A thread's **Tickets** section lists tickets with a THREAD link to it (`tl_ticket_list {thread}`), refreshed when the section opens, after any `tl_*` call in the thread, and every 60 seconds while visible. **Unlink** calls `tl_ticket_unlink`; its **Undo** calls `tl_thread_attach {explicit: true, advance: false}`. The status summary popover is built from the same list.

### Tool-call cards

`ticketToolCall.ts` maps a completed `tl_ticket_create` to a ticket card (ref, title, status) and `tl_plan_create` or `tl_plan_update` to a plan card (ref, title, Draft or Ready, revision). Cards render from the tool result and **Open** the page in the right panel. They don't update live.

## What Vetra Code loses

| Feature | Vetra Code today | After the switch | Why | Mitigation |
|---|---|---|---|---|
| Live thread status on ticket links | A dot updated as the thread runs | The state Vetra Code last reported, with its time | ticket-landia can't subscribe to Vetra threads | `tl_thread_report` on every state change; **Open in Vetra Code** |
| Editing tickets and plans in the right panel | Native tabs sharing Vetra's UI, shortcuts and session | An embedded ticket-landia page on desktop; a browser tab on web | Separate app | Embed mode; one-time sign-in |
| Board merged across environments | One board over every environment, statuses merged by name | One board per workspace, no environment filter | Tickets belong to workspaces, not environments | Pair every environment with the same workspace |
| Statuses per environment | One set per Vetra server, three categories | Per project, five categories | [Domain model](03-domain-model.md) | The importer copies each environment's set into each project |
| `vetra-attachment://` refs | Files on the environment's disk | `AttachmentRef` bytes on the Switchboard | Bytes live in the attachment service | The importer re-uploads and rewrites refs; Vetra Code uploads agents' `{path}` files |
| Live Tickets section in a thread | Streamed updates | Refresh on open, after `tl_*` calls, and every 60 s | No subscription from Vetra Code | — |
| Read aloud | Ticket descriptions and plans | None | Not in ticket-landia v1 | [Later](01-feature-inventory.md) |
| Always-available tickets | In process; worked whenever Vetra Code ran | Tools fail with `unavailable` when ticket-landia isn't running or reachable | Two apps | ticket-landia starts at login; Vetra Code shows connection status; thread-link calls queue |
| Tickets on remote environments | A VPS environment kept its own tickets | It must reach the workspace's Switchboard; a laptop-local workspace isn't reachable from a VPS | [One owner per workspace](02-architecture.md#constraint-a-workspace-has-one-owner) | Use a hosted workspace; a relay is Later |
| Several projects per ticket | Many-to-many project links; the first set the numbering | One project per ticket; `tl_ticket_move` | Domain model | The importer keeps the home project and lists the others |
| Free-form labels | Any string, created on use | Labels defined per project; agents use existing names | Labels are curated per project | The importer creates every label in use |
| Conflict checks on title, labels and status | One `revision` covered them | Only descriptions and plan content are compare-and-set | [Concurrency](02-architecture.md#concurrency) | The activity timeline shows both changes |
| Full ticket history | Every edit, status change and link in the activity log | Imported as one internal "Vetra Code history" comment per ticket; new history from operations | Past operations can't be recreated with their original signers | The comment is collapsed by default |
| Thread as the agent's identity | `{agent, threadId}` on every change | The environment's key, plus a label and a THREAD link | Renown identity | `Actor.label` and `agent_calls` |
| **Tickets only** outside clients | Restriction on Vetra Code's outside-client sessions | Gone from Vetra Code | Tickets left Vetra Code | The bridge with `tickets` or `read-only` access |
| `T-42` numbering | Per home project, changed on moves | `TL-42`, never reused | README decision D5 | Legacy refs and the legacy map |
| GitHub sync through Vetra's credentials | The environment's `gh` login or token | ticket-landia's own GitHub connection | Sync runs on the Switchboard | Connect GitHub during [cutover](#cutover) |
| Manual new-ticket drafts | Kept in `vetra:ticket-drafts:v1` | Kept by ticket-landia's new-ticket page | The page moved | Create-with-agent drafts stay in Vetra Code |

## Migration from Vetra Code

### Where it runs

- On the Switchboard that owns the target workspace, as a background job with progress. It needs three things that live only there: the bot signer (only the bot may run import operations), the allocator and the attachment service.
- It starts in one of two ways:
  - From Vetra Code: **Settings → ticket-landia → Move tickets from Vetra Code**. The paired environment exports its ticket data and files as a bundle and uploads it. This works for remote environments too.
  - From ticket-landia: **Settings → Import → Vetra Code**, with a bundle file or, in the local shape, a Vetra state directory (default `~/.vetra-code/userdata`).
- The member who starts it must be a workspace admin, because it creates projects, statuses and labels.
- A dry run reads the input, shows the mapping screen and counts, and writes nothing.

### Input

A bundle holds one environment: its id and label; these `statev2.sqlite` tables: `ticket_statuses`, `tickets`, `ticket_links`, `ticket_link_tombstones`, `ticket_attachments`, `ticket_activity`, `ticket_plans`, `ticket_plan_comments`, `ticket_github_sources`, `ticket_number_counters`, `ticket_number_aliases`, `ticket_counter`; `ticketAutoAdvance` from `settings.json`; the Vetra projects' ids, titles and repository identities; the ids and titles of linked threads; and the files under `<stateDir>/attachments` named in `ticket_attachments`. Left out: `tickets_fts` (the index rebuilds search), `ticket_github_sync_pending` (sync state), and `ticket_drafts` (stays in Vetra Code).

### Mapping

The mapping screen covers containers and statuses:

| Vetra Code | ticket-landia | Rule |
|---|---|---|
| Environment | Workspace | The user picks a new or existing workspace. Several environments may go to one workspace. |
| Vetra project | Project | A project with a matching repository is proposed. Otherwise a new project, with a key suggested from the repository or project name (`^[A-Z][A-Z0-9]{0,9}$`, unique, immutable once set); the user confirms each key. Vetra projects with the same repository go to one project. Tickets with no project go to a project the user picks. |
| Status | Status in each imported project | The `open` default → UNSTARTED (default). Other `open` statuses → BACKLOG if the name contains backlog, icebox, someday or triage, else UNSTARTED. `active` → STARTED, keeping the default. `closed` with `completed` → COMPLETED. `closed` with `not_planned` → CANCELED with NOT_PLANNED. A category left empty gets ticket-landia's default status. Names, order and `collapsedByDefault` are kept. Colors: gray `#6b7280`, blue `#3b82f6`, violet `#8b5cf6`, pink `#ec4899`, red `#ef4444`, orange `#f97316`, amber `#f59e0b`, green `#22c55e`. In an existing project, statuses match by category and name or are added. The user can change any category. |

Records:

| Vetra Code | ticket-landia |
|---|---|
| `tickets.kind` `local` / `github` | `source` NATIVE / GITHUB |
| `title`, `body` | `title`, `description` with file refs rewritten |
| `labels_json` | Labels created by name in the project (gray, no group), then `labelIds` |
| `status_id`, `sort_key` | The mapped `statusId`; `sortKey` regenerated in the same order |
| `number`, `number_scope`, aliases | A new number and legacy refs ([Numbers](#numbers-and-references)) |
| `created_by_json`, `created_at` | `createdBy`, `createdAt`, through the import operation |
| `github_*` and its snapshot | `LINK_ISSUE` against the bound repository; state, author and URL; assignees as GitHub logins |
| `hidden_at` (by the user or by source removal) | `tracking: STOPPED` |
| `ticket_activity` `comment` entries | Internal comments with their original author `Actor` (with `importedKind`) and time |
| Other `ticket_activity` entries | One internal comment per ticket, "Vetra Code history", listing date, actor and change |
| `ticket_links` project | The home project becomes `projectId`; other projects are named in the history comment |
| `ticket_links` thread | THREAD link `vetra/<environmentId>/<threadId>` with URL `vetra://threads/…`, the thread title, state `imported` |
| `ticket_links` pull_request, issue | PULL_REQUEST, ISSUE with key `<host>/<owner>/<repo>#<n>` and the snapshot's title, state and URL |
| Link source `user` / `agent` / `auto` | USER / AGENT / AUTOMATION |
| `ticket_link_tombstones` | `linkTombstones` |
| `ticket_attachments` and files | Bytes uploaded to the attachment service; `Attachment` with name, MIME type, size and time. Every `vetra-attachment://<id>` in descriptions, plan bodies and anchor `source` and `sourceContext` is rewritten to the new ref. A missing file keeps the old text and is reported. |
| `ticket_plans` | A plan with the same number, title, body (refs rewritten), status, review status, revision, creator, updater and times |
| `ticket_plan_comments` | Plan comments with parent, anchor (refs rewritten), body, author, time and resolver |
| `ticket_github_sources` | A `Repository` on the mapped project, using a GitHub connection the user adds first. `syncMode` TWO_WAY when the source was enabled (the user may choose IMPORT), else OFF. Intake status is the UNSTARTED default. |
| `ticketAutoAdvance` | `agentStartedStatusId`, `prOpenedStatusId`, `prMergedStatusId` set to Vetra Code's three target statuses, mapped; all null (off) when auto-advance was off |

Actors:

| Vetra Code actor | ticket-landia `Actor` |
|---|---|
| `user` | HUMAN, the importing member |
| `agent {threadId}` | AGENT for the importing member, with the environment's agent entry when it is paired; label "Vetra Code · <thread title>" |
| `client {sessionId, label}` | AGENT for the importing member, no agent entry; label "<label> (outside agent)" |
| `sync` | BOT, label "GitHub" |
| `automation` | BOT, label "Vetra Code automation" |

The kind in the second column is stored as `importedKind` on the record's `Actor` ([03](03-domain-model.md#shared-types)), because the bot signs the import operations. Every imported comment is internal, so old notes never post to GitHub.

### Numbers and references

- In each target project, imported tickets take new numbers in Vetra Code `created_at` order, after any tickets already there.
- Each ticket's `T-<number>` in its home project becomes a legacy ref (`ADD_LEGACY_REF`) in the mapped project, and each row of `ticket_number_aliases` becomes a legacy ref in the project its scope maps to. Tickets without a project get their legacy refs in the project the user chose. When two environments merge into one project, duplicate refs are kept and resolve as `ambiguous_reference`.
- Plan numbers are kept exactly (P1 and P3 stay P1 and P3), and each ticket's next plan number continues from `next_plan_number`. So `T-42/P3` and the new `TL-7/P3` name the same plan.
- The importer returns a legacy map to Vetra Code: every old ticket id, plan id and ref with its new id and ref.
- The importer warns when a project key is `T`, because a real key wins over legacy refs.

### Idempotency and re-runs

- The Switchboard keeps `vetra_import_ledger (environment_id, kind, source_id, target_id, source_hash, state, run_id)`. Before creating a document the importer records it as `pending` with the new document id, and records `done` after its operations.
- `IMPORT_TICKET_RECORDS` and `IMPORT_PLAN_RECORDS` are repeatable. Each record carries its Vetra Code source id, and the reducer skips records already present. So a crash in the middle of a ticket resumes on the same document without duplicates, and a re-run appends new comments, plan comments and links to documents imported before.
- A re-run imports what is new since the last run: tickets, comments, plans, plan comments, links and files. A changed field is updated only if nothing but the importer has changed that document in ticket-landia; otherwise it is reported as a conflict and left alone. Deletions in Vetra Code are reported, not applied.

### Verification report

Each run writes a report, shown in the UI and downloadable as Markdown:

- counts per entity in Vetra Code and in ticket-landia (statuses, labels, tickets, comments, links, tombstones, files and bytes, plans, plan comments, repositories, legacy refs), with differences highlighted;
- every mapping decision: environment, projects and keys, statuses;
- per ticket: title, description hash after ref rewriting, mapped status, comment count and plan count; per plan: body hash, revision, review status and comment count;
- anchors: every plan comment located on the imported body, listing any that went from current to moved or outdated;
- warnings: missing files, extra project links, ambiguous legacy refs, threads without titles, unbound GitHub repositories, renamed labels.

A run with no count differences and no ticket or plan mismatches is marked **Verified**.

### Cutover

1. Update Vetra Code to the release with the ticket-landia client. Its own tickets keep working.
2. Install ticket-landia, sign in, create the workspace, and connect GitHub if any environment synced repositories.
3. Pair each Vetra Code environment and map its projects ([Pairing](#pairing)).
4. Do a dry run, adjust the mapping, run the import, and read the report.
5. In Vetra Code, turn on **Use ticket-landia**. Vetra Code's ticket tables become read-only, its ticket UI and `t3_ticket_*` tools give way to the ticket-landia ones, and a final re-run imports anything written since step 4.
6. Check that the report says **Verified**, and spot-check a few tickets and plans.
7. After 14 days, or when the user confirms sooner, Vetra Code backs up and drops its ticket tables and files. Until then, **Switch back** restores Vetra Code's tickets; changes made in ticket-landia after the switch don't go back.

## Acceptance criteria

1. For each row of the [parity table](#parity-with-vetra-codes-tools), a contract test runs a Vetra Code scenario against the old and the new tool and gets the same outcome, apart from the listed changes.
2. An agent in a Vetra Code thread calls `tl_ticket_create` without a project. The ticket lands in the mapped project with a THREAD link, and its activity shows "Vetra Code on <host> (for <member>)" with the thread title.
3. Every agent write in the operation history has `signer.user.address` = the member and `signer.app.key` = the agent's `did:key`. None is signed by the Switchboard key.
4. Neither client shows a model `tl_commit`, the integration tools or the signing `_meta`.
5. A `read-only` session lists no write tools, and a write call returns `denied: access_level`. A guest's agent can comment, and its `tl_ticket_update` returns `denied: role`.
6. An agent moving a GitHub ticket to Done gets `denied: github_closed_line`; moving it to In Review succeeds.
7. `tl_plan_update` with an old revision and a body change returns `stale_revision` with expected and actual revisions and changes nothing.
8. Sending a message with a `#TL-42` chip links the thread and moves a Todo ticket to In Progress once. After a person moves it back to Todo, another message doesn't move it.
9. After **Revoke**, the agent's next call fails with `denied: revoked`, its sync pushes are refused, and its past operations still show its name.
10. **Start in Vetra Code → Ask agent to plan** opens an unsent draft thread in the mapped project with the ticket chip and the plan instruction.
11. With ticket-landia stopped, `tl_*` tools return `unavailable`, sending a message isn't blocked, and the queued thread links apply once it is back.
12. Importing a fixture environment with statuses, native and GitHub tickets, aliases, tombstones, files, and plans with anchored and resolved comments ends with a **Verified** report. A second run creates nothing.
13. After import, `T-42` and `T-42/P3` resolve to the imported ticket and plan, old chips in existing threads open them, and every plan comment that was current in Vetra Code is current in ticket-landia.
14. No imported comment appears on GitHub.

## Later

- MCP clients that can only speak HTTP and can't run the bridge (OAuth sign-in with keys held elsewhere).
- Agents with their own Renown address and role.
- A per-project switch that lets agents close and reopen GitHub tickets.
- Live thread status pushed over a subscription.
- Embedding ticket-landia in Vetra Code's web build.
- A relay so a remote Vetra Code environment can reach a laptop-local workspace.
- Agents archiving tickets and creating labels.
- Plans in `tl_search`.
