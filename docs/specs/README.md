# ticket-landia specifications

ticket-landia is a ticket tracker that replaces the tickets feature of Vetra Code. It looks and works like [It's a Plan](https://itsaplan.dev), syncs both ways with GitHub issues, supports native tickets, and is built on Powerhouse `6.3.0-dev.17` with Renown as the identity provider.

This folder holds the product and technical specs for the first release (v1) and the backlog after it. Read this page first, then the feature inventory, then the architecture and domain model. Every other spec builds on those two.

## Goals

- **Replace Vetra Code tickets completely.** Agents keep creating tickets, writing plans and reading reviews through an MCP server. Existing Vetra Code tickets migrate over.
- **Two-way GitHub sync.** Issues import as tickets. Edits made in ticket-landia (title, body, labels, state, assignees, comments) go back to GitHub. Native tickets stay local until someone publishes them as issues.
- **Native tickets.** Tickets that never touch GitHub are first-class.
- **Many projects per workspace.** Each project has its own key (`TL-42`), workflow statuses, labels and GitHub repositories.
- **Local first.** The app runs mainly on the user's machine, like Vetra Code. A team can share a workspace through a hosted Switchboard.
- **It's a Plan's look and interaction model**, rebuilt on Powerhouse.

## Non-goals for v1

- Running AI agents inside ticket-landia. Vetra Code is the agent runtime; ticket-landia is the system of record it talks to. It's a Plan's hosted agents, schedules and agent chat are out of scope.
- Docs pages and sticky-note boards (backlog).
- Issue trackers other than GitHub (backlog).
- Email, Slack, Telegram or web push delivery of notifications (backlog; v1 has an in-app inbox and desktop notifications).

## Decisions

| # | Decision | Source |
|---|---|---|
| D1 | Hierarchy is Workspace → Project → Ticket. No team layer. | User answer |
| D2 | GitHub access uses a GitHub App where it works, with user tokens from the device flow. The app runs mainly locally, so sync polls GitHub; webhooks are an optional speed-up on a hosted Switchboard. | User answer |
| D3 | v1 includes the core tracker plus Planning (cycles, initiatives, timeline, calendar), Notifications and Dashboards. Docs and notes boards go to the backlog. | User answer |
| D4 | v1 fully replaces Vetra Code tickets. Features that depend on living inside Vetra Code (live thread status, right-panel editing) are lost or reduced; see [Agent API and Vetra Code](10-agent-api-and-vetra-code.md#what-vetra-code-loses). | User answer |
| D5 | Ticket identifiers are `KEY-n`, numbered per project, never reused. The project key is fixed once the first ticket is numbered. Vetra Code's `T-42` numbering is not kept because it changes when a ticket's first project changes. | Research: [Vetra Code inventory §11](#sources) |
| D6 | One Powerhouse document per ticket and per plan. Numbers are assigned by a single allocator on the Switchboard that owns the workspace drive. | [Architecture](02-architecture.md) |
| D7 | The UI is our own Connect host (custom layout and routes) styled with It's a Plan's tokens on shadcn components. | [Architecture](02-architecture.md), [Design system](12-design-system.md) |
| D8 | Powerhouse packages stay pinned exactly to `6.3.0-dev.17` (as `ph init` wrote them) or to `~6.3.0`, never `^`. Models are written code-first (`defineDocumentModel`). Run hosts with `ph run <host>`. | Powerhouse 6.3 release notes |

## Specs

| File | Covers |
|---|---|
| [01-feature-inventory.md](01-feature-inventory.md) | Every feature from Vetra Code and It's a Plan, plus new ones, with its release and owning spec |
| [02-architecture.md](02-architecture.md) | How ticket-landia maps onto Powerhouse: hosts, drives, document models, processors, subgraphs, sync, deployment |
| [03-domain-model.md](03-domain-model.md) | Document models, fields, enums, operations, identifiers, index tables |
| [04-identity-and-access.md](04-identity-and-access.md) | Renown sign-in, members, roles, project access, agent identities, enforcement |
| [05-tickets.md](05-tickets.md) | Ticket fields, lifecycle, statuses, comments, relations, attachments, archive, move |
| [06-views-and-navigation.md](06-views-and-navigation.md) | Board, table, timeline, calendar, saved views, filters, search, command palette, shortcuts |
| [07-plans.md](07-plans.md) | Plans with revisions, review status and anchored comments |
| [08-github-sync.md](08-github-sync.md) | Two-way GitHub issue sync, PR linking and PR-driven automation |
| [09-planning.md](09-planning.md) | Cycles and initiatives |
| [10-agent-api-and-vetra-code.md](10-agent-api-and-vetra-code.md) | MCP server, agent attribution, Vetra Code changes, migration |
| [11-notifications-and-dashboards.md](11-notifications-and-dashboards.md) | Inbox, watchers, mentions, dashboards and widgets |
| [12-design-system.md](12-design-system.md) | Tokens, app shell, screens and routes |
| [13-open-questions.md](13-open-questions.md) | Open product questions and Powerhouse behavior to verify on `6.3.0-dev.17` |

## Build order

Each milestone ends in something a person can run and check.

| Milestone | Delivers | Specs |
|---|---|---|
| M0 Scaffold | `ph init` project on `6.3.0-dev.17`, custom Connect host with the empty It's a Plan shell, Renown sign-in, `desktop` host running locally | 02, 04, 12 |
| M1 Tickets | Workspace, Project and Ticket models; number allocator; create and edit tickets; statuses, labels, priority, assignees; comments; activity | 03, 05 |
| M2 Views | `ticket-index` processor and index subgraph; board, table, filters, display options, saved views, search, command palette, shortcuts, bulk edit | 06 |
| M3 GitHub | Device-flow sign-in, repository binding, import, two-way sync, publish, PR linking and automation | 08 |
| M4 Agents | Plans, domain MCP server, agent identities, Vetra Code switch-over, Vetra Code ticket migration | 07, 10 |
| M5 Planning | Cycles, initiatives, timeline and calendar views | 09, 06 |
| M6 Inbox and dashboards | Notifications, watchers, mentions, desktop notifications, dashboards | 11 |
| M7 Sharing | Hosted Switchboard workspaces, invitations, roles and project restriction enforced on the server | 04, 02 |

## Glossary

| Term | Meaning |
|---|---|
| Workspace | The top-level container people share. One Powerhouse drive. |
| Project | A group of tickets with one key, one workflow and zero or more GitHub repositories. |
| Ticket | A unit of work. Native, or linked to one GitHub issue. |
| Plan | A Markdown document attached to a ticket that an agent writes and a person reviews. |
| Key | The project prefix in ticket identifiers, for example `TL` in `TL-42`. |
| Status | A workflow state of a project, belonging to one of five categories. |
| Switchboard | Powerhouse's Node server. It owns drives, runs processors, serves GraphQL, MCP and HTTP routes. |
| Connect | Powerhouse's browser app. ticket-landia ships its own Connect build. |
| Renown | Powerhouse's identity service. Users are Ethereum addresses; apps act for them with delegated keys. |
| Processor | Switchboard code that reacts to document operations, for example to index tickets or push changes to GitHub. |
| Signer | The identity recorded on every operation: the user's address plus the app key that signed it. |

## Sources

The specs are based on these research notes, kept outside the repository:

- Vetra Code tickets inventory, from `/home/yasiel/cabyas/vetra-code` at commit `18b1945357`.
- It's a Plan feature and design inventory, from `github.com/croffasia/itsaplan` (shallow clone of `main`, 2026-11-30).
- Powerhouse data and runtime layer, and Connect and Renown, from the Powerhouse monorepo docs at `6.3.0-dev.13`. The project targets `6.3.0-dev.17`; items to re-check are listed in [open questions](13-open-questions.md).

For Powerhouse APIs and project conventions, the docs installed with the project are authoritative: `node_modules/@powerhousedao/ph-cli/dist/docs/README.md` and the pages it lists. Where a spec disagrees with them, follow the docs and update the spec.

It's a Plan is AGPL-3.0. ticket-landia copies its look and feature set, not its code. Do not paste It's a Plan source into this repository.
