# Feature inventory

This is the full list of features found in Vetra Code's tickets and in It's a Plan, plus the features ticket-landia adds. Each row says whether it ships in v1, goes to the backlog (Later), or is out of scope (Out), and which spec owns it.

**From:** `VC` = Vetra Code tickets, `IaP` = It's a Plan, `New` = neither has it.
**Release:** `v1`, `Later`, `Out`. Out means we do not plan to build it.

## Workspaces, projects and access

| Feature | From | Release | Spec | Notes |
|---|---|---|---|---|
| Multiple workspaces per user | IaP | v1 | [02](02-architecture.md) | One drive per workspace. IaP limits Community to one owned workspace; we don't. |
| Multiple projects per workspace | VC, IaP | v1 | [03](03-domain-model.md) | |
| Project key (`TL`), fixed once the first ticket is numbered | IaP | v1 | [03](03-domain-model.md) | Pattern `^[A-Z][A-Z0-9]{0,9}$`. |
| Per-project workflow statuses with categories | VC, IaP | v1 | [05](05-tickets.md) | Five categories from IaP; VC's close reasons map onto them. |
| Per-project labels with colors and groups | IaP | v1 | [05](05-tickets.md) | VC labels were free strings. |
| Project switcher (recent, starred, hidden) | IaP | v1 | [12](12-design-system.md) | |
| Project archive (read-only) | IaP | v1 | [05](05-tickets.md) | |
| Project feature toggles (cycles, initiatives, …) | IaP | v1 | [03](03-domain-model.md) | |
| Project templates and gallery | IaP | Later | — | |
| Teams between workspace and project | IaP | Out | — | Decision D1. |
| Renown sign-in (wallet, email, Google) | New | v1 | [04](04-identity-and-access.md) | Replaces IaP's passwords, passkeys, OIDC. |
| Local-only workspace without an account | VC | v1 | [04](04-identity-and-access.md) | Desktop local key. |
| Workspace roles: owner, admin, member, guest | IaP | v1 | [04](04-identity-and-access.md) | Enforced on the server in shared workspaces (M7). |
| Restrict members to some projects | IaP | v1 | [04](04-identity-and-access.md) | Chosen at project creation; restricted projects live in their own drive. |
| Change a project's restriction later | New | Later | — | Needs a cross-drive copy with new document ids. |
| Export and import a workspace (local to hosted) | New | Later | — | Powerhouse has no drive move. |
| Invitations by link | IaP | v1 | [04](04-identity-and-access.md) | Shared workspaces only. |
| Custom roles (permission matrix) | IaP | Later | — | |
| SSO, SCIM, audit log | IaP Pro | Out | — | |

## Tickets

| Feature | From | Release | Spec | Notes |
|---|---|---|---|---|
| Native tickets | VC, IaP | v1 | [05](05-tickets.md) | |
| GitHub-linked tickets | VC, IaP | v1 | [08](08-github-sync.md) | |
| Identifier `KEY-n`, per-project counter, aliases after moves | IaP | v1 | [03](03-domain-model.md) | VC's `T-n` resolves through the migration alias table. |
| Title and Markdown description with rich editor | VC, IaP | v1 | [05](05-tickets.md) | Tiptap with Write/Markdown modes, as in VC. |
| Status | VC, IaP | v1 | [05](05-tickets.md) | |
| Priority (urgent, high, medium, low, none) | IaP | v1 | [05](05-tickets.md) | VC had none. |
| Multiple assignees | VC (GitHub only) | v1 | [05](05-tickets.md) | IaP has one assignee; we allow up to 10 to match GitHub. |
| Agent field ("working on it") | IaP (delegate) | v1 | [05](05-tickets.md) | Set by agents through MCP. |
| Labels | VC, IaP | v1 | [05](05-tickets.md) | |
| Story-point estimate | IaP | v1 | [05](05-tickets.md) | Feeds cycle burn-up. |
| Start and due dates | IaP | v1 | [05](05-tickets.md) | Needed for timeline and calendar. |
| Sub-tickets (parent/child, depth 8) | IaP | v1 | [05](05-tickets.md) | Same project only. |
| Relations: blocks, relates, duplicates | IaP | v1 | [05](05-tickets.md) | |
| Comments with one level of replies | VC (notes), IaP | v1 | [05](05-tickets.md) | VC notes become comments. |
| Comment edit and delete by the author | IaP | v1 | [05](05-tickets.md) | VC had neither. |
| Admins delete other people's comments | IaP | Later | — | Needs a moderation operation. |
| Emoji reactions on comments | IaP | v1 | [05](05-tickets.md) | |
| Internal (not synced) comments | New | v1 | [05](05-tickets.md) | Agent notes default to internal, as in VC. |
| @mentions of members and agents | IaP | v1 | [11](11-notifications-and-dashboards.md) | |
| Ticket references (`TL-42`) render as links | IaP | v1 | [05](05-tickets.md) | VC did not auto-link bare refs. |
| Activity timeline from operation history | VC, IaP | v1 | [05](05-tickets.md) | Built from Powerhouse operation signers. |
| Attachments (paste, drop, upload) | VC, IaP | v1 | [05](05-tickets.md) | Bytes live on the Switchboard. |
| Links to PRs, branches, issues, Vetra threads, URLs | VC | v1 | [05](05-tickets.md) | |
| Manual archive and auto-archive (28 days done, 7 days canceled) | IaP | v1 | [05](05-tickets.md) | VC had hard delete only. |
| Delete native tickets | VC, IaP | v1 | [05](05-tickets.md) | |
| Stop tracking a GitHub ticket | VC | v1 | [08](08-github-sync.md) | Never deletes the GitHub issue. |
| Move ticket to another project | IaP | v1 | [05](05-tickets.md) | New number, alias kept. |
| Watchers and auto-watch | IaP | v1 | [11](11-notifications-and-dashboards.md) | |
| Copy ID, link, branch name, agent prompt | IaP, VC | v1 | [05](05-tickets.md) | |
| Status history and time-in-status stats | IaP | v1 | [11](11-notifications-and-dashboards.md) | |
| Autosave with conflict banner (Reload / Keep mine) | VC | v1 | [05](05-tickets.md) | |
| Read description aloud | VC | Later | — | |
| Checklists with close gate | IaP | Later | — | Markdown task lists cover v1. |
| Issue types | IaP | Later | — | |
| Custom fields (11 types) | IaP | Later | — | |
| Ticket templates | IaP | Later | — | |
| Quick actions (macros) | IaP | Later | — | |
| Auto-assign on status | IaP | Later | — | |
| WIP limits per status | IaP | Later | — | |
| Time estimates and worklogs | IaP | Later | — | |
| Image annotation, rich file previews | IaP | Later | — | |
| Public read-only share links | IaP | Later | — | |

## Plans (from Vetra Code)

| Feature | From | Release | Spec | Notes |
|---|---|---|---|---|
| Many plans per ticket, numbered `TL-42/P1` | VC | v1 | [07](07-plans.md) | |
| Draft / Ready review status | VC | v1 | [07](07-plans.md) | |
| Optimistic revisions (`expectedRevision`) | VC | v1 | [07](07-plans.md) | |
| Find/replace `edits` for agents | VC | v1 | [07](07-plans.md) | |
| Anchored comments with relocation (current / moved / outdated) | VC | v1 | [07](07-plans.md) | |
| Replies, resolve, reopen, delete comments | VC | v1 | [07](07-plans.md) | |
| Archive, restore, delete plans | VC | v1 | [07](07-plans.md) | |
| Revision history with restore | New | v1 | [07](07-plans.md) | VC kept no earlier versions; Powerhouse history gives it to us. |

## Views and navigation

| Feature | From | Release | Spec | Notes |
|---|---|---|---|---|
| Board (kanban) with drag and drop | VC, IaP | v1 | [06](06-views-and-navigation.md) | |
| Table with inline editing | IaP | v1 | [06](06-views-and-navigation.md) | Replaces VC's list. |
| Timeline (Gantt) | IaP | v1 | [06](06-views-and-navigation.md) | Planning area, D3. |
| Calendar | IaP | v1 | [06](06-views-and-navigation.md) | Planning area, D3. |
| Swimlanes (second grouping level) | IaP | v1 | [06](06-views-and-navigation.md) | |
| Filters with operators and match all/any | IaP | v1 | [06](06-views-and-navigation.md) | Superset of VC filters. |
| Display options: grouping, ordering, card properties, empty groups | IaP | v1 | [06](06-views-and-navigation.md) | |
| Saved views (shared or private), favorites in sidebar | IaP | v1 | [06](06-views-and-navigation.md) | |
| Workspace-wide "All tickets" and "My tickets" | VC (merged board), New | v1 | [06](06-views-and-navigation.md) | IaP has neither. |
| Full-text search | VC | v1 | [06](06-views-and-navigation.md) | Postgres full-text in the index. |
| Command palette (⌘K) | IaP | v1 | [06](06-views-and-navigation.md) | |
| Keyboard shortcuts | IaP, VC | v1 | [06](06-views-and-navigation.md) | Fixed set in v1. |
| Rebindable shortcuts | IaP | Later | — | |
| Bulk edit (board and table) | IaP | v1 | [06](06-views-and-navigation.md) | IaP has it on the board only. |
| Context menu on cards and rows | IaP | v1 | [06](06-views-and-navigation.md) | |
| Side panel or full page for a ticket | IaP | v1 | [06](06-views-and-navigation.md) | |
| ICS feed of a view | IaP | Later | — | |

## GitHub

| Feature | From | Release | Spec | Notes |
|---|---|---|---|---|
| GitHub App sign-in with device flow | VC | v1 | [08](08-github-sync.md) | Fallback: `gh auth token`, `GH_TOKEN`, pasted token. |
| Bind repositories to a project | VC, IaP | v1 | [08](08-github-sync.md) | |
| Import open issues, then incremental updates | VC, IaP | v1 | [08](08-github-sync.md) | |
| Push title, body, labels, state, assignees to GitHub | New | v1 | [08](08-github-sync.md) | Neither app pushes title, body or labels. |
| Push comments as their author | IaP | v1 | [08](08-github-sync.md) | |
| Publish a native ticket as a new issue | New | v1 | [08](08-github-sync.md) | |
| Three-way merge with conflict flag | New | v1 | [08](08-github-sync.md) | |
| Label sync, creating missing labels | IaP (inbound) | v1 | [08](08-github-sync.md) | |
| Polling with ETags; webhooks on hosted Switchboards | VC, IaP | v1 | [08](08-github-sync.md) | D2. |
| Link PRs by branch name and magic words | IaP | v1 | [08](08-github-sync.md) | |
| PR opened → review status, PR merged → done | VC, IaP | v1 | [08](08-github-sync.md) | Replaces VC auto-advance from threads. |
| Copy branch name | IaP | v1 | [05](05-tickets.md) | |
| Issue detail and timeline from GitHub | VC | v1 | [08](08-github-sync.md) | |
| CI check status on linked PRs | IaP | Later | — | |
| Create a PR from a ticket | IaP | Later | — | |
| Sub-issues, milestones, issue types, Projects fields | New | Later | — | |
| GitLab, Gitea, Forgejo, Bitbucket | IaP | Later | — | |

## Planning, notifications and dashboards

| Feature | From | Release | Spec | Notes |
|---|---|---|---|---|
| Cycles (sprints) with transfer of unfinished work | IaP | v1 | [09](09-planning.md) | |
| Initiatives with health (on track, at risk, off track) | IaP | v1 | [09](09-planning.md) | Workspace-level, may span projects. |
| Notification inbox (assigned, mentioned, commented, status changed, reacted) | IaP | v1 | [11](11-notifications-and-dashboards.md) | Workspace-level inbox. |
| Snooze, mark read, bulk clear | IaP | v1 | [11](11-notifications-and-dashboards.md) | |
| Desktop notifications | IaP | v1 | [11](11-notifications-and-dashboards.md) | |
| Agent and GitHub events in the inbox | New | v1 | [11](11-notifications-and-dashboards.md) | For example "agent marked plan Ready". |
| Email, Slack, Telegram, Discord, web push delivery | IaP | Later | — | Needs a hosted server. |
| Dashboards with widgets (count, breakdown, throughput, burn-up, pulse, recent, activity) | IaP | v1 | [11](11-notifications-and-dashboards.md) | |
| Workspace dashboard across projects | IaP Pro | v1 | [11](11-notifications-and-dashboards.md) | Cheap for us because the index spans projects. |

## Agents and integrations

| Feature | From | Release | Spec | Notes |
|---|---|---|---|---|
| Domain MCP server with `t3_ticket_*` parity | VC | v1 | [10](10-agent-api-and-vetra-code.md) | |
| Agent identity and attribution | VC | v1 | [10](10-agent-api-and-vetra-code.md) | Delegated Renown keys. |
| Tickets-only MCP access level for outside clients | VC | v1 | [10](10-agent-api-and-vetra-code.md) | |
| Vetra Code thread links and status auto-advance | VC | v1 | [10](10-agent-api-and-vetra-code.md) | Driven by Vetra Code through the API. |
| `#TL-42` ticket chips in Vetra Code's composer | VC | v1 | [10](10-agent-api-and-vetra-code.md) | |
| "Create with agent" ticket drafting | VC | v1 | [10](10-agent-api-and-vetra-code.md) | Stays in Vetra Code. |
| Migrate Vetra Code tickets, plans and statuses | New | v1 | [10](10-agent-api-and-vetra-code.md) | |
| GraphQL API (index subgraph and model subgraphs) | New | v1 | [02](02-architecture.md) | |
| REST API with OpenAPI | IaP | Later | — | |
| Outgoing webhooks | IaP | Later | — | |
| Importers: Linear, Plane, Trello | IaP | Later | — | |
| Hosted AI agents, schedules, workflows, agent chat | IaP | Out | — | Vetra Code is the agent runtime. |

## Knowledge, sharing and platform

| Feature | From | Release | Spec | Notes |
|---|---|---|---|---|
| Light and dark themes | IaP | v1 | [12](12-design-system.md) | |
| Extra palettes and custom theme | IaP | Later | — | |
| Desktop app (Tauri) and installable PWA | New | v1 | [02](02-architecture.md) | Powerhouse `desktop` host. |
| Docs pages with inline comments | IaP | Later | — | D3. |
| Sticky-note boards | IaP | Later | — | D3. |
| Onboarding tour, What's new | IaP | Later | — | |
| Localization (14 languages) | IaP | Later | — | v1 is English only. |
| Mobile layout | IaP | Later | — | v1 targets desktop widths. |
