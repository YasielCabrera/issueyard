# Agent API

Agents read and change tickets and plans through a domain MCP server on the Switchboard that owns the workspace. Any MCP client can use it: a project adds the `ticket-landia-mcp` bridge to its MCP configuration, and the agents that work in that project get the `tl_*` tools. ticket-landia knows nothing about the application an agent runs in. This spec defines the server and its tools, the bridge, how agents are identified, and the limits on agents.

## Summary

- The `tl_*` tools at `/api/ticket-landia/mcp` cover discovery, search, tickets, comments, relations, links, the agent field, plans, plan history and attachments.
- Each agent has its own `did:key`, delegated by a member. Every write is a typed operation that the agent's client signs. The Switchboard never signs for an agent.
- The client that holds the key is the `ticket-landia-mcp` bridge, a stdio MCP server that any MCP client starts. It hides the signing step from the model.
- A project connects by naming the bridge in its MCP configuration, with the workspace and, optionally, a default project ([The bridge](#the-bridge)).
- Agents can't close or reopen GitHub-linked tickets. An agent reaches GitHub at all only when its pairing turned on "may post to GitHub": comments, publishing, and edits to the synced fields of a tracked two-way ticket (D14, D23).
- ticket-landia has no hooks for a particular client: no hidden host tools, no thread links, no deep links into another application and no embed mode (D24). An agent marks its own work with `tl_ticket_set_agent` and links its pull requests with `tl_ticket_link`.
- The server, the agent client and the bridge are built in this repository in M4.
- The `cycle` and `initiative` parameters of the tools ship in M5 with planning; guest and hosted behavior ships in M8 ([README](README.md#build-order)).

## MCP server

### Transport

- MCP Streamable HTTP at `/api/ticket-landia/mcp`, mounted with `module.http.nodeRoute` from the `agent-gateway` processor factory on the Switchboard that owns the workspace drive ([architecture](02-architecture.md#side-effects)), because a route on a subgraph has no write client. `nodeRoute` writes its own response, so the 1 MiB buffered-body cap doesn't apply. The route has a fixed path, so the factory's outer function registers it once per process, and no per-drive instance disposes it ([02](02-architecture.md#processor-instances)). Local: `http://127.0.0.1:<port>/api/ticket-landia/mcp`, where the port is pinned in the desktop host (`runner.port` with `strictPort`; `TICKET_LANDIA_SWITCHBOARD_PORT` overrides it on one machine, [15](15-deployment-and-operations.md#the-pinned-port)) so the URL an agent was paired with survives restarts ([Pairing](#pairing)). Hosted: `https://<host>/api/ticket-landia/mcp`. The URL is always the workspace owner's: the member pairs against it, and `tl_workspace_get` returns it. A device's replica Switchboard serves no MCP route ([02](02-architecture.md#deployment-shapes)).
- The stock Switchboard `/mcp` stays for developers. Agents don't use it: it signs writes as the Switchboard and has no domain operations.
- One session serves one workspace for one agent key. The bearer token selects the workspace.
- **Reads.** Lists, search and counts query the index tables with the caller's read filter ([read path](02-architecture.md#read-path)). Reading one ticket or plan loads the document from the owning reactor, so it includes changes the index hasn't processed yet. Activity and reverse relations come from the index.
- **Writes** are typed operations on ticket and plan documents, signed by the agent key ([Signing writes](#signing-writes)). They pass the same checks as writes from Connect: the in-document grants, which a release in trusted-team mode doesn't enforce ([04](04-identity-and-access.md#trusted-team-mode)), plus the route's own checks in [Limits on agents](#limits-on-agents), which run in every mode.
- The route runs on the owning Switchboard, so a reducer error such as `StaleRevision` comes back in the same call. An agent's write can still fail later if an offline member's edit with an earlier timestamp syncs after it ([plans](07-plans.md#edits-that-lose-after-sync)).

### Signing writes

The Switchboard can't sign as the agent, and a model can't sign at all. So every write takes two steps. The bridge runs both, and the model sees one tool call:

1. The bridge forwards the model's call, adding a fresh `revisionId` when the call changes a ticket description or plan content (reducers never create revision ids). The route validates the input and the caller's permissions, resolves references, checks revisions against current state, and builds a batch: headers for new documents, then operations with their ids and timestamps. It returns no content, only `_meta["ticket-landia/sign"] = {prepareId, expiresAt, items}`. A batch expires after 60 seconds; `prepareId` is 128 bits and bound to the session key.
2. The bridge signs each item with the agent key, in the format Connect's Renown signer uses, and calls `tl_commit {prepareId, items}`.
3. The route checks that the items equal the prepared ones apart from their signatures, that the signer's app key is the session's key, and that the batch hasn't expired. It submits the items as pre-signed actions (Q7: the docs document only Switchboard-signed submission), waits for the reducers, and returns the original tool's result or error. A second `tl_commit` with the same `prepareId` returns the first result.
4. A batch isn't a transaction: each item commits on its own, and a reducer error such as `StaleRevision` on one item doesn't undo earlier items. Route validation catches input errors before anything is submitted, not reducer errors. So the result of every write tool lists what applied and what failed ([Results](#results)), and each `tl_*` write sends the fewest operations that express the change, one when it can.

The Switchboard could hold agent keys and skip step 2, but then a hosted Switchboard could sign as any member's agent and attribution would prove nothing. Keeping keys with the agent is what [identity](04-identity-and-access.md#agent-identities) decided.

#### If agents can't sign their writes

[Q7](13-open-questions.md#powerhouse-behavior-to-verify) asks whether a route can submit an action signed by a key other than the Switchboard's. If it can't, this variant is built instead of steps 1 to 4. It is decided before M4 starts, and only one of the two is ever built.

**Model.** `Actor` gains two fields ([03](03-domain-model.md#schema-evolution-and-document-growth)):

```graphql
type Actor {
  # ...the fields of 03, and:
  agentId: OID                  # the agent that caused the operation
  onBehalfOf: EthereumAddress   # the member that agent acts for
}
```

Every operation an agent can cause takes the bot-only inputs `agentId?` and `onBehalfOf?`:

| Document | Operations |
|---|---|
| Ticket | `INIT_TICKET`, `SET_TITLE`, `SET_DESCRIPTION`, `SET_STATUS`, `SET_PRIORITY`, `ADD_ASSIGNEE`, `REMOVE_ASSIGNEE`, `SET_AGENT`, `CLEAR_AGENT`, `ADD_LABEL`, `REMOVE_LABEL`, `SET_ESTIMATE`, `SET_DATES`, `SET_CYCLE`, `SET_INITIATIVE`, `SET_PARENT`, `ADD_RELATION`, `REMOVE_RELATION`, `MOVE_TO_PROJECT`, `ADD_COMMENT`, `EDIT_COMMENT`, `ADD_LINK`, `REMOVE_LINK`, `ADD_ATTACHMENT`, `REMOVE_ATTACHMENT`, `REQUEST_PUBLISH` |
| Plan | `INIT_PLAN`, `UPDATE_PLAN`, `ADD_PLAN_COMMENT`, `REOPEN_PLAN_COMMENT` |

That is every operation a `tl_*` tool dispatches. `SET_AGENT` already has an `agentId`, the agent being assigned to the ticket, so on that one operation the acting agent goes in `actorAgentId`. An operation that stores an `Actor` (`createdBy`, `updatedBy`, a comment's `author`, a link's `addedBy`, `resolvedBy`) copies the two inputs into it, next to the signer's address and app key, which are the bot's. For an operation that stores no actor, the index reads the two inputs from the operation.

**The route**, for one write call:

1. Check the bearer token, the access level, the member's role and the [limits](#limits-on-agents), and validate the input, as in step 1 above.
2. Write the `agent_calls` row with the call id, the agent id, the tool and the ids of the operations about to be dispatched.
3. Dispatch the operations through the write client, which signs them as the bot, with `agentId` set to the session's agent and `onBehalfOf` to that agent's `onBehalfOf`. A model can't set either input: the route fills them from the session.
4. github-sync skips bot-signed ticket operations ([08](08-github-sync.md#push-queue)), so the route calls `enqueuePush(ticketId)` after an operation that touches a synced field, a non-internal comment or a publish request of a tracked ticket. The route's "may post to GitHub" check has already run, and it is the only one, because github-sync's second check reads the signer ([08](08-github-sync.md#agents-and-github)).
5. Return the tool's result. There is no prepare step, no `tl_commit` and no signing `_meta`.

**Consumers.**

- `ActorKind` is `AGENT` when a bot-signed operation carries an `agentId` that names an entry of `workspace.agents`. The two inputs on an operation the bot didn't sign are ignored, and the operation counts as forged ([14 §4](14-security.md#4-authorization-invariants)).
- Author rules compare `onBehalfOf`. Wherever a rule asks whether a person is the author or the creator (editing and deleting a comment, deleting a plan comment, deleting a ticket as its creator, auto-watch on creation, the notifier's "your ticket" and "your plan" rules, the "created by me" filter), the person is `actor.onBehalfOf` when it is set and `actor.address` otherwise. A member can therefore still edit and delete what their agent wrote.
- `tl_comment_edit` is checked by the route: the comment's `author.agentId` must be the session's agent.
- Whether a PR link closes its ticket comes from `Link.closing`, which the route sets to true on the links it adds. No rule reads the signer of the operation that added a link.
- Revoking an agent stops its sessions at the route. There are no sync pushes of its own to refuse.

**What stays.** The bearer token is still a JWT the bridge signs with the agent's `did:key`, so the route knows which agent calls, and pairing still needs the member's delegation ([Pairing](#pairing)). The member's role still caps the agent, because the route checks it. `agent_calls` is the audit trail that ties each bot-signed operation to a call.

**What it costs.** Attribution rests on the route and on the bot's key, not on a signature the agent made. A hosted Switchboard could then write as any member's agent, which the signed design rules out.

**Acceptance criteria that change.** Of the [criteria](#acceptance-criteria) below:

| Criterion | In this variant |
|---|---|
| 3 (signers) | "Every agent write is signed by the Switchboard key, carries the session's `agentId` and its member as `onBehalfOf`, and has an `agent_calls` row that names its operation id. An operation that carries `agentId` and isn't bot-signed is ignored as forged." |
| 4 (`tl_commit`, signing `_meta`) | Doesn't apply: `tl_commit` and the `_meta` don't exist. |
| 20 (revoke) | Without "its sync pushes are refused": an agent key signs no operation. |
| New | "A member edits and deletes a comment their agent wrote; another member can't." |
| [08](08-github-sync.md#acceptance-criteria) criterion 42 | Doesn't apply, for the same reason as 20. Criterion 41 is then the only check of the GitHub switch. |

The others hold unchanged, including the delegation at pairing (16) and `applied` and `failed` (11).

### The bridge

`ticket-landia-mcp` is a stdio MCP server that runs on the machine where the agent runs (`npx ticket-landia-mcp`). Any MCP client can start it: Claude Code, Codex, Cursor, Vetra Code. It keeps the agent key in the OS keychain, or in `~/.config/ticket-landia/agents/<workspace>.json` with mode 0600 where there is no keychain.

It is built on `@ticket-landia/agent-client`, a library in this repository that handles pairing, key storage, bearer tokens, signing, the commit step, `tools/list` passthrough and uploads of local files. Nothing else uses the library in v1.

| Command | What it does |
|---|---|
| `ticket-landia-mcp pair <server URL> [--workspace <slug>]` | Runs [pairing](#pairing) for one workspace and stores the key |
| `ticket-landia-mcp serve [--workspace <slug>] [--project <key>] [--label <text>]` | Serves MCP over stdio for one paired workspace. `--workspace` is required when the machine is paired with several. `--project` and `--label` fill the [call context](#project-context). |

A project connects by naming the bridge in its MCP configuration, in the form its MCP client reads. For a client that reads `.mcp.json`:

```json
{
  "mcpServers": {
    "ticket-landia": {
      "command": "npx",
      "args": ["-y", "ticket-landia-mcp", "serve", "--workspace", "acme", "--project", "TL"]
    }
  }
}
```

The file holds no secret, so it can be committed. The key stays on the machine, and each person who works in the project pairs their own machine once per workspace. Two projects on one machine that use the same workspace share that machine's agent key and differ only in `--project`.

### Sessions and access levels

- The bearer is a JWT the bridge mints with the agent's `did:key` in Renown's bearer format. It is valid for 1 hour and the bridge renews it. It carries `aud` (the Switchboard URL and workspace id) and `jti`, and the route keeps a replay cache for the token lifetime ([14 §5](14-security.md#5-identity-agents-and-devices)).
- The route accepts it when the signature is valid, the key is in `workspace.agents` with no `revokedAt` and not past its expiry, Renown holds a credential delegating the key to `onBehalfOf`, and `onBehalfOf` is still a member. The delegation is required in every workspace, a solo one included, and in trusted-team mode too. No mode accepts a key that was only registered (D13).
- What the session may do is the intersection of the member's role and the agent's access level:

| Access level | Tools listed |
|---|---|
| `read-only` (`AgentAccess.READ_ONLY`) | Discovery, ticket and plan reads, search, plan history |
| `tickets` (`AgentAccess.TICKETS`, default) | All tools |

A guest's agent can only comment; guests arrive in M8 and don't exist in trusted-team mode ([04](04-identity-and-access.md#trusted-team-mode)). A read-only session doesn't list write tools. There is no admin level in v1, because no tool changes project configuration.

### Project context

Ticket keys are unique in a workspace, so `TL-42` never needs context. Context matters only for creating tickets and for lists without a project. The project comes from the first of:

1. the `project` parameter;
2. the per-call context the bridge sends in `_meta["ticket-landia/context"].project`, taken from `--project`;
3. the agent's default project, chosen at pairing;
4. the workspace's `settings.defaultProjectId`.

With none of these, `tl_ticket_create` fails with `project_required` and lists the projects, and `tl_ticket_list` covers all projects. With one, `tl_ticket_list` covers that project unless `project` is `*`.

The context object is `{project?, label?}`. The bridge sets it from its flags; the model never does. `label` (at most 80 characters, from `--label`) becomes the `actorLabel` of the comments, plans and plan comments the session writes. The route treats the context as a hint from an authenticated key: it picks defaults and display labels, never permissions.

### References

| Parameter | Accepts |
|---|---|
| `ticket` | `TL-42`; a provisional key `TL-·k3f9`; `acme/api#123` (the ticket linked to that issue, case-insensitive); a document id |
| `plan` | `TL-42/P1`; `acme/api#123/P1`; a provisional plan ref; a plan document id |
| `project` | Key (`TL`), exact name or document id; `*` in lists |
| `status` | Status id; status name in the ticket's project, case-insensitive; or a category (`backlog`, `unstarted`, `started`, `completed`, `canceled`) |
| Labels | Names in the ticket's project, case-insensitive |
| `cycle` (M5) | A cycle id; or a cycle name in the ticket's project, case-insensitive, only when exactly one cycle has it (several fail with `ambiguous_reference`); `current` in lists |
| `initiative` (M5) | An initiative id |
| Members | `me` (the member the agent acts for), an address, a GitHub login, or a display name that matches exactly one member |

A category in a filter means all its statuses. In a write it means the category's default status.

A provisional key matches by the document id fragment within its project; no match is `not_found` and several are `ambiguous_reference`.

### Tools

Writes return the updated summary, so agents don't need a follow-up read. The `description` strings follow [17](17-engineering-conventions.md#mcp-tool-descriptions).

**The contract is a file.** `packages/agent-client/src/tools.json` holds, for every tool below, its name, description, annotations (`readOnlyHint`, `idempotentHint`, `destructiveHint`) and the JSON Schemas of its input and its output. It is committed before any tool is coded, as an [M4 entry task](#m4-entry-tasks). The server validates every call and every result against it and lists its tools from it, filtered by the agent's access level. The bridge lists what the server lists, minus `tl_commit` and `tl_attachment_upload`, and caches the answer; when the server is unreachable it answers `tools/list` from the cache, or from its own copy of `tools.json` filtered by the access level it stored at pairing. The tables below are the file's summary: where a table and the file disagree, the table is fixed first and the file follows.

**Milestones.** The tools ship in M4. The `cycle` and `initiative` parameters, in filters and in writes, and the cycles in `tl_project_get` ship in M5 with [planning](09-planning.md); an M4 server doesn't list them in its schemas, so a call that sends one fails with `invalid_input`.

#### Discovery

| Tool | Parameters | Behavior |
|---|---|---|
| `tl_workspace_get` | none | Workspace name, slug and URL; the caller (member name and address, agent label, access level, role); context and default project; the projects the caller can see (key, name, archived). |
| `tl_project_get` | `project?` | Statuses in order (id, name, category, default, close reason), labels (name, color, group), current and upcoming cycles, members (name, address, GitHub login), repositories (owner/name, sync mode), and automation targets. |
| `tl_search` | `query` (1–200 characters, [14 §9](14-security.md#9-api-limits)), `project?`, `kinds?` (`ticket`, `plan`; default `["ticket"]`), `limit?` (≤50, default 10, applied per kind) | Returns `{tickets, plans}`. Tickets: ranked full-text search over key, title, description, comments and labels, with a highlighted snippet. Plans: a match on the plan's ref or its title only, from the index's `plans` rows; plan bodies and plan comments aren't searched ([Later](#later)). A query that parses as a reference (`TL-42`, `TL-42/P1`, `acme/api#12`) puts that ticket or plan first, and `TL-42/` lists that ticket's plans. |

#### Tickets

| Tool | Parameters | Behavior |
|---|---|---|
| `tl_ticket_list` | `project?`, `status?`, `assignee?` (or `none`), `agent?` (`me`, `any`, `none`), `labels?` (all must match), `priority?`, `cycle?`, `initiative?`, `parent?`, `source?` (`native`, `github`), `query?` (≤200), `includeArchived?` (false), `limit?` (≤200, default 50), `cursor?` | Most recently updated first. Returns `{tickets, nextCursor, statuses}`; `statuses` is the project's set when one project is in scope. Archived tickets and GitHub tickets with tracking stopped are left out unless `includeArchived`. |
| `tl_ticket_get` | `ticket`, `activityBefore?`, `activityLimit?` (default 20, ≤200), `commentsBefore?`, `commentsLimit?` (default 50, ≤200) | The summary plus description, `descriptionRevision`, `descriptionRevisionId`, relations in both directions, links, attachments with the plans that use them, comment threads (latest page, oldest first), activity (oldest first, with `activityNextBefore` when there is more), and plans. |
| `tl_ticket_create` | `title`, `project?`, `description?`, `status?`, `priority?`, `assignees?`, `labels?`, `estimate?`, `startDate?`, `dueDate?`, `cycle?`, `initiative?`, `parent?`, `links?` (≤100), `attachments?`, `publish?` | Creates a native ticket, in the UNSTARTED default unless `status` is given. Waits up to 2 seconds for the number; if it hasn't arrived, returns the provisional key with `numberPending: true`. `publish` follows [the publish default](#the-publish-default); when it resolves to true, the batch adds `REQUEST_PUBLISH` ([GitHub](08-github-sync.md#publishing-native-tickets)). The result carries `published` and, when false, `publishReason`. |
| `tl_ticket_update` | `ticket`, `expectedRevision?`, `title?`, `description?`, `status?`, `priority?`, `addAssignees?`, `removeAssignees?`, `addLabels?`, `removeLabels?`, `estimate?`, `startDate?`, `dueDate?`, `cycle?`, `initiative?`, `parent?`, `attachments?`, `removeAttachmentIds?` (≤100) | Omitted fields stay; `null` clears estimate, dates, cycle, initiative and parent. `expectedRevision` is the `descriptionRevisionId` that `tl_ticket_get` returned; it is required only with `description` and is checked exactly. The bridge generates the new `revisionId` (`SET_DESCRIPTION` compare-and-set). Other fields are last-writer-wins ([concurrency](02-architecture.md#concurrency)). A status change puts the ticket at the top of its new status, as in [tickets](05-tickets.md#editing). Removing a file a plan uses is refused. On a tracked ticket of a `TWO_WAY` repository, `title`, `description`, labels and assignees need "may post to GitHub" ([Limits on agents](#limits-on-agents)). |
| `tl_ticket_move` | `ticket`, `project`, `status?`, `labels?` | `MOVE_TO_PROJECT` for the ticket and its sub-tickets, parent first, with `parentId` set for children whose parent moves too. The ticket gets a new number in the target project and its old key keeps resolving. Without `status`, status and labels map as in [tickets](05-tickets.md#move-to-another-project); dropped labels are listed in the result. Follows the move rules there, including that tickets can't move into or out of a restricted project in v1 ([03](03-domain-model.md#ticket-ticket-landiaticket)). |
| `tl_ticket_link` | `ticket`, `target`: `{kind: "pull_request", ref}` or `{kind: "pull_request", url}`, `{kind: "issue", ref}` or `{kind: "issue", url}`, `{kind: "branch", repository, name}` or `{kind: "url", url, title?}` | `ADD_LINK` with source AGENT and a placeholder snapshot that sync fills in; a pull request link is added with `closing: true` ([08](08-github-sync.md#links-and-snapshots)). `ref` and `url` take the forms in [Link targets](#link-targets). Linking an existing link succeeds and leaves it unchanged. A matching tombstone is cleared. |
| `tl_ticket_unlink` | `ticket`, `kind`, `key` (normalized, as `tl_ticket_get` returns it, e.g. `github.com/acme/api#12`) | `REMOVE_LINK`, which writes a tombstone so automation won't add the link back. Removing a missing link succeeds. |
| `tl_ticket_relate` | `ticket`, `kind` (`blocks`, `blocked_by`, `relates`, `duplicates`, `duplicate_of`), `target`, `remove?` | Adds or removes a relation. `blocked_by` and `duplicate_of` are stored on the target ticket. |
| `tl_ticket_set_agent` | `ticket`, `working` (boolean), `note?` (≤200) | `SET_AGENT` with the caller's agent id, or `CLEAR_AGENT` when `working` is false. The ticket shows "Claude Code on alice-laptop is working on this", with the agent's label. Filling an empty agent field makes the automation processor move a BACKLOG or UNSTARTED ticket to the project's `agentStartedStatusId` ([05](05-tickets.md#agent-field), P20). An agent calls it with `working: true` when it starts on a ticket and with `false` when it stops. |

#### Comments

| Tool | Parameters | Behavior |
|---|---|---|
| `tl_comment_add` | `ticket`, `body` (≤20,000), `parentCommentId?`, `internal?` (true) | `ADD_COMMENT`. Internal comments never leave ticket-landia. With `internal: false` on a GitHub-linked ticket, the comment syncs to the issue like the member's own ([GitHub](08-github-sync.md#comments-outbound)), which needs "may post to GitHub" ([Limits on agents](#limits-on-agents)). |
| `tl_comment_edit` | `ticket`, `commentId`, `body` | `EDIT_COMMENT`, only on comments this agent key wrote. |

#### Plans

Plan behavior is in [plans](07-plans.md).

| Tool | Parameters | Behavior |
|---|---|---|
| `tl_plan_list` | `ticket` | Plan summaries by number, archived ones included, without bodies. |
| `tl_plan_get` | `plan`, `includeResolved?`, `revision?` | Summary, body, the ticket attachments the body references, and comment threads in document order: `{id, author, body, createdAt, quote?, source?, sourceContext?, location, outdated, resolved, replies}`, where `location` is `current`, `moved` or `outdated`. With `revision`, returns that revision's title and body without comments. `failedWrites` lists the caller's plan operations that failed after sync in the last 24 hours. `plan.revisionId` is the `expectedRevision` for updates. |
| `tl_plan_history` | `plan`, `before?`, `limit?` (default 20, ≤200) | Revisions newest first: number, author, time, title, size change, `restoredFrom`. |
| `tl_plan_create` | `ticket`, `title`, `body?`, `attachments?` | A new Draft plan. Waits up to 2 seconds for the plan number and may return a provisional ref. |
| `tl_plan_update` | `plan`, `expectedRevision` (the `revisionId` from `tl_plan_get`), `title?`, `body?` or `edits?` (≤50), `status?` (`active`, `archived`), `reviewStatus?` (`draft`, `ready`), `resolveCommentIds?` (≤100), `attachments?` | `UPDATE_PLAN` with every rule in [plans](07-plans.md#update_plan-is-a-compare-and-set). `expectedRevision` is checked exactly. The bridge generates `revisionId`. |
| `tl_plan_comment` | `plan`, `body`, `parentCommentId?`, `quote?` | A whole-plan comment, an anchored comment (`quote` is Markdown source copied exactly, occurring once), or a reply. The anchor comes from `anchorFromSourceQuote` on the current body. |
| `tl_plan_reopen_comment` | `plan`, `commentId` | `REOPEN_PLAN_COMMENT`. Reopening an open comment succeeds. |

#### Attachments

| Tool | Parameters | Behavior |
|---|---|---|
| `tl_attachment_upload` | `name`, `mimeType`, `sizeBytes`, `sha256` | Reserves an upload with the Switchboard's attachment service and returns `{ref, uploadUrl, expiresAt}`. |

Write tools take `attachments: [{path, alias?}]`. The bridge reads the file, uploads it and sends `{attachmentRef, name, mimeType, sizeBytes}`; a body may place the file with `attachment-alias://<alias>`, which the bridge rewrites to the stored ref. The bridge reads a `path` only under its working directory or the OS temp directory, and answers `invalid_input` for any other. It hides `tl_attachment_upload` from the model. The Switchboard never reads a path an agent names. Limits are those of [tickets](05-tickets.md#attachments).

#### Protocol tool

| Tool | Parameters | Behavior |
|---|---|---|
| `tl_commit` | `prepareId`, `items` | Step 2 of [Signing writes](#signing-writes). Listed to every `tickets` session; the bridge hides it from models. |

#### Link targets

`tl_ticket_link` takes a pull request or an issue as `ref` or as `url`, never both:

| Field | Form | Example |
|---|---|---|
| `ref` | `<owner>/<repo>#<number>`, on `github.com`. Matched ignoring case. | `acme/api#30` |
| `ref` | `<host>/<owner>/<repo>#<number>`, for another host the workspace has a connection to | `github.acme.dev/acme/api#30` |
| `url` | `https://<host>/<owner>/<repo>/pull/<number>` for a pull request, `https://<host>/<owner>/<repo>/issues/<number>` for an issue. Query, fragment and trailing path are dropped. | `https://github.com/acme/api/pull/30` |

Both become the link's normalized `key`, `<host>/<owner>/<repo>#<number>` in lower case, which is what `tl_ticket_get` returns and `tl_ticket_unlink` takes. A `ref` or `url` in another form fails with `invalid_input`. A URL whose path says `pull` with `kind: "issue"`, or the reverse, fails the same way. The route doesn't call GitHub to check that the target exists. `{kind: "url"}` takes any `https` or `http` URL of at most 2,000 characters and stores it as its own key.

#### The publish default

`tl_ticket_create` decides `publish` in this order:

1. The project has no default repository, or that repository isn't `TWO_WAY`: the ticket isn't published. An explicit `publish: true` fails with `invalid_input`.
2. The agent may post to GitHub: `publish` defaults to the repository's `publishNewTickets`, and an explicit value wins.
3. The agent may not post to GitHub (the switch is off, D14):
   - `publish` omitted: it resolves to `false`. The ticket is created and the result says `published: false, publishReason: "github_posting"`, so the agent can tell the user why the ticket isn't on GitHub.
   - `publish: false`: the same, with no reason.
   - `publish: true`: the call fails with `denied: github_posting`, and no ticket is created.

Only the explicit request is an error. A default the agent never asked for must not make ticket creation fail.

### Results

Every write tool returns its summary plus two lists, `applied` and `failed`, because one call can dispatch several operations and they commit one by one ([Signing writes](#signing-writes)):

```text
applied: [{ operation, documentId }]
failed:  [{ operation, documentId, code, message }]     # code from the error table below
```

- Every operation applied: `failed` is empty.
- Some applied: the result is not an error (`isError: false`). The summary shows the state after the operations that applied, and `failed` says what to retry.
- None applied: the result is an error with the code of the first failure, and `details.failed` holds the list.

This holds for every write tool, including the ones that usually send one operation. Read tools have neither list.

A ticket summary is `{id, ref, numberPending, url, project {key, name}, title, status {id, name, category}, priority, assignees [{name, address?, githubLogin?}], agent {label, note, since}?, labels, estimate, startDate, dueDate, cycle?, initiative?, parent?, source, github {repository, number, state, url}?, archived, descriptionRevision, descriptionRevisionId, plans [{ref, title, reviewStatus, status, revision, openCommentCount}], commentCount, linkCount, createdAt, createdBy, updatedAt}`. A plan summary is `{id, ref, numberPending, url, ticket {id, ref}, title, status, reviewStatus, revision, revisionId, openCommentCount, createdBy, updatedBy, updatedAt}`. Actors render as text, for example "Claude Code on alice-laptop (for Alice)". Text written by outside authors (GitHub users, members other than the caller's human) is marked with its origin so the agent treats it as data ([14 §5](14-security.md#5-identity-agents-and-devices)). Results go in `structuredContent`, with a short text copy for clients that only read text.

### Errors

Errors are tool results with `isError: true` and `structuredContent: {code, message, details}`. Each message tells the agent what to do next.

| Code | When | Details |
|---|---|---|
| `not_found` | A ticket, plan, comment, label, status, cycle, initiative, member or project the caller can't see. A restricted project looks the same as a missing one. | `{kind, ref}`; `provisional: true` for an unmatched provisional key |
| `ambiguous_reference` | A provisional or name reference matches several | `{candidates: [{ref, title}]}` |
| `project_required` | A create with no project context | `{projects}` |
| `invalid_input` | Schema errors; unknown label names (the project's labels are listed); `body` with `edits`; an edit or a quote matching zero or several places; a reply with a quote; an attachment `path` outside the directories the bridge reads | `{field, index?, matches?}` |
| `stale_revision` | A description or plan content change, or Draft → Ready, against an old revision | `{expected, actual}`; for a plan: "The plan changed since you read it. Read it again with tl_plan_get and reapply your change." |
| `denied` | Access level, role, the closed line, an archived plan, an archived ticket (comments excepted) or a ticket of an archived project ([05](05-tickets.md#archive-and-restore)), a revoked or expired key, editing someone else's comment, removing a file a plan uses, the title or description of a tracked ticket of an `IMPORT` repository, which nobody edits ([08](08-github-sync.md#sync-modes)), and, without the pairing switch, anything that would reach GitHub: a non-internal comment, `publish: true`, or an edit to a synced field of a tracked `TWO_WAY` ticket | `{reason}`: `access_level`, `role`, `github_closed_line`, `archived`, `revoked`, `expired`, `not_author`, `used_by_plan`, `import_read_only`, `github_posting` (with `fields` for an edit) |
| `rate_limited` | A call over a limit of [Rate limits](#rate-limits) | `{retryAfter}` in seconds, and `bucket`: `writes` or `search` |
| `prepare_expired` | `tl_commit` after 60 seconds, for a batch that was never committed. A committed batch's result is kept 10 minutes, and a repeated `tl_commit` gets that result, so a late retry never writes twice | The bridge retries the original call once |
| `unavailable` | The Switchboard doesn't own this workspace, is starting or stopping, or the index is more than 30 seconds behind for a list. The bridge also answers it when it can't reach the Switchboard. | `{retryAfter}` |

### Rate limits

The route counts calls per session and answers `rate_limited` with `retryAfter` when a bucket is full ([14 §9](14-security.md#9-api-limits)):

| Bucket | Calls | Limit |
|---|---|---|
| `writes` | Every write tool, counted when the call arrives. `tl_commit` isn't counted, so a signed write costs one | 60 per minute per session |
| `search` | `tl_search`, and `tl_ticket_list` with `query` | 60 per minute per address, shared with `searchTickets` in Connect |

Reads other than search have no bucket; the index's 5-second statement timeout bounds them.

### Limits on agents

- **GitHub closed line.** An agent can't move a GitHub-linked ticket into or out of a COMPLETED or CANCELED status; the route returns `denied: github_closed_line`. There are two reasons. Closing or reopening an issue notifies everyone subscribed on GitHub and is visible outside the workspace, and agents tend to call work done before a person has checked it. And merged pull requests already close tickets through [GitHub automation](08-github-sync.md), so agents rarely need to. Agents can still move these tickets among BACKLOG, UNSTARTED and STARTED statuses, and edit them and comment within the next rule. Native tickets have no such limit.
- No deletes of tickets, plans or comments. Agents may edit their own comments.
- **Reaching GitHub.** Each agent has one switch, "may post to GitHub" (`AgentEntry.mayPostToGitHub`, set at pairing, default off; D14 and D23). It gates everything an agent could make visible on GitHub. With the switch off:

  | Call | Result |
  |---|---|
  | `tl_comment_add` with `internal: false` on a tracked ticket of a `TWO_WAY` repository | `denied: github_posting` |
  | `tl_ticket_create` with `publish: true` | `denied: github_posting`; without `publish` the ticket is created unpublished ([the publish default](#the-publish-default)) |
  | `tl_ticket_update` that changes the title, the description, labels or assignees of a tracked ticket of a `TWO_WAY` repository | `denied: github_posting`, with `fields` naming the synced fields in the call. Nothing in the call is written, including its other fields. |
  | The same edits on a native ticket or on a tracked ticket of an `OFF` repository; labels and assignees on a tracked ticket of an `IMPORT` repository; internal comments anywhere; priority, estimate, dates, parent, relations, links and the agent field on any ticket | Allowed. None of them reaches GitHub. |
  | The title or description of a tracked ticket of an `IMPORT` repository | `denied: import_read_only`, whatever the switch says. They are read-only for people too, because the next change on GitHub overwrites them ([08](08-github-sync.md#sync-modes)). |
  | A status move among BACKLOG, UNSTARTED and STARTED statuses of a tracked ticket | Allowed. It sends nothing to GitHub. |

  The fifth synced field is the issue's state. A status move across the closed line is refused for every agent by the rule above, whatever the switch says. Two automations can still cross that line on the back of an agent's operation: the merge move after an agent links an already-merged pull request, and the sub-ticket rules after an agent closes a native parent. The ticket moves, and the change to the issue is held until a member sends it ([08](08-github-sync.md#agents-and-github), D29), so linking and closing native tickets stay allowed and reach GitHub only through a person. Issue bodies and comments written by outsiders reach the agent as data, so this switch is what keeps a steered agent from writing to GitHub as the member ([14 §5](14-security.md#5-identity-agents-and-devices)). The route's check is the main one; github-sync repeats it for operations an agent's key signed ([08](08-github-sync.md#agents-and-github)).
- No project configuration: statuses, labels, members, repositories, automation. No cycle or initiative management: agents set a ticket's cycle and initiative but don't create, edit or transfer cycles or initiatives. Unknown label names fail rather than create labels.
- Agents add and remove links but never rewrite a link's snapshot. github-sync keeps the snapshot of a pull request or issue link current when a workspace connection can read its repository ([who updates a PR snapshot](08-github-sync.md#links-and-snapshots)).
- The route enforces these limits, and agent keys are meant to write only through it. They are not a boundary against a client that misuses its key; such a client can still act only within its member's role. Two limits are checked again downstream for operations an agent's key signed: github-sync pushes nothing for an agent that is `READ_ONLY` or may not post to GitHub ([08](08-github-sync.md#agents-and-github)).
- Calls are rate-limited ([Rate limits](#rate-limits)).

## Identity and attribution

### Pairing

A machine authorizes once per workspace, following [identity](04-identity-and-access.md#agent-identities):

1. In ticket-landia, a member opens **Settings → Agents → Authorize agent**, enters a label ("Claude Code on alice-laptop"), picks an access level and optionally a default project. The member also chooses whether the agent may post to GitHub (default off, P26). Connect calls `POST /api/ticket-landia/agents/pairings` with the member's Renown bearer token. The Switchboard stores a pending pairing in `agent_pairings` and answers `{pairingId, code, expiresAt}`. Connect shows the code, 10 characters from a 32-symbol alphabet (single use, valid 10 minutes; a member creates at most 20 pairings per hour), and the command to run: `npx ticket-landia-mcp pair <server URL> --workspace <slug>`.
2. On the machine where the agent runs, the member runs that command and types the code when the bridge asks for it. The bridge shows the server URL and accepts `https` or `127.0.0.1` only. It generates a P-256 `did:key`, stores the private key ([The bridge](#the-bridge)), prints the key's fingerprint (the last 8 characters of the `did:key`), and calls `POST /api/ticket-landia/agents/pair {code, did, client: "ticket-landia-mcp", clientVersion}`, which answers `{pairingId}`.
3. While the dialog is open, Connect polls `GET /api/ticket-landia/agents/pairings/<pairingId>` with the member's token, which only the member who made the pairing may read: `{status: waiting | requested | approved | rejected | expired, fingerprint?, client?, clientVersion?}`. Once the bridge has called `pair`, the status is `requested` and ticket-landia shows the request with the same fingerprint, which the member matches against the bridge's before approving: "Claude Code on alice-laptop (…a1b2) wants to act for you in Acme." **Reject** calls `POST /api/ticket-landia/agents/pairings/<pairingId>/reject`, and the bridge's poll then answers `rejected`. **Approve** has the member sign a Renown credential that delegates that `did:key` to their address, the same authorization `ph login` asks for when it delegates the CLI's key; the Q8 spike records the Renown URL Connect opens for it. ticket-landia requests 90 days. If Renown caps delegations at 7 days ([open question Q8](13-open-questions.md#powerhouse-behavior-to-verify)), the delegation is renewed weekly ([Expiry and revocation](#expiry-and-revocation)). Pairing always needs this delegation, in a solo workspace too, so it always needs a connection to Renown: a desktop that is offline shows "Authorizing an agent needs a connection" and keeps the pending pairing until its code expires.
4. Connect calls the `approveAgent {workspaceId, pairingId, fingerprint}` mutation ([18](18-index-api.md#administrative-mutations)). It checks that the caller made the pairing, that the fingerprint matches the key (`FINGERPRINT_MISMATCH`; five wrong fingerprints lock the pairing), and that Renown holds the delegation (`DELEGATION_MISSING` otherwise). Then it dispatches `REGISTER_AGENT` with the label, key, member, access level, the GitHub switch and the default project, and marks the pairing used. No key is registered without the delegation.
5. The bridge polls `GET /api/ticket-landia/agents/pair/<pairingId>` and receives `{status: pending | approved | rejected | expired}` and, once approved, the agent id, its access level, the workspace's name and slug, and its projects.
6. The bridge stores the connection (server URL, workspace, agent id, key reference) and prints the MCP configuration for a project ([The bridge](#the-bridge)).

One machine may pair with several workspaces, with one key each. Several machines may pair with one workspace, each with its own key, and their agents share one board.

**The two endpoints the bridge calls before it has a key the Switchboard knows** take no bearer token: `POST …/agents/pair` and `GET …/agents/pair/<pairingId>`. The code (50 bits, single use, 10 minutes) guards the first and the pairing id (128 bits) the second. A wrong code names no pairing, so wrong codes are counted per source IP address, 20 per hour, and answered `429` beyond that; and neither returns anything about the workspace before the member approves. Whether package routes stay reachable for unauthenticated callers under `REQUIRE_AUTHENTICATED_CALLER` is [Q34](13-open-questions.md#powerhouse-behavior-to-verify). If they don't, the exempt list gains two exact paths, and because that list matches whole paths, the pairing id moves into a request body: the poll becomes `POST /api/ticket-landia/agents/pair/status {pairingId}` ([14 §2](14-security.md#2-network-exposure)). Every other route of this spec needs a bearer token: the member's Renown token for `…/agents/pairings`, the agent's JWT for `/api/ticket-landia/mcp`.

**The paired URL must keep working.** The bridge stores the server URL it paired with and calls it for every tool. On a desktop that URL is `http://127.0.0.1:<port>`, and a Switchboard that finds its default port busy would move to the next free one, which silently breaks every paired agent. The desktop host therefore pins the port to `TICKET_LANDIA_SWITCHBOARD_PORT` ([02](02-architecture.md#hosts)). A hosted workspace is paired with its public URL. After a workspace moves to a cloud home, its agents are paired again against the new owner ([02](02-architecture.md#moving-a-workspace-to-a-cloud-home)).

### Attribution

Every write is signed by the key of the machine it came from, so it shows as the agent's label and its member: "Claude Code on alice-laptop (for Alice)". Two more records say which session wrote it:

- **`Actor.label`** on the comments, plans and plan comments a session writes, when the bridge was started with `--label` ([Project context](#project-context)). It renders as secondary text beside the author and never replaces the agent's name.
- **`agent_calls`**, a Switchboard table of call id, agent id, tool, label, operation ids and time. The activity timeline joins it, and it is the audit log of agent calls.

### Expiry and revocation

- **Settings → Agents** lists each agent's label, member, access level, last call and credential expiry. From 7 days before expiry the row shows **Renew**, which repeats the approval of [pairing](#pairing) for the same key: Connect opens a pairing for the agent (`POST …/agents/pairings` with its `agentId`), the member signs a new delegation, and `approveAgent` dispatches `UPDATE_AGENT` with the new expiry ([18](18-index-api.md#administrative-mutations)). The bridge needs no change. With 7-day delegations ([Q8](13-open-questions.md#powerhouse-behavior-to-verify)) that is a weekly renewal. A call with an expired delegation fails with `denied: expired`, and its message says where to renew.
- The member who authorized an agent, or an admin, can **Revoke** it. Removing a member revokes their agents.
- `REVOKE_AGENT` sets `revokedAt`. The Switchboard calls `subgraph.credentials.invalidateCredential(address, chainId, appDid)`, refuses the key's bearer tokens on the MCP, GraphQL and sync routes, and drops its prepared batches. Other replicas keep their credential cache until it expires, so the Switchboard checks expiry and revocation itself as well.
- Past operations keep their attribution and show "· revoked" after the agent's name.

## M4 entry tasks

Before any tool code is written, these are committed to this repository:

1. **`tools.json`**: the name, description, annotations and JSON Schemas of every tool's input and output ([Tools](#tools)).
2. **The plan-anchor sources and tests** that `@ticket-landia/plan-anchors` is ported from ([07](07-plans.md#anchors)), with their fixtures under `tests/fixtures/plan-anchors/` and the source commit in a `SOURCE` file.

## Acceptance criteria

Each criterion carries the milestone that delivers it ([README](README.md#build-order)).

1. [M4] `tools.json` holds an input schema and an output schema for every tool in [Tools](#tools). `tools/list` from the server equals it, and every tool result in the api tests validates against its output schema.
2. [M4] A bridge started with `--project TL` that calls `tl_ticket_create` without a project creates the ticket in that project, and its activity shows the agent's label and "(for <member>)". Started with `--label`, its comments carry the label as secondary text.
3. [M4] Every agent write in the operation history has `signer.user.address` = the member and `signer.app.key` = the agent's `did:key`. None is signed by the Switchboard key.
4. [M4] The bridge's `tools/list` shows a model neither `tl_commit`, nor `tl_attachment_upload`, nor the signing `_meta`.
5. [M4] A `read-only` session lists no write tools, and a write call returns `denied: access_level`.
6. [M8] A guest's agent can comment, and its `tl_ticket_update` returns `denied: role`.
7. [M4] An agent moving a GitHub ticket to Done gets `denied: github_closed_line`; moving it to In Review succeeds.
8. [M4] With "may post to GitHub" off, `tl_ticket_update` that sets the title and the priority of a tracked ticket of a `TWO_WAY` repository returns `denied: github_posting` with `fields: ["title"]` and writes neither. The same call succeeds on a native ticket and on a tracked ticket of an `OFF` repository. On a tracked ticket of an `IMPORT` repository a label change succeeds and a title change returns `denied: import_read_only`. `tl_comment_add` with `internal: false` on the tracked ticket is denied, and with `internal: true` it succeeds.
9. [M4] With the switch off and `publishNewTickets` on, `tl_ticket_create` without `publish` creates the ticket and answers `published: false, publishReason: "github_posting"`; with `publish: true` it returns `denied: github_posting` and creates nothing. With the switch on and no `publish`, the ticket is published.
10. [M4] `tl_plan_update` with an old revision and a body change returns `stale_revision` with expected and actual revisions and changes nothing.
11. [M4] Every write result carries `applied` and `failed`. With a reducer made to refuse the second of two operations of one call, the result isn't an error, lists one applied and one failed operation with its code, and the summary shows the state after the first.
12. [M4] The 61st write call of a session in one minute returns `rate_limited` with `retryAfter` and `bucket: "writes"`, and the 61st `tl_search` of a minute returns it with `bucket: "search"`. A `query` of 201 characters returns `invalid_input`.
13. [M4] `tl_ticket_link` with `ref: "acme/api#30"` and with `url: "https://github.com/acme/api/pull/30"` produce the same link key, and the second call changes nothing. `ref: "acme/api/30"` returns `invalid_input`. The link has `closing: true`.
14. [M4] `tl_search` with `kinds: ["ticket", "plan"]` and the query `TL-42/` lists that ticket's plans. A plan is found by a word of its title and not by a word that appears only in its body.
15. [M4] `ticket-landia-mcp pair`, approved in Connect after the fingerprints match, ends with a stored key and prints an MCP configuration. `ticket-landia-mcp serve` started from that configuration lists the tools of the agent's access level.
16. [M4] Approving a pairing for which Renown holds no delegation fails with `DELEGATION_MISSING` and registers no agent, in a solo workspace too. No test configuration registers a key without a delegation.
17. [M4] With the enforcement settings of [14 §3](14-security.md#3-settings-per-shape) on, `POST …/agents/pair` and the pairing poll answer a caller without a bearer token, and every other route of this spec answers `401` without one.
18. [M4] With the pinned port held by another process, the desktop Switchboard doesn't start on another port ([15](15-deployment-and-operations.md#acceptance-criteria) criterion 4). Once the port is free and the stack restarts, a paired bridge's stored URL reaches the MCP route without pairing again.
19. [M4] `tl_ticket_set_agent {working: true}` on a Todo ticket sets the agent field, and the ticket moves to In Progress once. After a person moves it back to Todo, it stays there.
20. [M4] After **Revoke**, the agent's next call fails with `denied: revoked`, its sync pushes are refused, and its past operations still show its name.
21. [M4] With the Switchboard stopped, the bridge returns `unavailable` for every `tl_*` tool.
22. [M4] A write tool given an attachment `path` outside the bridge's working directory and the OS temp directory returns `invalid_input` and uploads nothing.
23. [M5] `tl_ticket_list {cycle: "current"}`, `tl_ticket_update {cycle, initiative}` and the cycles in `tl_project_get` work. On an M4 server the same parameters return `invalid_input`.
24. [M8] On a self-hosted owner, pairing and the `tl_*` tools work over `https`. A device's replica Switchboard serves no MCP route, and a pairing URL that is neither `https` nor `127.0.0.1` is refused.

## Later

- MCP clients that can only speak HTTP and can't run the bridge (OAuth sign-in with keys held elsewhere).
- Agents with their own Renown address and role.
- A per-project switch that lets agents close and reopen GitHub tickets.
- Agents archiving tickets and creating labels.
- Plan bodies and plan comments in `tl_search`; v1 finds a plan by its ref or its title.
