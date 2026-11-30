# Open questions

This page lists what is still undecided. Part one is product defaults the specs chose that the product owner should confirm. Part two is Powerhouse behavior to verify on `6.3.0-dev.17` before the specs that depend on it are built. Part three records what has already been checked on the scaffolded project.

## Product questions

Each row is a default the specs already use. Changing one changes the spec named in the last column.

| # | Question | Default in the specs | Spec |
|---|---|---|---|
| P1 | Initiatives: workspace-level and spanning projects, or per project like It's a Plan? | Workspace-level, because Vetra Code projects map to repositories and one piece of work often spans several. | [09](09-planning.md) |
| P2 | One assignee (It's a Plan) or several? | Up to 10 assignees, to round-trip GitHub's assignees. | [05](05-tickets.md) |
| P3 | May agents close or reopen GitHub-linked tickets? | No. Vetra Code forbids it today, closing notifies people outside the workspace, and merged PRs already close tickets. | [10](10-agent-api-and-vetra-code.md) |
| P4 | May GitHub-linked tickets move to another project? | Not in v1; stop tracking first. A move would have to re-bind the issue to another repository. | [05](05-tickets.md) |
| P5 | Email and push delivery of notifications. The v1 scope answer included "email/push delivery". | Backlog. v1 has the in-app inbox and desktop notifications. Email needs SMTP on a hosted Switchboard, which the mainly-local setup doesn't have. | [11](11-notifications-and-dashboards.md) |
| P6 | Moving a local workspace to a hosted Switchboard. | Backlog. Powerhouse has no drive move, so it needs an export and import format. In v1, shared workspaces are created on the hosted Switchboard from the start. | [02](02-architecture.md#constraint-a-workspace-has-one-owner) |
| P7 | Who registers and owns the public "ticket-landia" GitHub App (device flow, client id shipped in the app)? | Needs an owner organization. Hosted teams register their own app for webhooks and installation tokens. | [08](08-github-sync.md) |
| P8 | Renown in-page sign-in needs a Privy app id and a WalletConnect project id. | Needs accounts owned by the team. Until then, Renown's redirect sign-in works. | [04](04-identity-and-access.md) |
| P9 | Vetra Code's web build: open ticket pages in a browser tab, or embed them? | Browser tab on web; embedded web view on desktop. | [10](10-agent-api-and-vetra-code.md) |
| P10 | Guest role in v1. | Offered only when in-document grants are enforceable (Q2); otherwise hidden. | [04](04-identity-and-access.md#fallback-if-the-grant-flags-arent-usable-on-dev17) |
| P11 | Should the desktop app offer a local key, so one person can use ticket-landia without a Renown account? Renown remains the identity for anything shared. | Yes, for solo local workspaces only. | [04](04-identity-and-access.md#local-key) |
| P12 | Can a project become restricted (or stop being restricted) after creation? | No in v1. It would copy every document to another drive with new ids and lose their history. | [04](04-identity-and-access.md#project-restriction) |
| P13 | Can admins delete other people's comments? | No in v1; authors only. | [03](03-domain-model.md#ticket-ticket-landiaticket) |

## Powerhouse behavior to verify

The research read the Powerhouse monorepo at `6.3.0-dev.13`. Check these on `6.3.0-dev.17` during M0, with small spikes. Each row names what changes if the answer is no.

| # | Question | If no | Specs |
|---|---|---|---|
| Q1 | Does a root-level `_app/$workspace` route coexist with Connect's `/d`, `/settings` and `$` 404? Six checks are listed in 12 §6.2. | Move workspace routes under `/w/$workspace`. | [12](12-design-system.md) |
| Q2 | Do the in-document grant flags (`documentDecisions` → `authEnforcement` → `authGroups`) work with `reactor-group` roster principals, on both Connect and Switchboard? | Use the fallback in 04: drive-level gate only, admin rules enforced in routes and UI, no guests. | [04](04-identity-and-access.md) |
| Q3 | Are the Switchboard permission tables (`DOCUMENT_PERMISSIONS_ENABLED`) usable? They are documented as "not yet available on production". | Shared workspaces rely on `ADMINS` plus a protected drive; no per-member network gate. | [04](04-identity-and-access.md) |
| Q4 | Can a processor read and rotate secrets in the workflow secret store? | Store GitHub tokens in an encrypted file under `.ph/`, keyed by the Switchboard's key. | [02](02-architecture.md#secrets), [08](08-github-sync.md) |
| Q5 | Does an operation keep its id when concurrent operations are reordered during a merge? | The notifier dedupes on a hash of (document, action id) instead of the operation id. | [11](11-notifications-and-dashboards.md) |
| Q6 | Do processors receive operations stored with a reducer error or a denied verdict? | "Changes that didn't apply" and `edit_not_applied` come only from the client's local list of its own operations. | [05](05-tickets.md), [11](11-notifications-and-dashboards.md) |
| Q7 | Is a pre-signed action accepted when other operations landed on the document between prepare and submit? | The MCP route re-prepares and asks the agent client to sign again. | [10](10-agent-api-and-vetra-code.md) |
| Q8 | Can Renown issue agent delegations longer than 7 days? | Agents renew weekly; Vetra Code shows a renewal prompt. | [10](10-agent-api-and-vetra-code.md) |
| Q9 | Does Renown in-page sign-in work inside an Electron partition (Vetra Code's embedded panel)? | Vetra Code opens ticket pages in the browser on desktop too. | [10](10-agent-api-and-vetra-code.md) |
| Q10 | Can the index subgraph push changes over a GraphQL subscription? | Keep polling `indexChanges` (1 s local, 3 s hosted). | [06](06-views-and-navigation.md) |
| Q11 | Does `local` scope sync to the Switchboard? The docs say no, the source says yes. | Nothing depends on it; the specs never put private data in `local`. | [02](02-architecture.md#secrets) |
| Q12 | Can a Switchboard replicate a drive from another Switchboard? | Confirmed constraint: Vetra Code talks to the Switchboard that owns the workspace. | [02](02-architecture.md#constraint-a-workspace-has-one-owner) |
| Q13 | Do the Tauri notification and badge APIs work in the generated desktop shell, and is `navigator.setAppBadge` available in target browsers? | No badge on that platform; desktop notifications fall back to the browser Notification API. | [11](11-notifications-and-dashboards.md) |
| Q14 | Does Connect's Inter build keep the `cv05`, `cv08` and `zero` features? | Load the upstream Inter build in the host stylesheet. | [12](12-design-system.md) |
| Q15 | Can Vetra Cloud host a custom Connect build? | Teams self-host the Connect build next to their Switchboard (Docker). | [02](02-architecture.md#shared-hosted-switchboard) |
| Q16 | Does a board of 2,000 tickets meet the budgets in 06 with the index subgraph over GraphQL? | Run the index processor in the browser (`in-process` backend) for live local queries. | [06](06-views-and-navigation.md) |

## GitHub facts not verified

From [08](08-github-sync.md#failure-modes-and-limits). The design handles either answer, so none of these blocks M3:

- Whether a user token can read a public repository where the app isn't installed.
- Whether a GitHub App can have more than one webhook URL.
- Whether adding a label that doesn't exist to an issue creates it.
- GitHub's maximum issue title and body lengths.
- Whether 10 assignees is a per-issue or per-request cap.
- Whether an issue's `updated_at` changes when a comment is added or deleted.
- Whether an issue keeps its `node_id` after a transfer.
- Which `state_reason` GitHub sets when a merged PR closes an issue.
- Whether closing as `duplicate` needs extra input.
- What happens to existing user tokens when a user revokes the app.

## Already checked on 6.3.0-dev.17

Checked on 2026-11-30 against the scaffolded project in this repository:

- `ph init --version 6.3.0-dev.17` scaffolds the project; `ph-cli --version` reports `6.3.0-dev.17`; `pnpm tsc` passes; `pnpm test` runs.
- Every `@powerhousedao/*` package and `document-model` are pinned exactly to `6.3.0-dev.17`.
- The scaffold has `hosts/connect` (with the `generic` plugin and a `worker` reactor backend), `hosts/switchboard`, `hosts/desktop` (in-process Switchboard plus Connect), `hosts/vetra`, `hosts/cli` and `hosts/assistant`, as the research described.
- `@powerhousedao/reactor-api` exports `defineIndexSubgraph`.
- `@powerhousedao/reactor` contains the `documentDecisions`, `authEnforcement`, `authGroups` and `authConditions` flags and `MAX_SKIP_THRESHOLD = 1000`. Present, not yet tested (Q2).
- `@powerhousedao/reactor-drive` is installed.
- The Powerhouse docs for this version are installed at `node_modules/@powerhousedao/ph-cli/dist/docs/` (start at `README.md`), as `AGENTS.md` says. The agent skills `ph init` copied into `.agents/skills/` and `.claude/skills/` were removed as outdated; the docs are the reference.
