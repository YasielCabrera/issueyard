# Agent API

Agents read and change issues and plans through a domain MCP server on the Switchboard that owns the workspace. Any MCP client can use it: a project adds the `issueyard-mcp` bridge to its MCP configuration, and the agents that work in that project get the `iy_*` tools. Issueyard knows nothing about the application an agent runs in. This spec defines the server and its tools, the bridge, how agents are identified, and the limits on agents.

## Summary

- The `iy_*` tools at `/api/issueyard/mcp` cover discovery, search, issues, comments, relations, links, the agent field, plans, plan history and attachments.
- Each agent has its own `did:key`, delegated by a member. The member pairs it once, under **Account → Your agents**, and chooses the workspaces of that Switchboard it may work in, with an access level, the projects it may work in and a GitHub switch in each. Every write is a typed operation that the agent's client signs. The Switchboard never signs for an agent.
- The client that holds the key is the `issueyard-mcp` bridge, a stdio MCP server that any MCP client starts. It hides the signing step from the model.
- A project connects by naming the bridge in its MCP configuration, with one of the agent's workspaces and, optionally, a default project ([The bridge](#the-bridge)).
- Agents can't close or reopen GitHub-linked issues. An agent reaches GitHub at all only when its pairing turned on "may post to GitHub": comments, publishing, and edits to the synced fields of a tracked two-way issue (D14, D23).
- Issueyard has no hooks for a particular client: no hidden host tools, no thread links, no deep links into another application and no embed mode (D24). An agent marks its own work with `iy_issue_set_agent` and links its pull requests with `iy_issue_link`.
- The server, the agent client and the bridge are built in this repository in M4.
- The `cycle` and `initiative` parameters of the tools ship in M5 with planning; guest and hosted behavior ships in M8 ([README](README.md#build-order)).

## MCP server

### Transport

- MCP Streamable HTTP at `/api/issueyard/mcp`, mounted with `module.http.nodeRoute` from the `agent-gateway` processor factory on the Switchboard that owns the workspace drive ([architecture](02-architecture.md#side-effects)), because a route on a subgraph has no write client. `nodeRoute` writes its own response, so the 1 MiB buffered-body cap doesn't apply. The route has a fixed path, so the factory's outer function registers it once per process, and no per-drive instance disposes it ([02](02-architecture.md#processor-instances)). Local: `http://127.0.0.1:<port>/api/issueyard/mcp`, where the port is pinned in the desktop host (`runner.port` with `strictPort`; `ISSUEYARD_SWITCHBOARD_PORT` overrides it on one machine, [15](15-deployment-and-operations.md#the-pinned-port)) so the URL an agent was paired with survives restarts ([Pairing](#pairing)). Hosted: `https://<host>/api/issueyard/mcp`. The URL is always the workspace owner's: the member pairs against it, and `iy_workspace_get` returns it. A device's replica Switchboard serves no MCP route ([02](02-architecture.md#deployment-shapes)).
- The stock Switchboard `/mcp` stays for developers. Agents don't use it: it signs writes as the Switchboard and has no domain operations.
- One session serves one workspace for one agent key. A key may work in several workspaces, so the bridge names the session's workspace id in the `X-Issueyard-Workspace` header of every call. Without the header, a key that works in exactly one workspace gets that one, and a key that works in several gets `400` asking for `--workspace`.
- **Reads.** Lists, search and counts query the index tables with the caller's read filter ([read path](02-architecture.md#read-path)). Reading one issue or plan loads the document from the owning reactor, so it includes changes the index hasn't processed yet. Activity and reverse relations come from the index.
- **Writes** are typed operations on issue and plan documents, signed by the agent key ([Signing writes](#signing-writes)). They pass the same checks as writes from Connect: the in-document grants, which a release in trusted-team mode doesn't enforce ([04](04-identity-and-access.md#trusted-team-mode)), plus the route's own checks in [Limits on agents](#limits-on-agents), which run in every mode.
- The route runs on the owning Switchboard, so a reducer error such as `StaleRevision` comes back in the same call. An agent's write can still fail later if an offline member's edit with an earlier timestamp syncs after it ([plans](07-plans.md#edits-that-lose-after-sync)).

### Signing writes

The Switchboard can't sign as the agent, and a model can't sign at all. So every write takes two steps. The bridge runs both, and the model sees one tool call:

1. The bridge forwards the model's call, adding a fresh `revisionId` when the call changes an issue description or plan content (reducers never create revision ids). The route validates the input and the caller's permissions, resolves references, checks revisions against current state, and builds a batch: headers for new documents, then operations with their ids and timestamps. It also records the head operation index of each document the batch writes. It returns no content, only `_meta["issueyard/sign"] = {prepareId, expiresAt, items}`. A batch expires after 60 seconds; `prepareId` is 128 bits and bound to the session key.
2. The bridge signs each item with the agent key, in the format Connect's Renown signer uses, and calls `iy_commit {prepareId, items}`.
3. The route checks that the items equal the prepared ones apart from their signatures, that the signer's app key is the session's key, that the batch hasn't expired, and that no operation landed on its documents since prepare (each head index is the one recorded). It submits the items as pre-signed actions through `module.dispatch`, which keeps their signatures ([Q7](../spikes/q07/README.md)), waits for the reducers, and returns the original tool's result or error. A second `iy_commit` with the same `prepareId` returns the first result. One that arrives while the first is still running gets `unavailable` with `retryAfter: 1` and `reason: commit_running`, never `prepare_expired`, so the bridge doesn't prepare the write again. That holds after the batch expires too: a commit refuses an expired or stale batch only while no commit has claimed it, and drops the batch, so a commit sent before expiry that is still checking the batch writes nothing and gets `prepare_expired`.
4. A batch isn't a transaction: each item commits on its own, and a reducer error such as `StaleRevision` on one item doesn't undo earlier items. Route validation catches input errors before anything is submitted, not reducer errors. So the result of every write tool lists what applied and what failed ([Results](#results)), and each `iy_*` write sends the fewest operations that express the change, one when it can.

#### A commit with no answer

A commit can apply on the server after its answer is lost, or after the answer's headers arrive and its body breaks off. So the bridge sends the same signed commit with the same `prepareId` again until it gets the commit's outcome, and step 3 makes each repeat safe: it gets the first commit's result, or `unavailable` while that commit still runs. The first send waits up to 30 seconds for its answer, and a repeat up to 10, because the server answers it from the stored batch. The whole commit has 45 seconds from its first send.

| Answer to `iy_commit` | The bridge |
|---|---|
| None: the connection fails or times out, or a status of 500 or more comes back without a tool result, as a proxy in front of the Switchboard sends | Repeats it, up to 3 times, after 250 ms, 1 s and 2 s |
| `unavailable` with `reason: server_error`: the route failed, which can happen after the batch's items were submitted | Repeats it, as for no answer |
| `unavailable` with `reason: commit_running`: another commit of the batch still runs | Repeats it after `retryAfter` seconds, and at least 250 ms, until the 45 seconds run out. These repeats don't count against the 3 |
| An answer that isn't a tool result, such as a proxy's 408 or 429, after an attempt with no answer | Returns the `unavailable` below with `details.prepareId`, because that attempt may have applied |
| Anything else: the tool's result, `prepare_expired`, `denied`, an `unavailable` without either reason, and the other errors | Returns it. For `prepare_expired` the batch was never committed, so the bridge prepares the original call again, as [Errors](#errors) says |

When the 3 repeats or the 45 seconds run out first, the tool returns `unavailable` with `details.prepareId` and the message "The write may have applied. Look before calling again." Only the commit is repeated. Nothing applies before it, so a prepare, an upload or a read that fails at the network returns `unavailable` at once.

The Switchboard could hold agent keys and skip step 2, but then a hosted Switchboard could sign as any member's agent and attribution would prove nothing. Keeping keys with the agent is what [identity](04-identity-and-access.md#agent-identities) decided.

#### Why a batch goes stale

[Q7](../spikes/q07/README.md) found that a route can submit an action signed by the agent's key into a `v2-required` document, so the signed design above is built. It also found that an operation sorts by the timestamp it was prepared with, which its signature covers. A batch committed after another operation landed on its document is still accepted, but placed before that operation, whose reducer then runs again after it: a member's description edit made while the agent's batch waited would turn into `StaleRevision`. The head check of step 3 refuses such a batch with `prepare_expired`, and the bridge runs the original call again, which prepares a fresh batch against the current state.

### The bridge

`issueyard-mcp` is a stdio MCP server that runs on the machine where the agent runs. Any MCP client can start it: Claude Code, Codex, Cursor, Vetra Code. It isn't published to npm. The desktop app carries it: `pnpm bridge:build` bundles it into one file, `hosts/desktop/bridge/issueyard-mcp.mjs`, which the desktop build stages into the app's `stack/hosts/desktop/bridge/`, and the app's own Node runs it. In a checkout, `node packages/mcp-bridge/bin.mjs` runs it from source. Issueyard shows the command with the absolute paths of the app's Node and bridge, and the bridge writes the MCP configuration with the paths it runs from (`process.execPath` and its own script), so nothing depends on npm or on the `PATH` of the shell. It holds one agent key per server. It stores the connection (server URL, agent id, member, and the workspaces the key may work in) in `~/.config/issueyard/servers/<host>.json` with mode 0600, and the key in the OS keychain, or in that file where there is no keychain. A bridge from before account-level agents stored one key per workspace in `~/.config/issueyard/agents/<workspace>.json`. Those files keep working.

It is built on `@issueyard/agent-client`, a library in this repository that handles pairing, key storage, bearer tokens, signing, the commit step, `tools/list` passthrough and uploads of local files. Nothing else uses the library in v1.

| Command | What it does |
|---|---|
| `issueyard-mcp pair <server URL> --code <CODE>` | Claims the pairing a member opened in Issueyard ([pairing](#pairing)) and stores the key with the workspaces the member granted |
| `issueyard-mcp pair <server URL>` | Without a code, opens a pairing for a member to claim ([Starting from the terminal or the agent](#starting-from-the-terminal-or-the-agent)), then stores the key the same way |
| `issueyard-mcp serve [--workspace <slug>] [--lock-workspace] [--project <key>] [--label <text>] [--server <URL>] [--attachment-dir <dir>]…` | Serves MCP over stdio. `--workspace` names the session's workspace, which a call uses when it names none ([One bridge, several workspaces](#one-bridge-several-workspaces)); it is required when the agent works in several. A slug the stored connection doesn't list makes the bridge ask the server again (`GET …/agents/workspaces` with the agent's token), so a workspace the member added later needs no new pairing. `--lock-workspace` keeps every call in the session's workspace: the tools don't list the `workspace` argument, and a call that passes it returns `invalid_input`. `--project` and `--label` fill the [call context](#project-context). `--attachment-dir`, which may be repeated, adds a directory the bridge reads [attachments](#attachments) from, for a client that declares no roots. On a machine with no key for `--server` (default `http://127.0.0.1:7879`, the desktop's Switchboard), it serves only `iy_pair` ([Starting from the terminal or the agent](#starting-from-the-terminal-or-the-agent)). |

`pair` also takes:

| Option | What it does |
|---|---|
| `--label <text>` | The agent's name for a pairing the bridge opens. Default: "Claude Code on alice-laptop", from the `--install` client and the machine's name, or "Agent on …" without one |
| `--install claude\|codex\|cursor` | After approval, adds the server to that client's configuration instead of only printing it: `claude mcp add --scope <scope> issueyard -- …`, `codex mcp add issueyard -- …` (user configuration only), or the `issueyard` entry of Cursor's `mcp.json`, keeping its other entries. A server of the same name is replaced. The key is stored first, so a failed install exits 1 with the key kept and prints what to run by hand |
| `--scope user\|project` | Where `--install` writes: the user's configuration (default), or the project in the working directory (`.mcp.json` for Claude Code, `.cursor/mcp.json` for Cursor) |
| `--workspace <slug>`, `--project <key>` | The `serve` arguments of the configuration. `--workspace` is filled in when the agent has one workspace; with several and none named, `--install` uses the first. With several, `--install` names every granted workspace and says that calls reach the others with the `workspace` argument |
| `--no-open` | Prints the approval link of a pairing the bridge opens without opening it |
| `--json` | Writes one JSON event per line to stdout and nothing else there: `started` (a pairing the bridge opened: code, expiry, approval link), `fingerprint`, `paired` (agent id, workspaces, where the key is, the configuration), `installed` or `install_failed`, and `failed`. Human text stays on stderr. The desktop app reads these events ([Connect Claude Code](#connect-claude-code)) |

A project connects by naming the bridge in its MCP configuration, in the form its MCP client reads. For a client that reads `.mcp.json`:

```json
{
  "mcpServers": {
    "issueyard": {
      "command": "/Applications/Issueyard.app/Contents/MacOS/node",
      "args": [
        "/Applications/Issueyard.app/Contents/Resources/stack/hosts/desktop/bridge/issueyard-mcp.mjs",
        "serve", "--workspace", "acme", "--project", "IY"
      ]
    }
  }
}
```

The file holds no secret. The key stays on the machine, and each person who works in the project pairs their own machine once per server. The paths name this machine's copy of the app, so a project that commits the file assumes the app at its default place; `--install` with the default user scope keeps the paths out of the project. Projects on one machine share that machine's agent key and differ only in `--workspace` and `--project`.

#### One bridge, several workspaces

One `serve` reaches every workspace the agent's key is granted. The bridge adds an optional `workspace` argument, a workspace slug, to the input schema of every `iy_*` tool it lists. `tools.json` doesn't have it, and the server never sees it:

- A call without `workspace` goes to the session's workspace, `--workspace`.
- A call with `workspace` goes to that workspace. The bridge removes the argument, finds the slug among the workspaces the stored connection lists, and sends that workspace's id in `X-Issueyard-Workspace` on every request the call makes: the prepare, `iy_commit`, and `iy_attachment_upload`. For a slug the list lacks, it asks the server again first, as `serve` does at start. A slug the server doesn't list either returns `invalid_input` with `details.field: "workspace"`, naming the granted slugs in the message and in `details.workspaces`.
- The bridge picks the workspace per call and keeps no "current workspace". Calls run concurrently, and subagents of one MCP client share one bridge, so a switch one caller made would redirect another caller's writes.
- The argument's description tells the model to pass it only when the user names that workspace, and names the session's workspace and the others. Text in one workspace, such as a synced GitHub issue, could otherwise steer the agent to write into another. Every result's `url` names the workspace slug.
- The tools listed are those of the session's workspace and its access level ([Sessions and access levels](#sessions-and-access-levels)).
- When a result is `not_found` for an issue, plan or project, and the key prefix of its `details.ref` (`PF` of `PF-1`) is a project of another granted workspace, the bridge appends to the message: `PF is a project in powerhouse. If the user means that workspace, pass workspace: "powerhouse".` A `not_found` status, member, cycle or initiative gets no hint, because its name only looks like a key. Nor does an `ext:` reference's `not_found` (`kind: "externalRef"`): an external ref names no project, and refs are unique only within a workspace. The hint is conditional for the reason above, and keys are unique only within a workspace, so the bridge never routes a call by key prefix alone.

`--lock-workspace` turns this off for a setup that wants one workspace per configuration.

### Sessions and access levels

- The bearer is a JWT the bridge mints with the agent's `did:key` in Renown's bearer format. It is valid for 1 hour (`exp`) and the bridge renews it. It names no audience: Switchboard 6.3.0-dev.17 verifies bearer tokens without an expected audience and refuses any token that carries `aud`, so the `X-Issueyard-Workspace` header, not the token, names the workspace. The route reads the header on every request, so a session is one request's workspace, not the bridge's: a call that passes `workspace` ([One bridge, several workspaces](#one-bridge-several-workspaces)) is checked against that workspace's grant exactly as a call from a second `serve` would be, and gains no authority. The route serves it only when the key is registered there ([14 §5](14-security.md#5-identity-agents-and-devices)).
- The route accepts it when the signature is valid, the key is in the named workspace's `workspace.agents` with no `revokedAt` and not past its expiry, Renown holds a credential delegating the key to `onBehalfOf`, and `onBehalfOf` is still a member. The delegation is required in every workspace, a solo one included, and in trusted-team mode too. No mode accepts a key that was only registered (D13).
- What the session may do is the intersection of the member's role and the agent's access level:

| Access level | Tools listed |
|---|---|
| `read-only` (`AgentAccess.READ_ONLY`) | Discovery, issue and plan reads, search, plan history |
| `issues` (`AgentAccess.ISSUES`, default) | All tools |

Each grant also names the projects the agent may work in: all projects (`projectIds` null, the default), which takes in projects created later, or a list the member picks. A project outside the list looks the same as a missing one, as a restricted project does: its issues, plans and search results don't appear, and naming it returns `not_found`. Like the access level, the list is enforced on the MCP route.

A guest's agent can only comment; guests arrive in M8 and don't exist in trusted-team mode ([04](04-identity-and-access.md#trusted-team-mode)). A read-only session doesn't list write tools. There is no admin access level: the one configuration tool, `iy_label_create`, needs an `issues` session whose member is an owner or admin, and the route checks the member's role itself, because trusted-team mode doesn't enforce document policies ([Labels](#labels)).

### Project context

Issue keys are unique in a workspace, so `IY-42` never needs context. Context matters only for creating issues and for lists without a project. The project comes from the first of:

1. the `project` parameter;
2. the per-call context the bridge sends in `_meta["issueyard/context"].project`, taken from `--project`;
3. the agent's default project (`defaultProjectId` of its grant);
4. the project its grant covers, when it covers exactly one;
5. the workspace's `settings.defaultProjectId`.

Each step skips a project the agent may not work in ([Sessions and access levels](#sessions-and-access-levels)).

With none of these, `iy_issue_create` fails with `project_required` and lists the projects, and `iy_issue_list` covers all projects. With one, `iy_issue_list` covers that project unless `project` is `*`.

The context object is `{project?, label?}`. The bridge sets it from its flags; the model never does. `label` (at most 80 characters, from `--label`) becomes the `actorLabel` of the comments, plans and plan comments the session writes. The route treats the context as a hint from an authenticated key: it picks defaults and display labels, never permissions.

### References

| Parameter | Accepts |
|---|---|
| `issue` | `IY-42`; a provisional key `IY-·k3f9`; `acme/api#123` (the issue linked to that GitHub issue, case-insensitive); `ext:<externalRef>` (the issue created with that [external ref](#external-refs), such as `ext:vetra-code:T-303`); a document id |
| `plan` | `IY-42/P1`; `acme/api#123/P1`; `ext:vetra-code:T-303/P1`; a provisional plan ref; a plan document id |
| `project` | Key (`IY`), exact name or document id; `*` in lists |
| `status` | Status id; status name in the issue's project, case-insensitive; or a category (`backlog`, `unstarted`, `started`, `completed`, `canceled`) |
| Labels | Names in the issue's project, case-insensitive |
| `cycle` (M5) | A cycle id; or a cycle name in the issue's project, case-insensitive, only when exactly one cycle has it (several fail with `ambiguous_reference`). In lists, `current` is the active cycle of each project in scope: with no active cycle it returns `not_found` with `kind: "cycle"`. Any other value in a list needs `project`, because a name resolves within one project. |
| `initiative` (M5) | An initiative id. A write accepts only an initiative that already lists the issue's project ([Limits on agents](#limits-on-agents)). |
| Members | `me` (the member the agent acts for), an address, a GitHub login, or a display name that matches exactly one member |

A category in a filter means all its statuses. In a write it means the category's default status.

A provisional key matches by the document id fragment within its project; no match is `not_found` and several are `ambiguous_reference`.

### Tools

Writes return the updated summary, so agents don't need a follow-up read. The `description` strings follow [17](17-engineering-conventions.md#mcp-tool-descriptions).

**The contract is a file.** `packages/agent-client/src/tools.json` holds, for every tool below, its name, description, annotations (`readOnlyHint`, `idempotentHint`, `destructiveHint`) and the JSON Schemas of its input and its output. It is committed before any tool is coded, as an [M4 entry task](#m4-entry-tasks). The server validates every call and every result against it and lists its tools from it, filtered by the agent's access level. The bridge lists what the server lists, minus `iy_commit` and `iy_attachment_upload`, and caches the answer; when the server is unreachable it answers `tools/list` from the cache, or from its own copy of `tools.json` filtered by the access level it stored at pairing. The tables below are the file's summary: where a table and the file disagree, the table is fixed first and the file follows.

**Milestones.** The tools ship in M4. The `cycle` and `initiative` parameters, in filters and in writes, and the cycles in `iy_project_get` ship in M5 with [planning](09-planning.md); an M4 server doesn't list them in its schemas, so a call that sends one fails with `invalid_input`. `tools.json` marks each M5 property with `"x-milestone": 5`; `toolsAt(4)` drops them, which is the M4 server's catalog.

#### Discovery

| Tool | Parameters | Behavior |
|---|---|---|
| `iy_workspace_get` | none | Workspace name, slug and URL; the caller (member name and address, agent label, access level, role); context and default project; the projects the caller can see (key, name, archived); and `workspaces`, every workspace of this Switchboard a session of the agent's key would open now (slug, name, access level, `current` for the session's own, and the unarchived projects its grant covers that the member may read). The session's own workspace comes first, then the others by slug. A workspace whose grant is revoked or expired, whose member left, or that is being moved to another Switchboard isn't listed. The bridge's refresh list is looser: it keeps every unrevoked grant, so the bridge can say why a session there is refused, such as an expired grant to renew. |
| `iy_project_get` | `project?` | Statuses in order (id, name, category, default, close reason), labels (name, color, group), `canCreateLabels` (whether this session may call `iy_label_create` in the project), current and upcoming cycles, members (name, address, GitHub login), repositories (owner/name, sync mode), automation targets, and `settingsUrl`, the absolute URL of the project's repository settings in the app (`<Connect>/<workspace slug>/<project key>/settings/repositories`), where the agent sends the user to connect a repository ([Limits on agents](#limits-on-agents)). |

| `iy_search` | `query` (1–200 characters, [14 §9](14-security.md#9-api-limits)), `project?`, `kinds?` (`issue`, `plan`; default `["issue"]`), `limit?` (≤50, default 10, applied per kind) | Returns `{issues, plans}`. Issues: ranked full-text search over key, title, description, comments and labels, with a highlighted snippet. Plans: a match on the plan's ref or its title only, from the index's `plans` rows; plan bodies and plan comments aren't searched ([Later](#later)). A query that parses as a reference (`IY-42`, `IY-42/P1`, `acme/api#12`) puts that issue or plan first, and `IY-42/` lists that issue's plans. |

#### Issues

| Tool | Parameters | Behavior |
|---|---|---|
| `iy_issue_list` | `project?`, `status?`, `assignee?` (or `none`), `agent?` (`me`, `any`, `none`), `labels?` (all must match), `priority?` (`urgent`, `high`, `medium`, `low`, `none`), `cycle?`, `initiative?`, `parent?`, `source?` (`native`, `github`), `query?` (≤200), `externalRef?`, `includeArchived?` (false), `limit?` (≤200, default 50), `cursor?` | Most recently updated first. Returns `{issues, nextCursor, statuses}`; `statuses` is the project's set when one project is in scope. Archived issues and GitHub-linked issues with tracking stopped are left out unless `includeArchived`. `externalRef` keeps the one issue created with that [external ref](#external-refs) when it is in scope and matches the other filters. |
| `iy_issue_get` | `issue`, `activityBefore?`, `activityLimit?` (default 20, ≤200), `commentsBefore?`, `commentsLimit?` (default 50, ≤200) | Returns `{issue, activityNextBefore?}`. `issue` is the summary (which carries `descriptionRevision`, `descriptionRevisionId` and plans) plus description, relations in both directions, links, attachments with the plans that use them, comment threads (latest page, oldest first), activity (oldest first), and `origin` when the issue's ref carries one ([External refs](#external-refs)). `activityNextBefore` is there when there is more activity: an opaque cursor (the oldest returned row's time and id) to send back as `activityBefore` for the page before, so rows that share a time are neither repeated nor skipped. A malformed `activityBefore` is `invalid_input`. `commentsBefore` takes a comment id, and returns the threads before it in document order, or a time. A bare ISO time also works as `activityBefore`. |
| `iy_issue_create` | `title`, `project?`, `description?`, `status?`, `priority?` (`urgent`, `high`, `medium`, `low`, `none`), `assignees?`, `labels?`, `estimate?`, `startDate?`, `dueDate?`, `cycle?`, `initiative?`, `parent?`, `links?` (≤100), `relations?` (≤50), `attachments?`, `publish?`, `externalRef?`, `origin?` | Creates a native issue, in the UNSTARTED default unless `status` is given. Waits up to 2 seconds for the number; if it hasn't arrived, returns the provisional key with `numberPending: true`. `publish` follows [the publish default](#the-publish-default); when it resolves to true, the batch adds `REQUEST_PUBLISH` ([GitHub](08-github-sync.md#publishing-native-issues)). The result carries `published` and, when false, `publishReason`, and `existing`. With an `externalRef` an issue of the workspace already holds, it creates nothing and returns that issue with `existing: true` ([External refs](#external-refs)). `origin` needs `externalRef`. `relations` adds [relations on create](#relations-on-create). |
| `iy_issue_update` | `issue`, `expectedRevision?`, `title?`, `description?`, `status?`, `priority?` (`urgent`, `high`, `medium`, `low`, `none`), `addAssignees?`, `removeAssignees?`, `addLabels?`, `removeLabels?`, `estimate?`, `startDate?`, `dueDate?`, `cycle?`, `initiative?`, `parent?`, `attachments?`, `removeAttachmentIds?` (≤100) | Omitted fields stay; `null` clears estimate, dates, cycle, initiative and parent. `expectedRevision` is the `issue.descriptionRevisionId` that `iy_issue_get` returned; it is required only with `description` and is checked exactly. The bridge generates the new `revisionId` (`SET_DESCRIPTION` compare-and-set). Other fields are last-writer-wins ([concurrency](02-architecture.md#concurrency)). A status change puts the issue at the top of its new status, as in [issues](05-issues.md#editing). Removing a file a plan uses is refused. On a tracked issue of a `TWO_WAY` repository, `title`, `description`, labels and assignees need "may post to GitHub" ([Limits on agents](#limits-on-agents)). |
| `iy_issue_move` | `issue`, `project`, `status?`, `labels?` | `MOVE_TO_PROJECT` for the issue and its sub-issues, parent first, with `parentId` set for children whose parent moves too. The issue gets a new number in the target project and its old key keeps resolving. Without `status`, status and labels map as in [issues](05-issues.md#move-to-another-project); dropped labels are listed in the result. Follows the move rules there, including that issues can't move into or out of a restricted project in v1 ([03](03-domain-model.md#issue-issueyardissue)). |
| `iy_issue_link` | `issue`, `target`: `{kind: "pull_request", ref}` or `{kind: "pull_request", url}`, `{kind: "github_issue", ref}` or `{kind: "github_issue", url}`, `{kind: "branch", repository, name}` or `{kind: "url", url, title?}` | `ADD_LINK` with source AGENT and a placeholder snapshot that sync fills in; a pull request link is added with `closing: true` ([08](08-github-sync.md#links-and-snapshots)). `ref` and `url` take the forms in [Link targets](#link-targets). Linking an existing link succeeds and leaves it unchanged. A matching tombstone is cleared. |
| `iy_issue_unlink` | `issue`, `kind` (`pull_request`, `github_issue`, `branch`, `url`), `key` (normalized, as `iy_issue_get` returns it, e.g. `github.com/acme/api#12`) | `REMOVE_LINK`, which writes a tombstone so automation won't add the link back. Removing a missing link succeeds. |
| `iy_issue_relate` | `issue`, `kind` (`blocks`, `blocked_by`, `relates`, `duplicates`, `duplicate_of`), `target`, `remove?` | Adds or removes a relation. `blocked_by` and `duplicate_of` are stored on the target issue. `issue` and `target` take any issue reference, `ext:` included, so an importer relates two issues by their source ids ([Relations in an import](#relations-in-an-import)). |
| `iy_issue_set_agent` | `issue`, `working` (boolean), `note?` (≤200) | `SET_AGENT` with the caller's agent id, or `CLEAR_AGENT` when `working` is false. The issue shows "Claude Code on alice-laptop is working on this", with the agent's label. Filling an empty agent field makes the automation processor move a BACKLOG or UNSTARTED issue to the project's `agentStartedStatusId` ([05](05-issues.md#agent-field), P20). An agent calls it with `working: true` when it starts on an issue and with `false` when it stops. |

#### Comments

| Tool | Parameters | Behavior |
|---|---|---|
| `iy_comment_add` | `issue`, `body` (≤20,000), `parentCommentId?`, `internal?` (true) | `ADD_COMMENT`. Internal comments never leave Issueyard. With `internal: false` on a GitHub-linked issue, the comment syncs to the GitHub issue like the member's own ([GitHub](08-github-sync.md#comments-outbound)), which needs "may post to GitHub" ([Limits on agents](#limits-on-agents)). |
| `iy_comment_edit` | `issue`, `commentId`, `body` | `EDIT_COMMENT`, only on comments this agent key wrote. |

#### Labels

| Tool | Parameters | Behavior |
|---|---|---|
| `iy_label_create` | `project?`, `name` (1–50 characters), `color?` (`#rrggbb`), `group?` (the name of one of the project's label groups), `description?` (≤100) | `CREATE_LABEL` on the project document, signed and committed like every write. Without `color`, the label gets a color of a fixed palette, picked by a hash of the name. A name the project already has, ignoring case, writes nothing and returns that label with `existing: true`. Returns `{label {id, name, color, group?}, existing?, applied, failed}`. Needs an owner's or admin's agent; anyone else's gets `denied: role` with "Ask a workspace admin to create the label, or create it in the project's settings." An archived project gets `denied: archived`. A new label reaches GitHub only when github-sync pushes an issue that carries it ([08](08-github-sync.md#labels)), which still needs "may post to GitHub". |

#### Plans

Plan behavior is in [plans](07-plans.md).

| Tool | Parameters | Behavior |
|---|---|---|
| `iy_plan_list` | `issue` | Plan summaries by number, archived ones included, without bodies. |
| `iy_plan_get` | `plan`, `includeResolved?`, `revision?` | Returns `{plan, failedWrites}`. `plan` is the summary plus `body`, `attachments` (the issue attachments the body references) and `comments`, the threads in document order: `{id, author, body, createdAt, quote?, source?, sourceContext?, location, outdated, resolved, replies}`, where `location` is `current`, `moved` or `outdated`. `failedWrites` lists the caller's plan operations that failed after sync in the last 24 hours. With `revision`, it returns `{revision: {plan {id, ref}, number, title, body}}`: that revision's title and body, with no `revisionId`, so an agent can't send an old body with the current `expectedRevision`. Read the plan again before updating. `plan.revisionId` is the `expectedRevision` for updates. |
| `iy_plan_history` | `plan`, `before?`, `limit?` (default 20, ≤200) | Revisions newest first: number, author, time, title, size change, `restoredFrom`. |
| `iy_plan_create` | `issue`, `title`, `body?`, `attachments?` | A new Draft plan. Waits up to 2 seconds for the plan number and may return a provisional ref. |
| `iy_plan_update` | `plan`, `expectedRevision` (`plan.revisionId` from `iy_plan_get`), `title?`, `body?` or `edits?` (≤50), `status?` (`active`, `archived`), `reviewStatus?` (`draft`, `ready`), `resolveCommentIds?` (≤100), `attachments?` | `UPDATE_PLAN` with every rule in [plans](07-plans.md#update_plan-is-a-compare-and-set). `expectedRevision` is checked exactly. The bridge generates `revisionId`. |
| `iy_plan_comment` | `plan`, `body`, `parentCommentId?`, `quote?` | A whole-plan comment, an anchored comment (`quote` is Markdown source copied exactly, occurring once), or a reply. The anchor comes from `anchorFromSourceQuote` on the current body. |
| `iy_plan_reopen_comment` | `plan`, `commentId` | `REOPEN_PLAN_COMMENT`. Reopening an open comment succeeds. |

#### Attachments

| Tool | Parameters | Behavior |
|---|---|---|
| `iy_attachment_upload` | `name`, `mimeType`, `sizeBytes`, `sha256` | Reserves an upload with the Switchboard's attachment service, as the calling agent, and returns `{ref, uploadUrl, uploadHeaders?, expiresAt}`. When the Switchboard already holds the bytes it returns `{ref, stored: true}` and nothing is uploaded. |

Write tools take `attachments: [{path, alias?}]`. The bridge reads the file, uploads it and sends `{attachmentRef, name, mimeType, sizeBytes}`, which the route turns into `ADD_ATTACHMENT` on the issue (a ref the issue already has reuses its entry); a body may place the file with `attachment-alias://<alias>`, which the bridge rewrites to the stored ref. The bridge reads a `path` only under a directory it reads from: its working directory, the OS temp directory, each `--attachment-dir`, and each `file://` root of a client that declares the `roots` capability. It asks such a client for `roots/list` once the client sends `notifications/initialized`, and again on `notifications/roots/list_changed`; `tools/list` and a tool call wait up to 5 seconds for the answer. An error answer, or none within those 5 seconds, keeps the roots it had. When the roots change it sends `notifications/tools/list_changed`, because the `path` description names them. It compares real paths, with symlinks and `..` resolved and in the case the disk stores them, then opens the file once, without following a final symlink, and reads the bytes from that descriptor before the call goes on: it refuses anything but a regular file, a file over 50 MiB, the largest an issue takes ([05](05-issues.md)), and a file whose path no longer resolves to itself or whose device and inode differ from the path it checked, so a directory swapped for a symlink after the check is refused (Node has no `openat`, so a process that keeps flipping a directory can still race the read; such a process could read the file itself). Inside any of those directories it still refuses its own files: `~/.config/issueyard` and the `--config-dir` it was given, by absolute path, where its connection, tool cache and any key outside the keychain live, and a hard link to any of those files. Any other path gets `invalid_input`, whose message names the absolute paths of the directories it reads, and the `path` description in its `tools/list` names them too. Two other designs were rejected: reading any readable path would let a steered agent attach a private key to an issue, and inline base64 content runs into the 1 MiB request cap. It hides `iy_attachment_upload` from the model. The Switchboard never reads a path an agent names. Limits are those of [issues](05-issues.md#attachments).

#### Protocol tool

| Tool | Parameters | Behavior |
|---|---|---|
| `iy_commit` | `prepareId`, `items` | Step 2 of [Signing writes](#signing-writes). A repeat with the same `prepareId` returns the first result, or `unavailable` while the first commit runs. Listed to every `issues` session; the bridge hides it from models. |

#### Link targets

`iy_issue_link` takes a pull request or a GitHub issue as `ref` or as `url`, never both:

| Field | Form | Example |
|---|---|---|
| `ref` | `<owner>/<repo>#<number>`, on `github.com`. Matched ignoring case. | `acme/api#30` |
| `ref` | `<host>/<owner>/<repo>#<number>`, for another host the workspace has a connection to | `github.acme.dev/acme/api#30` |
| `url` | `https://<host>/<owner>/<repo>/pull/<number>` for a pull request, `https://<host>/<owner>/<repo>/issues/<number>` for a GitHub issue. Query, fragment and trailing path are dropped. | `https://github.com/acme/api/pull/30` |

Both become the link's normalized `key`, `<host>/<owner>/<repo>#<number>` in lower case, which is what `iy_issue_get` returns and `iy_issue_unlink` takes. A `ref` or `url` in another form fails with `invalid_input`. A URL whose path says `pull` with `kind: "github_issue"`, or the reverse, fails the same way. The route doesn't call GitHub to check that the target exists. `{kind: "url"}` takes any `https` or `http` URL of at most 2,000 characters and stores it as its own key.

#### Relations on create

`iy_issue_create` takes `relations`, up to 50 items of `{kind, target}`: `kind` as in `iy_issue_relate`, `target` any issue reference, `ext:` included. Each item is the relation `iy_issue_relate` would add with the new issue as `issue`, so one call is enough when the other issue already exists.

- **All or nothing at prepare.** The route resolves every target before it prepares the batch. A target that is missing or that the caller can't see fails the whole create with `not_found`, and a target that names the new issue itself (`ext:` with the call's own `externalRef`) with `invalid_input`; both carry `details.index`, the item's place in `relations`, and nothing is written. An item repeated with the same `kind` and target is written once.
- **One batch.** The relations are `ADD_RELATION` operations in the create's batch, after `INIT_ISSUE`: `blocks`, `relates` and `duplicates` on the new issue, `blocked_by` and `duplicate_of` on the target. The batch records each target's head, so an operation that lands on a target before the commit makes the batch stale ([Why a batch goes stale](#why-a-batch-goes-stale)), and the bridge prepares the call again, once. When many creates point at one busy target, the second try can also go stale; the model then gets `prepare_expired` and calls again.
- **No relation without its issue.** The commit sends documents in the order the batch signs them, and a create signs the new issue's operations first. When its `INIT_ISSUE` didn't apply, or its outcome is unknown, the operations on the targets aren't sent and are listed in `failed` with `unavailable`, so no relation points at an issue that doesn't exist. When `INIT_ISSUE` applied and a relation failed, the issue exists and holds its `externalRef`, and `failed` names the relation to add again with `iy_issue_relate`.
- **A held `externalRef`** returns the issue that holds it with `existing: true` and writes nothing, relations included; the targets aren't resolved. An importer that resumes adds the relations of an existing issue with `iy_issue_relate`.

#### The publish default

`iy_issue_create` decides `publish` in this order:

1. The project has no default repository, or that repository isn't `TWO_WAY`: the issue isn't published. An explicit `publish: true` fails with `invalid_input`.
2. The agent may post to GitHub: `publish` defaults to the repository's `publishNewIssues`, and an explicit value wins.
3. The agent may not post to GitHub (the switch is off, D14):
   - `publish` omitted: it resolves to `false`. The issue is created and the result says `published: false, publishReason: "github_posting"`, so the agent can tell the user why the issue isn't on GitHub.
   - `publish: false`: the same, with no reason.
   - `publish: true`: the call fails with `denied: github_posting`, and no issue is created.

Only the explicit request is an error. A default the agent never asked for must not make issue creation fail.

#### External refs

An importer gives each issue it creates the id the issue has in its source, so it can run again or resume without creating the issue twice. `iy_issue_create` takes it as `externalRef`: 1 to 200 characters matching `^[a-z0-9][a-z0-9._-]*:\S+$`, a source name, a colon and the id there, such as `vetra-code:T-303`. Any other form is `invalid_input`.

- **Unique per workspace.** One issue of a workspace holds a ref, whichever project it is in, so a moved issue keeps its ref, and an import aimed at the wrong project still finds the issue it made before.
- **A create with a held ref** writes nothing and returns `{issue, existing: true, published: false, applied: [], failed: []}`, with the summary of the issue that holds it. `published: false` says only that this call published nothing; the summary's `github` says where the issue is. The other parameters aren't compared with the issue.
- **Live.** An issue holds its ref while its document exists or the index still lists it, so a failed read never frees a ref. An archived issue, or one in an archived project, still holds it: a create returns it with `archived: true`, and a member can restore it. Deleting an issue ([05](05-issues.md#delete)) frees its ref once the index drops the issue, and the next create with it makes a new issue. Until then a create with the ref gets `unavailable`, which is safe to call again.
- **A create that is still on its way.** The route claims the ref when it prepares the batch, so a second create with the ref, while the first is prepared or its commit runs, whichever project either names, gets `unavailable` with `retryAfter: 1` and `reason: external_ref_pending`. It's the answer to a prepare, not to `iy_commit`, so the bridge returns it to the model and repeats nothing ([A commit with no answer](#a-commit-with-no-answer)). Calling again after `retryAfter` gets the issue with `existing: true` once the first commit created it, or creates the issue once the first create failed.
- **A ref is a lookup key, not an identity.** Anyone who may create issues in the workspace may name any ref. When the issue that holds the ref is in a project the caller can't see (outside its grant, or a restricted project its member can't read), the create fails with `invalid_input`, "externalRef is in use.", and `details: {field: "externalRef"}`, naming no issue, project or key. `ext:` names such an issue like any issue the caller can't see: `not_found`, with the same details as a ref no issue holds.
- **Origin.** An importer can say where the issue came from with `origin: {createdAt?, author?, url?}`, at least one of them, and only together with `externalRef`; `origin` without it is `invalid_input`. `createdAt` is a date (`YYYY-MM-DD`, as `startDate` takes) or a date-time with its offset (`2024-03-01T09:30:00Z`), returned as given when a date and in UTC (`2024-03-01T09:30:00.000Z`) when a date-time. `author` is 1 to 200 characters on one line, with one that isn't a space and no control, zero-width or direction characters, stored trimmed. `url` is an `http` or `https` URL of at most 2,000 characters, as `{kind: "url"}` links take, stored as parsed (`HTTPS://Tracker.Example/T-3` becomes `https://tracker.example/T-3`). A `createdAt` whose offset moves it past year 9999 is refused. Any other form is `invalid_input` with `details: {field: "origin"}`. `iy_issue_get` returns it as `issue.origin`, beside `issue.externalRef`; summaries don't carry it.
- **An origin is a claim, not the issue's history.** The issue's `createdAt` and `createdBy` stay the agent's create: `INIT_ISSUE`'s `createdAt` and `createdBy` inputs count only on bot-signed operations ([14 §4](14-security.md#4-authorization-invariants)), and the Switchboard never signs for an agent ([Signing writes](#signing-writes)). Nothing checks the claim, so `origin` is data written by the importer, like issue text. Connect doesn't show it yet; until it does, an importer keeps a line about the source in the description. A view that shows `url` later renders it as text, or as a link only after checking it is `http` or `https`.
- **A create with a held ref keeps the stored origin.** It writes nothing, as above, so an `origin` that differs from the one stored changes nothing.

##### Relations in an import

A relation needs both of its issues, and the server holds no relation whose other end isn't imported yet. An importer:

1. Creates every issue with its `externalRef`.
2. Relates them with `iy_issue_relate`, naming both ends with `ext:`, such as `{issue: "ext:vetra-code:T-301", kind: "blocked_by", target: "ext:vetra-code:T-302"}`. An issue whose targets already exist can take them as `relations` on create instead.
3. Relates a target outside the batch when that ticket is imported, finding the issue that names it with `ext:`.

`ext:` with a ref that no issue the caller can see holds returns `not_found` with `details: {kind: "externalRef", ref}`, `ref` being the external ref without `ext:`. A ref no issue holds and one held in a project the caller can't see answer the same, so the importer learns only to import that ticket first.

Rejected: pending relations stored on the server until the target is imported. Whichever agent later created the target would sign the relation, possibly another member's agent writing on an issue it never chose, and rows that never resolve would need expiry and a view.

**Storage.** The issue model is frozen at version 1 ([03](03-domain-model.md)), so the ref lives beside it, in the MCP server's `agent_external_refs` table ([03](03-domain-model.md#switchboard-private-tables)): `(workspace_id, external_ref)` is the primary key, with `issue_id`, `project_id` (the project the issue was created in), `agent_id`, `state`, `prepare_id`, `origin_json` and `created_at`. `state` is `pending` from prepare until the commit settles it, then `final`. The row's lifecycle follows its batch:

| The batch | The ref |
|---|---|
| Prepared | In the transaction that stores the batch, a `pending` row claims the ref with the batch's `prepareId` and the issue id the batch creates. A row already there makes the create answer as above. |
| Committed, `INIT_ISSUE` applied | The row turns `final`, in the transaction that stores the commit's result, so a repeated `iy_commit` and a create with the ref both see it. |
| Committed, the document wasn't created, or `INIT_ISSUE` was refused (a reducer error or `denied`) | The row is deleted in that transaction. |
| Committed, `INIT_ISSUE`'s outcome unknown (`unavailable`: submitting it threw, or the wait for its job ended with no result, so it may still apply) | The row stays `pending`, and a repeated `iy_commit` returns the stored result. A create with the ref settles the row as in the next line. |
| Dropped: expired, stale ([Why a batch goes stale](#why-a-batch-goes-stale)) or revoked ([Expiry and revocation](#expiry-and-revocation)) | The row is deleted in the transaction that deletes the batch. Nothing deletes an expired batch nobody commits, so a create that finds the ref held by one drops that batch and its row first, the way a late `iy_commit` does. |
| Claimed by a commit that never stored a result, or whose `INIT_ISSUE` outcome is unknown | A create that finds the issue live (its document exists or the index lists it) makes the row `final` and returns the issue with `existing: true`. Once the claim is older than the 10 minutes a result is kept and the issue isn't live, the row is deleted and the ref is free. While the read fails, the row stays `pending`. |

A row the commit's result settled is `final` or gone, so a `pending` row of a committed batch is one whose commit is still running or didn't learn whether `INIT_ISSUE` applied. A batch is dropped only while no commit has claimed it, and a drop deletes only `pending` rows, so a commit that claims the batch while its ref is being released either wins and settles the row, or loses and writes nothing. `origin_json` holds the create's `origin`, or null without one. It's written with the `pending` row and has no lifecycle of its own: it turns `final` with the row and is deleted with it, so a ref freed by a failed or dropped create frees its origin too, and only a `final` row's origin is returned. The table can't be rebuilt from the documents, so it belongs in the Switchboard database backup ([15](15-deployment-and-operations.md#backup-and-restore)); on a desktop it's in `read-storage`, which **Back up now** copies.

### Results

Every result follows one rule, so a client reads every tool the same way:

- A tool about one issue or one plan nests it under `issue` or `plan`, with its detail fields inside that object: `iy_issue_get` returns `{issue: {…summary, description, relations, links, attachments, comments, activity}, activityNextBefore?}`, and `iy_plan_get` returns `{plan: {…summary, body, attachments, comments}, failedWrites}`, or `{revision: {plan {id, ref}, number, title, body}}` when it reads one revision. Comment writes return the issue they changed under `issue`, and `iy_label_create` returns its label under `label`.
- A list uses a plural key: `issues`, `plans`, `revisions`, `workspaces`, `projects`, `statuses`.
- A write adds `applied` and `failed` at the top level, beside the object it changed.
- `iy_workspace_get` and `iy_project_get` describe the session's workspace and one project, so their fields are the top level.
- `iy_attachment_upload` and `iy_commit` are protocol tools the bridge hides from models. `iy_commit` returns the result of the write it commits.
- `iy_pair`, the bridge-local tool of an unpaired machine ([Starting from the terminal or the agent](#starting-from-the-terminal-or-the-agent)), isn't in `tools.json`. Its answers that aren't errors carry `structuredContent` with a `status`, and their text is prose for the agent to show the member (the link, the code and the fingerprint while it waits), not the JSON. Its errors follow [Errors](#errors).

Every write tool returns its summary plus two lists, `applied` and `failed`, because one call can dispatch several operations and they commit one by one ([Signing writes](#signing-writes)):

```text
applied: [{ operation, documentId }]
failed:  [{ operation, documentId, code, message }]     # code from the error table below
```

- Every operation applied: `failed` is empty.
- Some applied: the result is not an error (`isError: false`). The summary shows the state after the operations that applied, and `failed` says what to retry.
- None applied: the result is an error with the code of the first failure, and `details.failed` holds the list.

This holds for every write tool, including the ones that usually send one operation. Read tools have neither list.

An issue summary is `{id, ref, numberPending, url, project {key, name}, title, status {id, name, category}, priority, assignees [{name, address?, githubLogin?}], agent {label, note, since}?, labels, estimate, startDate, dueDate, cycle?, initiative?, parent?, source, github {repository, number, state, url}?, archived, descriptionRevision, descriptionRevisionId, externalRef?, plans [{ref, title, reviewStatus, status, revision, openCommentCount}], commentCount, linkCount, createdAt, createdBy, updatedAt}`, with `externalRef` when the issue holds one ([External refs](#external-refs)); its `priority` is `urgent`, `high`, `medium`, `low` or `none`. A plan summary is `{id, ref, numberPending, url, issue {id, ref}, title, status, reviewStatus, revision, revisionId, openCommentCount, createdBy, updatedBy, updatedAt}`. Actors render as text, for example "Claude Code on alice-laptop (for Alice)". Text written by outside authors (GitHub users, members other than the caller's human) is marked with its origin so the agent treats it as data ([14 §5](14-security.md#5-identity-agents-and-devices)). Results go in `structuredContent`, and the text content is its JSON, for clients that only read text; `iy_pair` is the one exception (above).

### Errors

Errors are tool results with `isError: true` and `structuredContent: {code, message, details}`, and the text content is the JSON of that object, as for every result. An error the bridge answers itself, such as `unavailable` when the Switchboard can't be reached, has the same form. Each message tells the agent what to do next.

| Code | When | Details |
|---|---|---|
| `not_found` | An issue, plan, comment, label, status, cycle, initiative, member or project the caller can't see. A restricted project looks the same as a missing one. An `ext:` reference that no issue the caller can see holds ([Relations in an import](#relations-in-an-import)). | `{kind, ref}`; `kind: "externalRef"` with the ref without `ext:` for an `ext:` reference; `provisional: true` for an unmatched provisional key; `index` for an item of `relations` ([Relations on create](#relations-on-create)) |
| `ambiguous_reference` | A provisional or name reference matches several | `{candidates: [{ref, title}]}` |
| `project_required` | A create with no project context | `{projects}` |
| `invalid_input` | Schema errors, an `externalRef` in the wrong form among them, including a value outside a fixed set such as `priority` or `iy_issue_unlink`'s `kind`, whose message names the allowed values (fixed-set values are lowercase and checked exactly, so `High` is refused); an error inside an array item carries its `index`; unknown label names (the project's labels are listed, and a caller who may create labels is pointed to `iy_label_create`); an unknown label group; `body` with `edits`; an edit or a quote matching zero or several places; a reply with a quote; an attachment `path` outside the directories the bridge reads; an `externalRef` held in a project the caller can't see ("externalRef is in use.", [External refs](#external-refs)); a relation from an issue to itself | `{field, index?, matches?, allowed?, labels?}`; `index` is the item of an array, such as `relations` or `links`, `allowed` lists the values a fixed set takes, and `labels` the project's labels for an unknown label name |
| `stale_revision` | A description or plan content change, or Draft → Ready, against an old revision | `{expected, actual}`; for a plan: "The plan changed since you read it. Read it again with iy_plan_get and reapply your change." |
| `denied` | Access level, role (including `iy_label_create` by an agent whose member isn't an owner or admin), the closed line, an archived plan, an archived issue (comments excepted) or an issue of an archived project ([05](05-issues.md#archive-and-restore)), a revoked or expired key, editing someone else's comment, removing a file a plan uses, setting an initiative that doesn't list the issue's project, the title or description of a tracked issue of an `IMPORT` repository, which nobody edits ([08](08-github-sync.md#sync-modes)), and, without the pairing switch, anything that would reach GitHub: a non-internal comment, `publish: true`, or an edit to a synced field of a tracked `TWO_WAY` issue | `{reason}`: `access_level`, `role`, `github_closed_line`, `archived`, `revoked`, `expired`, `not_author`, `used_by_plan`, `initiative_not_linked`, `import_read_only`, `github_posting` (with `fields` for an edit) |
| `rate_limited` | A call over a limit of [Rate limits](#rate-limits) | `{retryAfter}` in seconds, and `bucket`: `writes` or `search` |
| `prepare_expired` | `iy_commit` after 60 seconds, for a batch that was never committed, or after another operation landed on one of the batch's documents since prepare ([Why a batch goes stale](#why-a-batch-goes-stale)). A committed batch's result is kept 10 minutes, and a repeated `iy_commit` gets that result, so a late retry never writes twice | The bridge retries the original call once |
| `unavailable` | The Switchboard doesn't own this workspace, is starting or stopping, or the index is more than 30 seconds behind for a list. The route failed while handling the call. `iy_commit` while an earlier commit of the same batch is still running. `iy_issue_create` while another create with the same `externalRef` is prepared or committing, or while the issue that holds the ref can't be read ([External refs](#external-refs)). A write whose every item failed with it, as [Results](#results) says. The bridge also answers it when it can't reach the Switchboard, and when a commit's outcome is still unknown after its repeats ([A commit with no answer](#a-commit-with-no-answer)). | `{retryAfter}`, and `reason`: `server_error` when the route failed, `commit_running` for the running commit, `external_ref_pending` for the create on its way; `{failed}` for a write whose every item failed; `{prepareId}` for a commit whose outcome is unknown |

### Rate limits

The route counts calls per session and answers `rate_limited` with `retryAfter` when a bucket is full ([14 §9](14-security.md#9-api-limits)):

| Bucket | Calls | Limit |
|---|---|---|
| `writes` | Every write tool, counted when the call arrives. `iy_commit` isn't counted, so a signed write costs one | 60 per minute per session |
| `search` | `iy_search`, and `iy_issue_list` with `query` | 60 per minute per address, shared with `searchIssues` in Connect |

Reads other than search have no bucket; the index's 5-second statement timeout bounds them.

### Limits on agents

- **GitHub closed line.** An agent can't move a GitHub-linked issue into or out of a COMPLETED or CANCELED status; the route returns `denied: github_closed_line`. There are two reasons. Closing or reopening a GitHub issue notifies everyone subscribed on GitHub and is visible outside the workspace, and agents tend to call work done before a person has checked it. And merged pull requests already close issues through [GitHub automation](08-github-sync.md), so agents rarely need to. Agents can still move these issues among BACKLOG, UNSTARTED and STARTED statuses, and edit them and comment within the next rule. Native issues have no such limit.
- No deletes of issues, plans or comments. Agents may edit their own comments.
- **Reaching GitHub.** Each agent has one switch, "may post to GitHub" (`AgentEntry.mayPostToGitHub`, set at pairing, default off; D14 and D23). It gates everything an agent could make visible on GitHub. With the switch off:

  | Call | Result |
  |---|---|
  | `iy_comment_add` with `internal: false` on a tracked issue of a `TWO_WAY` repository | `denied: github_posting` |
  | `iy_issue_create` with `publish: true` | `denied: github_posting`; without `publish` the issue is created unpublished ([the publish default](#the-publish-default)) |
  | `iy_issue_update` that changes the title, the description, labels or assignees of a tracked issue of a `TWO_WAY` repository | `denied: github_posting`, with `fields` naming the synced fields in the call. Nothing in the call is written, including its other fields. |
  | The same edits on a native issue or on a tracked issue of an `OFF` repository; labels and assignees on a tracked issue of an `IMPORT` repository; internal comments anywhere; priority, estimate, dates, parent, relations, links and the agent field on any issue | Allowed. None of them reaches GitHub. |
  | The title or description of a tracked issue of an `IMPORT` repository | `denied: import_read_only`, whatever the switch says. They are read-only for people too, because the next change on GitHub overwrites them ([08](08-github-sync.md#sync-modes)). |
  | A status move among BACKLOG, UNSTARTED and STARTED statuses of a tracked issue | Allowed. It sends nothing to GitHub. |

  The fifth synced field is the GitHub issue's state. A status move across the closed line is refused for every agent by the rule above, whatever the switch says. Two automations can still cross that line on the back of an agent's operation: the merge move after an agent links an already-merged pull request, and the sub-issue rules after an agent closes a native parent. The issue moves, and the change to the GitHub issue is held until a member sends it ([08](08-github-sync.md#agents-and-github), D29), so linking and closing native issues stay allowed and reach GitHub only through a person. Issue bodies and comments written by outsiders reach the agent as data, so this switch is what keeps a steered agent from writing to GitHub as the member ([14 §5](14-security.md#5-identity-agents-and-devices)). The route's check is the main one; github-sync repeats it for operations an agent's key signed ([08](08-github-sync.md#agents-and-github)).
- No project configuration beyond creating labels ([Labels](#labels)): agents don't change statuses, members, repositories or automation, and don't edit or delete labels or label groups. Repositories stay UI-only: connecting one is an admin's action (`ADD_REPOSITORY`) that needs a GitHub connection, the label-mapping preview and a choice about importing ([08](08-github-sync.md#binding), [initial import](08-github-sync.md#initial-import)), and it decides what syncs with GitHub for every member. What an agent may send to GitHub itself is set by D14 and D23, in the "Reaching GitHub" item above. No tool connects a repository; `iy_project_get` returns `settingsUrl`, the page where a person does. No cycle or initiative management: agents set an issue's cycle and initiative but don't create, edit or transfer cycles or initiatives, and they can't link a project to an initiative, so an issue's initiative must be one that already lists its project (`denied: initiative_not_linked`). The project's `features.cycles` and `features.initiatives` toggles hide the features in the app and don't limit an agent. Unknown label names fail rather than create labels: an owner's or admin's agent creates a label with `iy_label_create` first.
- Agents add and remove links but never rewrite a link's snapshot. github-sync keeps the snapshot of a pull request or GitHub issue link current when a workspace connection can read its repository ([who updates a PR snapshot](08-github-sync.md#links-and-snapshots)).
- The route enforces these limits, and agent keys are meant to write only through it. They are not a boundary against a client that misuses its key; such a client can still act only within its member's role. Two limits are checked again downstream for operations an agent's key signed: github-sync pushes nothing for an agent that is `READ_ONLY` or may not post to GitHub ([08](08-github-sync.md#agents-and-github)).
- Calls are rate-limited ([Rate limits](#rate-limits)).

## Identity and attribution

### Pairing

A machine authorizes once per server, following [identity](04-identity-and-access.md#agent-identities). An agent belongs to the member, not to a workspace: one key, one agent id, registered in each workspace the member grants it, with separate permissions in each.

1. In Issueyard, a member opens **Settings → Your agents → Authorize agent** (an account section) and enters a label ("Claude Code on alice-laptop"). Then the member picks the workspaces the agent may work in, from the workspaces this Switchboard owns where they are an owner, admin or member. "Workspaces I own" selects the ones they own. For each workspace the member picks an access level, the projects the agent may work in (**All projects** by default, or a selection), and whether the agent may post to GitHub (default off, P26). The member also picks how long the key stays valid: 1, 7, 30 (the default), 90 or 365 days, or a custom whole number of days from 1 to 365. Connect calls `POST /api/issueyard/agents/pairings {label}` with the member's Renown bearer token. The Switchboard refuses it with `NOT_OWNER` when it owns no workspace the member could grant. It stores a pending pairing in `agent_pairings`, which names no workspace, and answers `{pairingId, code, expiresAt}`. Connect shows the code, 10 characters from a 32-symbol alphabet (single use, valid 10 minutes; a member creates at most 20 pairings per hour), and the whole command to run, with a **Copy** button: `<bridge> pair <server URL> --code <CODE>`. In the desktop app, `<bridge>` is the app's Node and bundled bridge as absolute paths ([The bridge](#the-bridge)); in a browser it is `issueyard-mcp`, with a line saying the desktop app carries it.
2. On the machine where the agent runs, the member pastes and runs that command. The bridge shows the server URL and accepts `https` or `127.0.0.1` only. It generates a P-256 `did:key`, stores the private key ([The bridge](#the-bridge)), prints the key's fingerprint (the last 8 characters of the `did:key`), and calls `POST /api/issueyard/agents/pair {code, did, client: "issueyard-mcp", clientVersion}`, which answers `{pairingId}`.
3. While the dialog is open, Connect polls `GET /api/issueyard/agents/pairings/<pairingId>` with the member's token, which only the member who made the pairing may read: `{status: waiting | requested | approved | rejected | expired, fingerprint?, did?, client?, clientVersion?}`; Connect needs the `did` to open the Renown approval. Once the bridge has called `pair`, the status is `requested` and Issueyard shows the request with the same fingerprint, which the member matches against the bridge's before approving: "Claude Code on alice-laptop (…a1b2) wants to act for you in Acme and Beta." **Reject** calls `POST /api/issueyard/agents/pairings/<pairingId>/reject`, and the bridge's poll then answers `rejected`. **Approve** has the member sign a Renown credential that delegates that `did:key` to their address, the same authorization `ph login` asks for when it delegates the CLI's key; the Q8 spike records the Renown URL Connect opens for it. Connect adds `expiresInDays=<days>` with the lifetime the member picked. Renown's console page reads it (renown.id 1.18 and later), clamps it to 1–365 days, and asks the member to confirm any lifetime other than its default of 7 days. Renown always sets an expiry, and it and the Switchboard drop an expired credential, so no key lasts longer than 365 days. The agent's expiry is the credential's `expirationDate` ([Expiry and revocation](#expiry-and-revocation)). Pairing always needs this delegation, in a solo workspace too, so it always needs a connection to Renown: a desktop that is offline shows "Authorizing an agent needs a connection" and keeps the pending pairing until its code expires.
4. Connect calls the `approveAgent {pairingId, fingerprint, grants}` mutation ([18](18-index-api.md#administrative-mutations)), with one grant per chosen workspace. It checks that the caller made the pairing, that the fingerprint matches the key (`FINGERPRINT_MISMATCH`; five wrong fingerprints lock the pairing), that the caller is a member of every granted workspace and this Switchboard owns it, and that Renown holds the delegation (`DELEGATION_MISSING` otherwise). Then it dispatches `REGISTER_AGENT` in each granted workspace, under one agent id, with the label, key, member and that workspace's access level, projects, GitHub switch and default project, and marks the pairing used. No key is registered without the delegation. A grant that fails a check registers the key nowhere.
5. The bridge polls `GET /api/issueyard/agents/pair/<pairingId>` and receives `{status: pending | approved | rejected | expired}` and, once approved, the agent id, the member's address (the subject of its bearer tokens), and each granted workspace with its name, slug, access level and the unarchived projects its grant covers.
6. The bridge stores the connection (server URL, agent id, workspaces, key reference) and prints the MCP configuration for a project, or, with `--install`, adds it to the agent's client ([The bridge](#the-bridge)).

#### Starting from the terminal or the agent

A pairing can also start on the agent's side, as `gh auth login` does. Only steps 1 and 2 differ; the fingerprint check, the Renown delegation and `approveAgent` are the same.

1. `issueyard-mcp pair <server URL>` without `--code` generates the key and calls `POST /api/issueyard/agents/pair/start {did, client, clientVersion, label}`, which needs no token. The Switchboard stores a pairing with status `started`, the key, and no member, and answers `{pairingId, code, expiresAt, connectUrl}`; `connectUrl` is `ISSUEYARD_CONNECT_URL`, or null on a desktop. One address starts at most 20 pairings an hour; the 21st gets `429`. No member's view shows a `started` pairing.
2. The bridge prints the code and the fingerprint and opens the approval link: `issueyard://pair?server=<origin>&code=<CODE>&label=<label>` for a `127.0.0.1` server, which the desktop app registers, or `<connectUrl>/?pairAgent=<CODE>&label=<label>` for a hosted one. A server with neither gets no link, and the bridge says to enter the code under **Authorize agent** → **I have a pairing code**. `--no-open` only prints the link.
3. The link opens **Settings → Your agents** with the Authorize form in claim mode: the code, the label from the link, and the usual workspace pickers. The form says to approve only a pairing the member started themselves. The desktop app accepts only `issueyard://pair` links whose `server` is its own Switchboard. **Continue** calls `POST /api/issueyard/agents/pairings/claim {code, label}` with the member's Renown token. It refuses a member with nothing to grant (`NOT_OWNER`) and counts toward their 20 pairings an hour. It makes the pairing the member's and `requested`. A code that names no `started` pairing gets `404` naming nothing, and a member's 21st wrong code in an hour gets `429`.
4. From there it is step 3 of [Pairing](#pairing): the member types the fingerprint the bridge printed, which the form never fills in, and approves. The bridge's poll sees the approval and finishes as in steps 5 and 6.

The same flow runs inside an agent. `serve` on a machine with no key for its server lists one bridge-local tool, `iy_pair` (input: an optional `label`; it isn't in `tools.json`). The first call opens the pairing as above and answers the link, the code and the fingerprint, which the agent shows the member. The bridge polls in the background. Once the member approves, it stores the key as `pair` does, opens the workspace (`--workspace`, or the only one granted), lists the workspace's tools in place of `iy_pair` and sends `notifications/tools/list_changed`. With several workspaces and no `--workspace`, `iy_pair` answers which were granted and says to add `--workspace`. A machine that already has a key for the server never offers `iy_pair`, because pairing again would replace that key: a workspace its agent lacks is added under **Your agents**, which needs no new pairing.

A code the bridge started reaches the member from outside, so a stranger could start a pairing and ask a member to claim it, sending the fingerprint along. What stands in the way: the member must sign in and choose the workspaces, the code lives 10 minutes, wrong codes are counted, and the form warns against approving a pairing the member didn't start.

#### Connect Claude Code

For an agent on the same computer, the desktop app's Authorize form has a second action, **Connect Claude Code on this computer**. It opens a pairing as in step 1 (label default "Claude Code on <computer>"). Then the shell runs the bundled bridge with `pair <server> --code <CODE> --install claude --scope user [--workspace <slug>] --json` and returns the fingerprint from the bridge's `fingerprint` event. The page waits until the pairing is `requested` with that same fingerprint, and stops and rejects the pairing if another key requested it. Then it runs the Renown approval and calls `approveAgent` with the fingerprint. The bridge stores the key in the keychain and `~/.config/issueyard/servers/<host>.json` and runs `claude mcp add`, and the page shows the outcome. The fingerprint check is unchanged: the app started the process and read the fingerprint from its output, and `approveAgent` still compares it with the key. `--workspace` is the workspace on screen when it is granted, else the first granted, and is left out when the agent gets one workspace. The shell accepts only a `http://127.0.0.1:<port>` server, a code of the pairing alphabet, a client of `claude`, `codex` or `cursor` and a workspace slug. It stops a bridge that runs longer than 11 minutes, and every bridge at quit. A machine elsewhere pairs from its terminal.

The Renown delegation names the member and the key, not a workspace. So **Your agents** changes an agent's workspaces without a new pairing: `grantAgent` adds the agent to another workspace of the same Switchboard (`REGISTER_AGENT` with the same key and id, after checking the delegation again), or changes its access level, projects, GitHub switch or default project in one it works in (`UPDATE_AGENT`). **Remove** revokes it in one workspace (`revokeAgent`); a workspace it was removed from can't be granted again (`AGENT_REVOKED`), and the member pairs a new agent for it. A workspace created later isn't added on its own.

One machine holds one key per server. Several machines may work in one workspace, each with its own key, and their agents share one board. Workspaces on different Switchboards need one pairing each.

**The three endpoints the bridge calls before it has a key the Switchboard knows** take no bearer token: `POST …/agents/pair`, `POST …/agents/pair/start` and `GET …/agents/pair/<pairingId>`. The code (50 bits, single use, 10 minutes) guards the first and the pairing id (128 bits) the third. A wrong code names no pairing, so wrong codes are counted per source IP address, 20 per hour, and answered `429` beyond that. `start` registers nothing: its pairing does nothing until a signed-in member claims it and approves the key, and one address starts at most 20 an hour. None of them returns anything about a workspace before the member approves. All three are routes with `auth: "public"`, which `REQUIRE_AUTHENTICATED_CALLER` doesn't cover ([Q34](../spikes/q34/README.md), [14 §2](14-security.md#2-network-exposure)). Every other route of this spec needs a bearer token: the member's Renown token for `…/agents/pairings`, the agent's JWT for `/api/issueyard/mcp`.

**The paired URL must keep working.** The bridge stores the server URL it paired with and calls it for every tool. On a desktop that URL is `http://127.0.0.1:<port>`, and a Switchboard that finds its default port busy would move to the next free one, which silently breaks every paired agent. The desktop host therefore pins the port to `ISSUEYARD_SWITCHBOARD_PORT` ([02](02-architecture.md#hosts)). A hosted workspace is paired with its public URL. After a workspace moves to a cloud home, its agents are paired again against the new owner ([02](02-architecture.md#moving-a-workspace-to-a-cloud-home)).

### Attribution

Every write is signed by the key of the machine it came from, so it shows as the agent's label and its member: "Claude Code on alice-laptop (for Alice)". Two more records say which session wrote it:

- **`Actor.label`** on the comments, plans and plan comments a session writes, when the bridge was started with `--label` ([Project context](#project-context)). It renders as secondary text beside the author and never replaces the agent's name.
- **`agent_calls`**, a Switchboard table of call id, agent id, tool, label, operation ids and time. The activity timeline joins it, and it is the audit log of agent calls.

### Expiry and revocation

- **Settings → Your agents** lists the member's agents with each workspace grant, its access level and last call, and the credential expiry. **Settings → Agents** (a workspace section) lists every agent of the workspace with its member, access level, last call and expiry, for oversight; it pairs nothing. From 7 days before expiry an agent under Your agents shows **Renew**, which repeats the approval of [pairing](#pairing) for the same key: Connect opens a pairing for the agent (`POST …/agents/pairings` with its `agentId`), the member signs a new delegation, and `approveAgent`, given no grants, dispatches `UPDATE_AGENT` with the new expiry in every workspace that still grants the agent ([18](18-index-api.md#administrative-mutations)). Renew offers the same lifetimes as the Authorize form. The bridge needs no change. A call with an expired delegation fails with `denied: expired`, and its message says where to renew.
- The member who authorized an agent, or an admin of the workspace, can **Revoke** it in that workspace; **Revoke everywhere** under Your agents revokes it in every workspace. Removing a member revokes their agents in that workspace.
- `REVOKE_AGENT` sets `revokedAt` in one workspace, and the Switchboard drops the agent's prepared batches there and calls `subgraph.credentials.invalidateCredential(address, chainId, appDid)`. The MCP route answers `denied: revoked` in that workspace. Once no workspace on the Switchboard grants the key any more, the `agent-revocation` host plugin refuses its bearer on every other path, GraphQL and sync included: Renown still holds the delegation, so the Switchboard would admit the key again once its cache is dropped. While another workspace still grants the key, its bearer passes outside the MCP route, so a client that misuses its key could still sync operations into the workspace it was removed from, within its member's role there; **Revoke everywhere** closes that. Other replicas keep their credential cache until it expires, so the Switchboard checks expiry and revocation itself as well.
- Past operations keep their attribution and show "· revoked" after the agent's name.

## M4 entry tasks

Before any tool code is written, these are committed to this repository:

1. **`tools.json`**: the name, description, annotations and JSON Schemas of every tool's input and output ([Tools](#tools)).
2. **The plan-anchor sources and tests** that `@issueyard/plan-anchors` is ported from ([07](07-plans.md#anchors)), with their fixtures under `tests/fixtures/plan-anchors/` and the source commit in a `SOURCE` file.

## Acceptance criteria

Each criterion carries the milestone that delivers it ([README](README.md#build-order)).

1. [M4] `tools.json` holds an input schema and an output schema for every tool in [Tools](#tools). `tools/list` from the server equals it, and every tool result in the api tests validates against its output schema.
2. [M4] A bridge started with `--project IY` that calls `iy_issue_create` without a project creates the issue in that project, and its activity shows the agent's label and "(for <member>)". Started with `--label`, its comments carry the label as secondary text.
3. [M4] Every agent write in the operation history has `signer.user.address` = the member and `signer.app.key` = the agent's `did:key`. None is signed by the Switchboard key.
4. [M4] The bridge's `tools/list` shows a model neither `iy_commit`, nor `iy_attachment_upload`, nor the signing `_meta`.
5. [M4] A `read-only` session lists no write tools, and a write call returns `denied: access_level`.
6. [M8] A guest's agent can comment, and its `iy_issue_update` returns `denied: role`.
7. [M4] An agent moving a GitHub-linked issue to Done gets `denied: github_closed_line`; moving it to In Review succeeds.
8. [M4] With "may post to GitHub" off, `iy_issue_update` that sets the title and the priority of a tracked issue of a `TWO_WAY` repository returns `denied: github_posting` with `fields: ["title"]` and writes neither. The same call succeeds on a native issue and on a tracked issue of an `OFF` repository. On a tracked issue of an `IMPORT` repository a label change succeeds and a title change returns `denied: import_read_only`. `iy_comment_add` with `internal: false` on the tracked issue is denied, and with `internal: true` it succeeds.
9. [M4] With the switch off and `publishNewIssues` on, `iy_issue_create` without `publish` creates the issue and answers `published: false, publishReason: "github_posting"`; with `publish: true` it returns `denied: github_posting` and creates nothing. With the switch on and no `publish`, the issue is published.
10. [M4] `iy_plan_update` with an old revision and a body change returns `stale_revision` with expected and actual revisions and changes nothing.
11. [M4] Every write result carries `applied` and `failed`. With a reducer made to refuse the second of two operations of one call, the result isn't an error, lists one applied and one failed operation with its code, and the summary shows the state after the first.
12. [M4] The 61st write call of a session in one minute returns `rate_limited` with `retryAfter` and `bucket: "writes"`, and the 61st `iy_search` of a minute returns it with `bucket: "search"`. A `query` of 201 characters returns `invalid_input`.
13. [M4] `iy_issue_link` with `ref: "acme/api#30"` and with `url: "https://github.com/acme/api/pull/30"` produce the same link key, and the second call changes nothing. `ref: "acme/api/30"` returns `invalid_input`. The link has `closing: true`.
14. [M4] `iy_search` with `kinds: ["issue", "plan"]` and the query `IY-42/` lists that issue's plans. A plan is found by a word of its title and not by a word that appears only in its body.
15. [M4] `issueyard-mcp pair`, approved in Connect after the fingerprints match, ends with a stored key and prints an MCP configuration. `issueyard-mcp serve` started from that configuration lists the tools of the agent's access level.
16. [M4] Approving a pairing for which Renown holds no delegation fails with `DELEGATION_MISSING` and registers no agent, in a solo workspace too. No test configuration registers a key without a delegation.
17. [M4] With the enforcement settings of [14 §3](14-security.md#3-settings-per-shape) on, `POST …/agents/pair` and the pairing poll answer a caller without a bearer token, and every other route of this spec answers `401` without one.
18. [M4] With the pinned port held by another process, the desktop Switchboard doesn't start on another port ([15](15-deployment-and-operations.md#acceptance-criteria) criterion 4). Once the port is free and the stack restarts, a paired bridge's stored URL reaches the MCP route without pairing again.
19. [M4] `iy_issue_set_agent {working: true}` on a Todo issue sets the agent field, and the issue moves to In Progress once. After a person moves it back to Todo, it stays there.
20. [M4] After **Revoke** in the last workspace that grants it, the agent's next call fails with `denied: revoked`, its sync pushes are refused, and its past operations still show its name.
21. [M4] With the Switchboard stopped, the bridge returns `unavailable` for every `iy_*` tool.
22. [M4] A write tool given an attachment `path` outside the directories the bridge reads returns `invalid_input`, naming the absolute paths of the working directory and the temp directory, and uploads nothing. A file under an `--attachment-dir` uploads. With a client that declares `roots`, a file under a root uploads, and after `notifications/roots/list_changed` a file under the new root uploads. A file in the bridge's configuration directory is refused even under a root. The client's answer to the bridge's `roots/list` gets no error back.
23. [M5] `iy_issue_list {cycle: "current"}`, `iy_issue_update {cycle, initiative}` and the cycles in `iy_project_get` work. On an M4 server the same parameters return `invalid_input`.
24. [M8] On a self-hosted owner, pairing and the `iy_*` tools work over `https`. A device's replica Switchboard serves no MCP route, and a pairing URL that is neither `https` nor `127.0.0.1` is refused.
25. [M4] One pairing approved with two workspaces gives the bridge both: a session that names either one works in it, and a call that names none gets `400`. The two keep separate access levels, so a write in the read-only one returns `denied: access_level` while the other accepts it. `grantAgent` adds a third workspace without a new pairing. One bridge reaches all of them: its tools list an optional `workspace` argument, a bridge served with workspace A creates an issue in B with `workspace: "<B slug>"` and sends B's id in `X-Issueyard-Workspace` on both the prepare and the `iy_commit`, the same write named at the read-only workspace returns `denied: access_level` from the server, a slug the stored list lacks makes the bridge ask the server again before it returns `invalid_input` naming the granted slugs, and `not_found` for a key whose prefix is a project of another granted workspace names that workspace. `serve --lock-workspace` doesn't list the argument and refuses it, and `pair --install` with two workspaces names both. After **Remove** in one workspace, calls there return `denied: revoked` while the others keep working and the key's GraphQL bearer is still accepted, `grantAgent` back into it returns `AGENT_REVOKED`, and once it is removed from the rest the bearer is refused. An approval that names a workspace the member isn't in registers the key nowhere. A renewal renews every workspace and refuses grants.
26. [M4] An agent granted one project of a workspace that has two lists only that project in `iy_workspace_get`, gets `not_found` for an issue of the other, and `iy_issue_create` without a project creates in its project. After `grantAgent` sets it back to all projects, the other project's issue reads.
27. [M4] `issueyard-mcp pair` without a code opens a pairing that no member's view shows and that `POST …/agents/pair` can't spend. Once a member claims it with the code, types the fingerprint and approves it, the bridge stores the key and exits 0. A claim with a wrong code answers `404` naming no pairing, a member's 21st wrong code in an hour answers `429`, and one address's 21st `start` in an hour answers `429`. With `ISSUEYARD_CONNECT_URL` set, `start` answers it as `connectUrl`.
28. [M4] `pair --install claude` for an agent granted one workspace ends with `claude mcp add --scope user issueyard -- <node> <bridge> serve --workspace <slug>`, after removing a server of the same name. `--install codex --scope project` is refused before pairing starts. An install the client refuses exits 1 with `install_failed`, and the key stays stored.
29. [M4] `serve` on a machine with no key for its server lists only `iy_pair`. A call answers the code, the fingerprint and the link. After the member approves, the bridge sends `notifications/tools/list_changed`, lists the tools of the agent's access level, and a write works. On a machine whose key for the server isn't granted the `--workspace`, `serve` exits 2 without offering `iy_pair`.
30. [M4] `pair --json` writes only JSON events to stdout, `started`, `fingerprint`, `paired` and `installed` in that order for a pairing it opens, and `paired` carries the configuration that names the running Node and bridge.
31. [M7] The bundle `pnpm bridge:build` writes runs from a directory with no `node_modules`: it prints its usage, pairs with `--json`, names its own path in the configuration, and serves the agent's tools.
32. [M7] The Authorize dialog shows `<bridge> pair <server> --code <CODE>` with a Copy button. In the desktop app `<bridge>` is the app's Node and bundled bridge, each path quoted when it holds a space; in a browser it is `issueyard-mcp`.
33. [M7] **Connect Claude Code on this computer** approves the key whose fingerprint the shell's bridge printed, after the Renown approval, and shows the bridge's outcome. When another key requested the pairing, it stops before Renown and rejects the pairing.
34. [M4] With the bridge's `iy_commit` request failing at the network twice and then answered, one `iy_issue_create` returns one issue, and the project lists exactly one issue with that title. With its answer lost once and then answered `commit_running` five times before the result, the call returns the issue. With every attempt failing at the network, answered by a proxy's 502 or `server_error`, or answered `commit_running` until the deadline, the call returns `unavailable` with `details.prepareId` and "The write may have applied. Look before calling again.", and prepares nothing again, as it does when a repeat after a lost answer gets a proxy's 408. An answer whose body breaks off after its headers is repeated like a lost one, a `retryAfter` of 0 still waits 250 ms between repeats, and the write leaves one audit row. A commit that arrives after the batch expired, while an earlier commit has claimed it, gets `unavailable`; one that finds it unclaimed drops it, and the earlier commit then writes nothing and gets `prepare_expired`. Any other `unavailable` from `iy_commit`, such as a server that doesn't own the workspace or a committed write whose every item failed, is returned as it came after one send. A prepare or a read that fails at the network is sent once.
35. [M4] An agent granted two workspaces sees both in `iy_workspace_get`'s `workspaces` from a session in either, each with its slug, name, access level and granted projects, and `current` only on the session's own. A workspace limited to some projects lists only those, and no archived project is listed. A workspace whose grant was revoked or expired, or whose member left, isn't listed.
36. [M4] An admin's agent creates the label `portal` with `iy_label_create`, and `iy_project_get` lists it. Creating `Portal` again returns that label with `existing: true`, empty `applied` and `failed`, and writes no operation.
37. [M4] `iy_label_create` by an agent whose member has the member role returns `denied: role` and writes nothing. A read-only session doesn't list the tool. A project outside the agent's grant returns `not_found`.
38. [M4] `iy_project_get` answers `canCreateLabels`: true for an admin's `issues` agent and false for a member's. An unknown label name in `iy_issue_create` says "Create it with iy_label_create first." to the admin's agent and not to the member's.
39. [M4] `iy_issue_update` with `priority: "high"` sets the priority. `priority: "p1"` and `priority: "High"` return `invalid_input` with `field: "priority"`, a message that names `urgent`, `high`, `medium`, `low` and `none`, and those five in `allowed`, and change nothing. `iy_issue_unlink` with `kind: "commit"` returns `invalid_input` with `field: "kind"` and `pull_request`, `github_issue`, `branch` and `url` in its message and in `allowed`. Every `priority` in `tools.json`, input or output, lists the five values, and a link `kind` in `iy_issue_get`'s output lists the four kinds.
40. [M4] `iy_project_get` returns `settingsUrl`, an absolute URL on the same Connect origin as issue URLs whose path is the route of the project's repository settings (`/$workspace/$projectKey/settings/repositories`). No tool connects a repository.
41. [M4] `iy_issue_get` returns `{issue}` with the summary, description, relations, links, attachments, comments and activity inside `issue`, and its `issue.descriptionRevisionId` is the `expectedRevision` `iy_issue_update` accepts with a description. `iy_plan_get` returns `{plan, failedWrites}` with `title`, `body`, `attachments` and `comments` inside `plan`; with `revision`, it returns `{revision}` holding that revision's `title` and `body` and no `revisionId`.
42. [M4] The text of every error result, from the server and from the bridge, parses as JSON equal to its `structuredContent`. Every tool result in the api tests validates against `tools.json`.
43. [M4] `iy_issue_create` with a status name, in any case, sets that status, and its result, which waits up to 2 seconds for the number, carries the numbered key with `numberPending: false`. `iy_plan_create` with an attachment and `attachment-alias://` in its body stores the file on the issue and its ref in the body, and `iy_plan_get` lists it in `plan.attachments`. An unknown label name returns `invalid_input` naming the project's labels in its message and in `details.labels`.
44. [M4] Two `iy_issue_create` calls with the same `externalRef` give one issue: the second returns it with `existing: true` and empty `applied` and `failed`, and writes no operation. The create, `iy_issue_get` and `iy_issue_list` show the ref as `externalRef`, and `iy_issue_list {externalRef}` returns that issue alone. An archived issue still holds its ref, and a deleted one frees it.
45. [M4] Two creates with one `externalRef`, the second sent while the first's commit is held, give one issue: the second gets `unavailable` with `retryAfter: 1` and `reason: external_ref_pending`, which the bridge returns after one send, and a create after the first commit gets `existing: true`.
46. [M4] A ref whose batch expired, went stale or was dropped by a revocation, or whose `INIT_ISSUE` failed, is free again, and the next create with it makes an issue. A release never deletes a `final` row, and a commit that claims its batch before a drop makes the ref `final`.
47. [M4] `ext:vetra-code:T-280` resolves in `iy_issue_get`, `iy_issue_update` and `iy_issue_relate`, and still resolves after `iy_issue_move` to another project.
48. [M4] An `externalRef` in another form, such as `Vetra:T-1`, `vetra-code:` or one of 201 characters, returns `invalid_input`. A create whose ref an issue holds in a project outside the caller's grant returns `invalid_input` with "externalRef is in use." and `details` of `{field: "externalRef"}` alone, and `ext:` with that ref returns `not_found`.
49. [M4] A create with an `externalRef` and an `origin` of `createdAt`, `author` and `url` returns an issue whose `iy_issue_get` shows that `origin`, with `createdAt` as UTC, while the issue's `createdAt` is the time of the create and its `createdBy` the agent. A second create with the ref and another `origin` gets `existing: true`, and `iy_issue_get` still shows the first. A ref whose batch was dropped is free with no origin: a create with it and no `origin` returns an issue without one.
50. [M4] `origin` without `externalRef` returns `invalid_input` with `details: {field: "origin"}` and creates nothing, and so does an `origin` with no field, a `createdAt` that is neither a date nor a date-time with an offset, an `author` that is empty, blank or 201 characters, or a `url` that isn't `http` or `https` or is over 2,000 characters.
51. [M4] In a two-pass import, after both issues are created with their `externalRef`, `iy_issue_relate {issue: "ext:<A>", kind: "blocked_by", target: "ext:<B>"}` stores `BLOCKS` on B, and `iy_issue_get` shows the relation on both. An `ext:` ref that no issue holds returns `not_found` with `details: {kind: "externalRef", ref}` from `iy_issue_get` and `iy_issue_relate`, as an `ext:` ref held in a project outside the caller's grant does.
52. [M4] `iy_issue_create` with `relations: [{kind: "blocked_by", target: "PF-3"}]` writes the relation in the same call: one `iy_commit`, `ADD_RELATION` on PF-3 in `applied`, and `iy_issue_get` of the new issue shows it blocked by PF-3. A create with one unknown target among several, or with a target of `ext:` and its own `externalRef`, returns `not_found` or `invalid_input` with that item's `index` and creates nothing.
53. [M4] In a create batch whose `INIT_ISSUE` is refused, the operations on other issues aren't sent and are listed in `failed`, and the ref is free. When `INIT_ISSUE` applies and the relation is refused, the ref is `final` and `failed` lists the relation.

## Later

- MCP clients that can only speak HTTP and can't run the bridge (OAuth sign-in with keys held elsewhere).
- Agents with their own Renown address and role.
- A per-project switch that lets agents close and reopen GitHub-linked issues.
- Agents archiving issues.
- Plan bodies and plan comments in `iy_search`; v1 finds a plan by its ref or its title.
