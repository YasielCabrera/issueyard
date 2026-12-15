# Issueyard specifications

Issueyard is an issue tracker for people and coding agents. It looks and works like [It's a Plan](https://itsaplan.dev), syncs both ways with GitHub issues, supports native issues, gives agents an MCP server, and is built on Powerhouse `6.3.0-dev.20` with Renown as the identity provider.

This folder holds the product and technical specs for v1 and the backlog after it. v1 ships in two steps: the desktop release (M7), for one person on one machine, and the hosted release (M9), which adds accounts on several devices, teams and sharing (D28). Read this page first, then the feature inventory, then the architecture and domain model. Every other spec builds on those two. Specs 14 to 17 hold the cross-cutting rules: security, deployment and operations, testing, engineering conventions. Spec 18 holds the index subgraph's API, which the other specs cite for signatures. Every feature spec opens with a Summary or Decisions table and ends with Acceptance criteria and Later.

## Goals

- **A system of record for agents.** Agents create issues, write plans and read reviews through an MCP server. Any MCP client connects to it: a project names the `issueyard-mcp` bridge in its MCP configuration (D24).
- **Two-way GitHub sync.** GitHub issues import as issues. Edits made in Issueyard (title, body, labels, state, assignees, comments) go back to GitHub. Native issues stay local until someone publishes them as GitHub issues.
- **Native issues.** Issues that never touch GitHub are first-class.
- **Many projects per workspace.** Each project has its own key (`IY-42`), workflow statuses, labels and GitHub repositories.
- **Local first, on every device.** The app runs on the user's machine and keeps working offline. A solo user needs nothing else: the desktop's own Switchboard is the account's home and owns its workspaces. One account uses several desktops through a cloud home: a hosted Switchboard that the user or their team runs themselves (D19) owns the workspaces, and each desktop's Switchboard keeps a synced replica. A team shares a workspace the same way, through the team's hosted Switchboard. A workspace that started on one desktop can move to a cloud home later (D20).
- **It's a Plan's look and interaction model**, rebuilt on Powerhouse.

## Non-goals for v1

- Running AI agents inside Issueyard. Agents run in their own tools and reach Issueyard over MCP. It's a Plan's hosted agents, schedules and agent chat are out of scope.
- Changes to any MCP client. Vetra Code and every other client connect through the bridge, and what a client builds around the tools is its own project (D24).
- Importing issues from Vetra Code (D25).
- Docs pages and sticky-note boards (backlog).
- Issue trackers other than GitHub (backlog).
- Email, Slack, Telegram or web push delivery of notifications (backlog; v1 has an in-app inbox and desktop notifications).

## Decisions

| # | Decision | Source |
|---|---|---|
| D1 | Hierarchy is Workspace → Project → Issue. No team layer. | User answer |
| D2 | GitHub access uses a GitHub App where it works, with user tokens from the device flow. The app runs mainly locally, so sync polls GitHub; webhooks are an optional speed-up on a hosted Switchboard. | User answer |
| D3 | v1 includes the core tracker plus Planning (cycles, initiatives, timeline, calendar), Notifications and Dashboards. Docs and notes boards go to the backlog. | User answer |
| D4 | Superseded by D24. It said that v1 fully replaces Vetra Code tickets. | User answer |
| D5 | Issue identifiers are `KEY-n`, numbered per project, never reused. The project key is fixed once the first issue is numbered. | Research: [Vetra Code inventory §11](#sources) |
| D6 | One Powerhouse document per issue and per plan. Numbers are assigned by a single allocator on the Switchboard that owns the workspace drive. | [Architecture](02-architecture.md) |
| D7 | The UI is our own Connect host (custom layout and routes) styled with It's a Plan's tokens on shadcn components. | [Architecture](02-architecture.md), [Design system](12-design-system.md) |
| D8 | Powerhouse packages stay pinned exactly to one version, `6.3.0-dev.20` since 2026-12-09 (`ph init` wrote `6.3.0-dev.17`). A `~6.3.0` range would exclude the prerelease and `^` would accept the breaking 6.4, so neither is used. Models are written code-first (`defineDocumentModel`). Run hosts with `ph run <host>`. | Powerhouse 6.3 release notes |
| D9 | Issue numbers are per project, with no limit on the number of issues: each issue gets a unique number in its project, numbers only grow, and none is used twice. The registry is the allocator's table on the owner plus the numbers each issue carries, its former ones included. The project document holds no entry per issue, only `numberFloor` and each repository's last sync error, so it doesn't grow with issues. Decided again on 2026-12-02, after Q17 measured where a growing document stops syncing. | [13 P14, P32](13-open-questions.md#product-questions), [02](02-architecture.md#identifiers-and-the-allocator) |
| D10 | Documents are deleted only through a Switchboard mutation that checks the role rule for each kind; Connect and MCP never delete a document directly. | [13 P18](13-open-questions.md#product-questions) |
| D11 | The status move when an agent starts on an issue is made by the automation processor, not by the MCP route. | [13 P20](13-open-questions.md#product-questions) |
| D12 | Each account has a home Switchboard that holds its registry of workspaces and devices. Every workspace has one owner Switchboard that runs its authoritative jobs; every other Switchboard that holds the drive is a read-only replica. Desktops replicate; browsers attach the owner directly. | [02](02-architecture.md#deployment-shapes) |
| D13 | There is no local key. Every desktop runs the fleet's enforcement flags so it can replicate; a solo user signs in with Renown once and works offline afterwards, also after a restart with no network: the local Switchboard verifies signers from the credentials it verified online and kept ([04](04-identity-and-access.md#offline-and-credential-expiry), Q23). | [13 P25](13-open-questions.md#product-questions) |
| D14 | An agent may post to GitHub (non-internal comments, publishing) only when its pairing turned that switch on; the default is off. D23 extends the switch to synced fields. | [13 P26](13-open-questions.md#product-questions) |
| D15 | Admins can redact one comment for erasure requests (`REDACT_COMMENT`); ordinary comment deletion stays with authors. | [13 P27](13-open-questions.md#product-questions) |
| D16 | Per-person preferences, favorites, recent issues and tab order live in the account document and follow the account to every device and workspace. Personal auto-watch is the one exception (D22). | [13 P28](13-open-questions.md#product-questions) |
| D17 | Telemetry is off. D27 withdraws the opt-in crash reports this decision first allowed. | [13 P29](13-open-questions.md#product-questions) |
| D18 | Access control is built first. M0 runs the final enforcement flags and the desktop settings of [14 §3](14-security.md#3-settings-per-shape). M1 adds the account model with a solo home drive, onboarding's create-workspace page, rosters with the creator as owner, the index subgraph skeleton with the administrative mutations, a minimal `issue-index` and one plain project issue list. M8 keeps hosted homes, replicas, devices, invitations, restricted projects, roster sync and the workspace move. No flag is ever turned on over existing data. | [13 P33](13-open-questions.md#product-questions) |
| D19 | The cloud home is self-hosted in v1. Each multi-device user or team runs their own hosted Switchboard (Postgres, S3, TLS, their own GitHub App). The desktop build ships no prefilled home URL. A hosted Switchboard has an account allowlist (`ISSUEYARD_ALLOWED_ACCOUNTS`; empty means any authenticated account may create an account and workspaces). There is no first-party service. | [13 P34](13-open-questions.md#product-questions) |
| D20 | A workspace owned by a desktop can move one way to a cloud home ("Move workspace to a cloud home", M8). The cloud Switchboard replicates the drive, an owner-signed `SET_SWITCHBOARD` operation hands over ownership, the private tables rebuild from documents, and GitHub connections and agents are authorized again. The same operation rotates a lost or changed bot key. Cloud-to-desktop and cloud-to-cloud moves stay in the backlog. | [13 P35](13-open-questions.md#product-questions) |
| D21 | If the authorization spikes fail (Q2, Q3, Q20), shared workspaces still ship in **trusted-team mode**: the drive gate decides who is in, every member can write everything, roles are advisory and the UI says so, there are no guests and no restricted projects, and the bot uses a dedicated signer granted per drive. Neither the bot nor a member ever goes into `ADMINS`. | [13 P36](13-open-questions.md#product-questions) |
| D22 | Personal auto-watch is per workspace: `MemberProfile.autoWatch` (null follows `WorkspaceSettings.autoWatch`), written by the `setAutoWatch` mutation. The `notifications.autoWatch` key leaves `account.preferences`. A stated exception to D16. | [13 P37](13-open-questions.md#product-questions) |
| D23 | The agent switch "may post to GitHub" (D14) also gates an agent's edits to the synced fields (title, description, labels, assignees, state) of a tracked `TWO_WAY` issue. With the switch off the MCP route returns `denied: github_posting`. Native issues and internal comments are unaffected. | [13 P38](13-open-questions.md#product-questions) |
| D24 | Issueyard is a standalone product. Any MCP client connects to its MCP server per project, through the `issueyard-mcp` bridge, and Vetra Code is one such client. The specs describe no change to a client application and no hook that only one client could call: no hidden host tools, no thread links, no deep links into another application, no embed mode. D30 narrows the rule on links. | [13 P39](13-open-questions.md#product-questions) |
| D25 | Issueyard doesn't import issues from Vetra Code. There is no importer, no import operation and no legacy `T-n` ref. | [13 P40](13-open-questions.md#product-questions) |
| D26 | v1 signs people in with an Ethereum wallet through Renown's redirect sign-in. Every node reads credentials from Renown. Sign-in with email or Google and in-page sign-in are in the backlog. | [13 P41](13-open-questions.md#product-questions) |
| D27 | v1 sends no crash reports and has no switch for them. Opt-in crash reports are in the backlog. | [13 P42](13-open-questions.md#product-questions) |
| D28 | The desktop release comes before sharing. M7 releases the local-only desktop app; M8 adds hosted homes, devices, invitations and sharing; M9 hardens and releases the hosted images. | [13 P43](13-open-questions.md#product-questions) |
| D29 | An automation move that an agent's operation set off (linking an already-merged pull request, closing a native parent of tracked sub-issues) happens in Issueyard but is not sent to GitHub until a member sends it. It applies to every agent, like the closed line. | [13 P45](13-open-questions.md#product-questions) |
| D30 | Narrows D24's "no deep links" rule. An agent may report its own session id, tool, computer, folder and a link that reopens its session. An `https` link opens in a browser from any computer. Every other target opens only on the computer the session runs on: the tool's own thread link, or a resume command built only from Issueyard's own table. The person confirms first. They may choose to skip that for a tool's own way, but never for an `https` link. The desktop shell checks everything again in Rust, the computer included. The user decided this on 2026-12-14, when they asked to ship variant K. | User answer, 2026-12-14 |

## Specs

| File | Covers |
|---|---|
| [01-feature-inventory.md](01-feature-inventory.md) | Every feature from Vetra Code and It's a Plan, plus new ones, with its release and owning spec |
| [02-architecture.md](02-architecture.md) | How Issueyard maps onto Powerhouse: hosts, drives, document models, processors, subgraphs, sync, deployment |
| [03-domain-model.md](03-domain-model.md) | Document models, fields, enums, operations, identifiers, index tables |
| [04-identity-and-access.md](04-identity-and-access.md) | Renown sign-in, members, roles, project access, agent identities, enforcement |
| [05-issues.md](05-issues.md) | Issue fields, lifecycle, statuses, comments, relations, attachments, archive, move |
| [06-views-and-navigation.md](06-views-and-navigation.md) | Board, table, timeline, calendar, saved views, filters, search, command palette, shortcuts |
| [07-plans.md](07-plans.md) | Plans with revisions, review status and anchored comments |
| [08-github-sync.md](08-github-sync.md) | Two-way GitHub issue sync, PR linking and PR-driven automation |
| [09-planning.md](09-planning.md) | Cycles and initiatives |
| [10-agent-api.md](10-agent-api.md) | MCP server and its tools, the `issueyard-mcp` bridge, agent identity and attribution, limits on agents |
| [11-notifications-and-dashboards.md](11-notifications-and-dashboards.md) | Inbox, watchers, mentions, dashboards and widgets |
| [12-design-system.md](12-design-system.md) | Tokens, app shell, screens and routes |
| [13-open-questions.md](13-open-questions.md) | Open product questions and Powerhouse behavior to verify on `6.3.0-dev.17` |
| [14-security.md](14-security.md) | Trust boundaries, network exposure, settings per shape, authorization invariants, secrets, input handling, API limits, retention |
| [15-deployment-and-operations.md](15-deployment-and-operations.md) | Installables, configuration, storage, backup and restore, upgrades and version skew, monitoring, operator procedures |
| [16-testing-and-verification.md](16-testing-and-verification.md) | Test layers, shared harnesses and seed data, reference machine, CI jobs, the spike table with one procedure per open question |
| [17-engineering-conventions.md](17-engineering-conventions.md) | Repository and package layout, naming, error catalog, UI strings, logging, configuration keys, telemetry, MCP tool descriptions |
| [18-index-api.md](18-index-api.md) | The index subgraph's GraphQL schema, error convention and endpoint routing |

## Build order

Each milestone ends in something a person can run and check. The spikes that gate M0 and M1 run first, in the order of the spike table in [16](16-testing-and-verification.md#spikes). Each spike unlocks a spec's main path or its fallback, and [13](13-open-questions.md#spike-outcomes-and-what-ships) records which feature set ships for each outcome.

The [implementation roadmap](../roadmap.md) groups the milestones into six chunks, one pull request each, and says what each chunk waits for.

Every acceptance criterion starts with the milestone that delivers it, for example `1. [M1] …`. The `criteria` check enforces only the tags at or below the current milestone ([16](16-testing-and-verification.md#ci-jobs)).

| Milestone | Delivers | Specs |
|---|---|---|
| M0 Scaffold | `ph init` project on `6.3.0-dev.17`; custom Connect host with the empty shell; Renown sign-in; `desktop` host bound to loopback with the final enforcement flags and the [14 §3](14-security.md#3-settings-per-shape) settings; desktop bootstrap ([15](15-deployment-and-operations.md#desktop-bootstrap)); the scaffold edit checklist ([02](02-architecture.md#scaffold-edits-m0-checklist)); the spikes in the order of 16; test harnesses; CI jobs with milestone-scoped criteria; an approved reference capture of the empty shell | 02, 04, 12, 14, 15, 16, 17 |
| M1 Issues | Account model, solo home drive and `account.preferences`; onboarding with create workspace; Workspace, Project and Issue models; rosters with the creator as owner; index subgraph skeleton with the administrative mutations (`createAccount`, `createWorkspace`, `createProject`, `setProjectKey`, `deleteWorkspaceDocument`, `setHandle`) and `resolveRef`; minimal `issue-index` (projects, statuses, labels, members, issues, assignees, labels, relations) and one plain project issue list; number allocator; workspace and project settings screens; attachment service; create and edit issues; statuses, labels, priority, assignees, estimate, dates, sub-issues, relations, links; comments; activity; archive, delete, move; undo; changes that didn't apply; automation cleanup after status, label and document deletion; approved reference screenshots of the issue panel and the General settings page | 02, 03, 04, 05, 12, 18 |
| M2 Views | The rest of `issue-index` and the index queries of 18; board, table, filters, display options, saved views, search, command palette, shortcuts, bulk edit; the approved reference screenshot of the board | 06, 18 |
| M3 GitHub | Device-flow sign-in, repository binding, import, two-way sync, publish, PR linking and automation (solo and user-token paths, which include installing the app and reading its installations with the user's token; installation tokens, that is `APP_INSTALLATION` connections, and webhooks are M8) | 08 |
| M4 Agents | Plans, domain MCP server, the `issueyard-mcp` bridge, agent identities | 07, 10 |
| M5 Planning | Cycles, initiatives, timeline and calendar views; the cycle and initiative parameters of the MCP tools | 09, 06, 10 |
| M6 Inbox and dashboards | Notifications, watchers, mentions, desktop notifications, dashboards | 11 |
| M7 Desktop release | The first release, local only: one person, one machine, the desktop's own Switchboard as home. Desktop installers, OS code signing and signed updates; the production GitHub App's client id in the build; the model upgrade path; the client version check; the release checklist | 03, 08, 14, 15, 16, 17 |
| M8 Accounts and sharing | Self-hosted home Switchboard and its image; account registry across devices; desktop replicas; devices; invitations; guests and restricted projects, or trusted-team mode (D21); roster sync; GitHub App installation tokens and webhooks; "Move workspace to a cloud home" (D20) | 02, 03, 04, 08, 12, 14, 15 |
| M9 Hosted release | Hardened hosted images, backup and restore drill, monitoring, the [Run your own home](15-deployment-and-operations.md#run-your-own-home) walk-through, the release checklist again | 15, 16 |
| M10 Tuning | The [tuning pass](../roadmap.md#tuning-pass): the criteria whose whole content is a time or size budget, measured and tuned once every feature exists | 06, 16 |

## Prerequisites

Several milestones wait on things outside this repository: a development GitHub App and a sandbox organization, the production GitHub App, code-signing certificates, a reference self-hosted deployment, the approver of the reference screenshots. [13](13-open-questions.md#prerequisites) lists each one with the milestone it blocks and where it stands. M0 to M7 need no hosted Switchboard: the desktop release (M7) runs locally only, and a workspace made on it can move to a cloud home once M8 ships (D20).

## Glossary

| Term | Meaning |
|---|---|
| Workspace | The top-level container people share. One Powerhouse drive, plus one drive per restricted project. |
| Account | A Renown address. It has a home Switchboard, a registry of the workspaces it belongs to, and registered devices. |
| Home | The Switchboard that holds an account's registry and owns the account's personal workspaces. The desktop's own Switchboard for a solo user. A self-hosted cloud Switchboard for anyone with more than one device (D19). A solo workspace can move to a cloud home later (D20). |
| Owner | The Switchboard that owns a workspace drive and runs its authoritative jobs: allocator, GitHub sync, notifier, automation, MCP server. |
| Replica | A Switchboard that syncs a workspace drive from its owner and serves it to its own Connect, running only the read-only index on it. Every desktop app is one. |
| Project | A group of issues with one key, one workflow and zero or more GitHub repositories. |
| Issue | A unit of work. Native, or linked to one GitHub issue. |
| Plan | A Markdown document attached to an issue that an agent writes and a person reviews. |
| Key | The project prefix in issue identifiers, for example `IY` in `IY-42`. |
| Status | A workflow state of a project, belonging to one of five categories. |
| Switchboard | Powerhouse's Node server. It owns drives, runs processors, serves GraphQL, MCP and HTTP routes. |
| Connect | Powerhouse's browser app. Issueyard ships its own Connect build. |
| Renown | Powerhouse's identity service. Users are Ethereum addresses; apps act for them with delegated keys. |
| Processor | Switchboard code that reacts to document operations, for example to index issues or push changes to GitHub. |
| Signer | The identity recorded on every operation: the user's address plus the app key that signed it. |
| Drive | Powerhouse's unit of sharing and sync: a document that lists other documents. A workspace is one drive, plus one per restricted project. |
| Roster | A `powerhouse/reactor-group` document that lists the addresses holding a role. |
| Restricted project | A project whose issues only its roster may see; it lives in its own drive. |
| Index | The relational tables the `issue-index` processor builds from documents, served by the index subgraph. Lists, boards and search read it. |
| Allocator | The owner's processor that assigns issue and plan numbers and reserves project keys. |
| Bot | The owner Switchboard acting as a signer. A signer is the bot when its app key equals `workspace.switchboard.appKey`; the address never identifies it. |
| Trusted-team mode | The feature set that ships when the authorization spikes fail (D21): the drive gate decides who is in, every member can write everything, roles are advisory, and there are no guests or restricted projects. |
| Provisional key | `IY-·k3f9`: the key shown until the allocator assigns a number. |

## Sources

The specs are based on these research notes, kept outside the repository:

- Vetra Code tickets inventory, from `/home/yasiel/cabyas/vetra-code` at commit `18b1945357`.
- It's a Plan feature and design inventory, from `github.com/croffasia/itsaplan` (shallow clone of `main`, 2026-11-30).
- Powerhouse data and runtime layer, and Connect and Renown, from the Powerhouse monorepo docs at `6.3.0-dev.13`. The project targets `6.3.0-dev.17`; items to re-check are listed in [open questions](13-open-questions.md).

For Powerhouse APIs and project conventions, the docs installed with the project are authoritative: `node_modules/@powerhousedao/ph-cli/dist/docs/README.md` and the pages it lists. Where a spec disagrees with them, follow the docs and update the spec.

It's a Plan is AGPL-3.0. Issueyard copies its look and feature set, not its code. Do not paste It's a Plan source into this repository.
