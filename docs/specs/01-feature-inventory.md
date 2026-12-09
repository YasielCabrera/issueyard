# Feature inventory

This is the full list of features found in Vetra Code's tickets and in It's a Plan, plus the features ticket-landia adds. Each row says whether it ships in v1, goes to the backlog (Later), or is out of scope (Out), and which spec owns it.

**From:** `VC` = Vetra Code tickets, `IaP` = It's a Plan, `New` = neither has it.
**Release:** `v1`, `Later`, `Out`. Out means we do not plan to build it. Backlog rows with no spec in the Spec column (project templates, custom roles, REST API, outgoing webhooks, importers) are tracked only here.
**Milestone:** the milestone of the [build order](README.md#build-order) in which a v1 feature first works, `M0` to `M9`. When a feature arrives in parts, the Notes column says which part comes later.

## Workspaces, projects and access

| Feature | From | Release | Milestone | Spec | Notes |
|---|---|---|---|---|---|
| Multiple workspaces per user | IaP | v1 | M1 | [02](02-architecture.md#the-account-registry), [12](12-design-system.md) | One drive per workspace, plus one per restricted project. IaP limits Community to one owned workspace; we don't. |
| One account on several devices and a cloud reactor, with offline replicas | New | v1 | M8 | [02](02-architecture.md#deployment-shapes), [04](04-identity-and-access.md#devices) | A home Switchboard that the user or their team runs (D19), the account registry, and device Switchboards that replicate the drives. |
| Run your own home Switchboard | New | v1 | M8 | [15](15-deployment-and-operations.md#run-your-own-home) | The cloud home is self-hosted: Postgres, S3, TLS and the team's own GitHub App. There is no first-party service, and no build ships a home URL (D19). The image is hardened in M9. |
| Multiple projects per workspace | VC, IaP | v1 | M1 | [03](03-domain-model.md) | |
| Project key (`TL`), fixed once the first ticket is numbered | IaP | v1 | M1 | [03](03-domain-model.md) | Pattern `^[A-Z][A-Z0-9]{0,9}$`. |
| Per-project workflow statuses with categories | VC, IaP | v1 | M1 | [05](05-tickets.md) | Five categories from IaP; VC's close reasons map onto them. Per-status close reason and collapsed-by-default. |
| Per-project labels with colors and groups | IaP | v1 | M1 | [05](05-tickets.md) | VC labels were free strings. |
| Project switcher (recent, starred, hidden) | IaP | v1 | M1 | [12](12-design-system.md) | |
| Project archive (read-only) | IaP | v1 | M1 | [05](05-tickets.md) | |
| Project feature toggles (cycles, initiatives, …) | IaP | v1 | M1 | [03](03-domain-model.md) | |
| Project name, key, description, icon, color and lead | IaP | v1 | M1 | [03](03-domain-model.md) | |
| Workspace name, slug, icon and color | IaP | v1 | M1 | [03](03-domain-model.md) | |
| Project templates and gallery | IaP | Later | — | — | |
| Teams between workspace and project | IaP | Out | — | — | Decision D1. |
| Renown sign-in with a wallet, through Renown's redirect | New | v1 | M0 | [04](04-identity-and-access.md) | Replaces IaP's passwords, passkeys, OIDC (D26). |
| Sign-in with email or Google; sign-in without leaving the page | New | Later | — | [04](04-identity-and-access.md#later) | Renown's in-page adapters, which need app ids of ours. |
| Local-only workspace without an account | VC | Out | — | — | Dropped (P25): a solo user signs in with Renown once and works offline afterwards. |
| Workspace roles: owner, admin, member, guest | IaP | v1 | M1 | [04](04-identity-and-access.md) | The enforcement flags run from M0 (D18). M1 has rosters with the creator as owner; other members and guests arrive in M8. In trusted-team mode roles are advisory and there are no guests (D21). |
| Trusted-team mode | New | v1 | M8 | [04](04-identity-and-access.md#trusted-team-mode) | The floor if the authorization spikes fail (D21), decided at M0 exit: shared workspaces still ship, every member can write everything, roles are advisory and the UI says so, with no guests and no restricted projects. |
| Restrict members to some projects | IaP | v1 | M8 | [04](04-identity-and-access.md) | Chosen at project creation; restricted projects live in their own drive. Not offered in trusted-team mode (D21). |
| Change a project's restriction later | New | Later | — | — | Needs a cross-drive copy with new document ids. |
| Export and import a workspace; move it back to a desktop or between hosted Switchboards | New | Later | — | — | Powerhouse has no drive move. The one-way move from a desktop to a cloud home is v1 (next row). |
| Move workspace to a cloud home | New | v1 | M8 | [04](04-identity-and-access.md#moving-a-workspace-to-a-cloud-home), [02](02-architecture.md#moving-a-workspace-to-a-cloud-home) | One way, from the desktop that owns it to the account's cloud home (D20). GitHub connections and agents are authorized again afterwards. |
| Invitations by link | IaP | v1 | M8 | [04](04-identity-and-access.md) | Needs an owner that other people can reach, so a hosted owner. |
| Custom roles (permission matrix) | IaP | Later | — | — | |
| SSO, SCIM, audit log | IaP Pro | Out | — | — | |

## Tickets

| Feature | From | Release | Milestone | Spec | Notes |
|---|---|---|---|---|---|
| Native tickets | VC, IaP | v1 | M1 | [05](05-tickets.md) | |
| GitHub-linked tickets | VC, IaP | v1 | M3 | [08](08-github-sync.md) | |
| Identifier `KEY-n`, per-project counter, aliases after moves | IaP | v1 | M1 | [03](03-domain-model.md) | |
| Title and Markdown description with rich editor | VC, IaP | v1 | M1 | [05](05-tickets.md) | Tiptap with Write/Markdown modes, as in VC. |
| Status | VC, IaP | v1 | M1 | [05](05-tickets.md) | |
| Priority (urgent, high, medium, low, none) | IaP | v1 | M1 | [05](05-tickets.md) | VC had none. |
| Multiple assignees | VC (GitHub only) | v1 | M1 | [05](05-tickets.md) | IaP has one assignee; we allow up to 10 to match GitHub. |
| Agent field ("working on it") | IaP (delegate) | v1 | M1 | [05](05-tickets.md) | Set by agents through MCP, from M4. |
| Labels | VC, IaP | v1 | M1 | [05](05-tickets.md) | |
| Story-point estimate | IaP | v1 | M1 | [05](05-tickets.md) | Feeds cycle burn-up. |
| Start and due dates | IaP | v1 | M1 | [05](05-tickets.md) | Needed for timeline and calendar. |
| Sub-tickets (parent/child, depth 8) | IaP | v1 | M1 | [05](05-tickets.md) | Same project only. |
| Relations: blocks, relates, duplicates | IaP | v1 | M1 | [05](05-tickets.md) | |
| Comments with one level of replies | VC (notes), IaP | v1 | M1 | [05](05-tickets.md) | Takes the place of VC's notes. |
| Comment edit and delete by the author | IaP | v1 | M1 | [05](05-tickets.md) | VC had neither. |
| Admins delete other people's comments | IaP | Later | — | — | Needs a moderation operation. |
| Redact one comment for an erasure request | New | v1 | M1 | [05](05-tickets.md) | Admins only (P27); distinct from deletion. |
| Emoji reactions on comments | IaP | v1 | M1 | [05](05-tickets.md) | |
| Internal (not synced) comments | New | v1 | M1 | [05](05-tickets.md) | Agent notes default to internal, as in VC. |
| @mentions of members and agents | IaP | v1 | M6 | [11](11-notifications-and-dashboards.md) | The editor's `@` picker and the notification ship together. |
| Ticket references (`TL-42`) render as links | IaP | v1 | M1 | [05](05-tickets.md) | VC did not auto-link bare refs. |
| Activity timeline from operation history | VC, IaP | v1 | M1 | [05](05-tickets.md) | Built from Powerhouse operation signers. |
| Attachments (paste, drop, upload) | VC, IaP | v1 | M1 | [05](05-tickets.md) | Bytes live on the Switchboard. |
| Links to PRs, branches, GitHub issues, URLs | VC | v1 | M1 | [05](05-tickets.md) | People and agents add every kind; GitHub polling adds PR links only. |
| Manual archive and auto-archive (28 days done, 7 days canceled) | IaP | v1 | M1 | [05](05-tickets.md) | VC had hard delete only. |
| Delete native tickets | VC, IaP | v1 | M1 | [05](05-tickets.md) | |
| Stop tracking a GitHub ticket | VC | v1 | M3 | [08](08-github-sync.md) | Never deletes the GitHub issue. |
| Move ticket to another project | IaP | v1 | M1 | [05](05-tickets.md) | New number, alias kept. |
| Watchers and auto-watch | IaP | v1 | M6 | [11](11-notifications-and-dashboards.md) | |
| Copy ID, link, title, branch name, agent prompt | IaP, VC | v1 | M1 | [05](05-tickets.md) | |
| Status history and time-in-status stats | IaP | v1 | M6 | [11](11-notifications-and-dashboards.md) | |
| Autosave with conflict banner (Reload / Keep mine) | VC | v1 | M1 | [05](05-tickets.md) | |
| Undo of the user's own last change | New | v1 | M1 | [05](05-tickets.md#undo) | One gesture is one undo unit, made of inverse operations; offered while those operations are still the newest on the ticket. |
| Changes that didn't apply | New | v1 | M1 | [05](05-tickets.md#changes-that-didnt-apply) | An offline or concurrent edit that lost the merge, or was denied after sync, is listed for its author. |
| Read description aloud | VC | Later | — | — | |
| Checklists with close gate | IaP | Later | — | — | Markdown task lists cover v1. |
| Issue types | IaP | Later | — | — | |
| Custom fields (11 types) | IaP | Later | — | — | |
| Ticket templates | IaP | Later | — | — | |
| Quick actions (macros) | IaP | Later | — | — | |
| Auto-assign on status | IaP | Later | — | — | |
| WIP limits per status | IaP | Later | — | — | |
| Time estimates and worklogs | IaP | Later | — | — | |
| Image annotation, rich file previews | IaP | Later | — | — | |
| Public read-only share links | IaP | Later | — | — | |

## Plans (from Vetra Code)

| Feature | From | Release | Milestone | Spec | Notes |
|---|---|---|---|---|---|
| Many plans per ticket, numbered `TL-42/P1` | VC | v1 | M4 | [07](07-plans.md) | |
| Draft / Ready review status | VC | v1 | M4 | [07](07-plans.md) | |
| Optimistic revisions (`expectedRevision`) | VC | v1 | M4 | [07](07-plans.md) | |
| Find/replace `edits` for agents | VC | v1 | M4 | [07](07-plans.md) | |
| Anchored comments with relocation (current / moved / outdated) | VC | v1 | M4 | [07](07-plans.md) | |
| Replies, resolve, reopen, delete comments | VC | v1 | M4 | [07](07-plans.md) | |
| Archive, restore, delete plans | VC | v1 | M4 | [07](07-plans.md) | |
| Revision history with restore | New | v1 | M4 | [07](07-plans.md) | VC kept no earlier versions; Powerhouse history gives it to us. |

## Views and navigation

| Feature | From | Release | Milestone | Spec | Notes |
|---|---|---|---|---|---|
| Board (kanban) with drag and drop | VC, IaP | v1 | M2 | [06](06-views-and-navigation.md) | |
| Table with inline editing | IaP | v1 | M2 | [06](06-views-and-navigation.md) | Replaces VC's list. |
| Timeline (Gantt) | IaP | v1 | M5 | [06](06-views-and-navigation.md) | Planning area, D3. |
| Calendar | IaP | v1 | M5 | [06](06-views-and-navigation.md) | Planning area, D3. |
| Swimlanes (second grouping level) | IaP | v1 | M2 | [06](06-views-and-navigation.md) | |
| Filters with operators and match all/any | IaP | v1 | M2 | [06](06-views-and-navigation.md) | Superset of VC filters. |
| Display options: grouping, ordering, card properties, empty groups | IaP | v1 | M2 | [06](06-views-and-navigation.md) | |
| Saved views (shared or private), favorites in sidebar | IaP | v1 | M2 | [06](06-views-and-navigation.md) | |
| Workspace-wide "All tickets" and "My tickets" | VC (merged board), New | v1 | M2 | [06](06-views-and-navigation.md) | IaP has neither. |
| Full-text search | VC | v1 | M2 | [06](06-views-and-navigation.md) | Postgres full-text in the index. |
| Command palette (⌘K) | IaP | v1 | M2 | [06](06-views-and-navigation.md) | |
| Keyboard shortcuts | IaP, VC | v1 | M2 | [06](06-views-and-navigation.md) | Fixed set in v1. |
| Rebindable shortcuts | IaP | Later | — | — | |
| Bulk edit (board and table) | IaP | v1 | M2 | [06](06-views-and-navigation.md) | IaP has it on the board only. |
| Context menu on cards and rows | IaP | v1 | M2 | [06](06-views-and-navigation.md) | |
| Side panel or full page for a ticket | IaP | v1 | M1 | [06](06-views-and-navigation.md) | The side panel and the full page in M1 ([05](05-tickets.md#acceptance-criteria) criterion 25); the open-mode preference and stepping with ↑ and ↓ in M2. |
| ICS feed of a view | IaP | Later | — | — | |

## GitHub

| Feature | From | Release | Milestone | Spec | Notes |
|---|---|---|---|---|---|
| GitHub App sign-in with device flow | New | v1 | M3 | [08](08-github-sync.md) | VC used `gh auth token` or a pasted token; both stay as fallbacks, with `GH_TOKEN`. App installations are M8. |
| Bind repositories to a project | VC, IaP | v1 | M3 | [08](08-github-sync.md) | |
| Import open GitHub issues, then incremental updates | VC, IaP | v1 | M3 | [08](08-github-sync.md) | |
| Push title, body, labels, state, assignees to GitHub | New | v1 | M3 | [08](08-github-sync.md) | Neither app pushes title, body or labels. |
| Push comments as their author | IaP | v1 | M3 | [08](08-github-sync.md) | |
| Publish a native ticket as a new GitHub issue | New | v1 | M3 | [08](08-github-sync.md) | |
| Publish every new native ticket automatically (`publishNewTickets`) | New | v1 | M3 | [08](08-github-sync.md) | Per repository. |
| Three-way merge with conflict flag | New | v1 | M3 | [08](08-github-sync.md) | |
| Label sync, creating missing labels | IaP (inbound) | v1 | M3 | [08](08-github-sync.md) | |
| Polling with ETags; webhooks on hosted Switchboards | VC, IaP | v1 | M3 | [08](08-github-sync.md) | D2. Polling in M3; app installations and webhooks in M8, on a self-hosted Switchboard with the team's own GitHub App (D19). |
| Link PRs by branch name and magic words | IaP | v1 | M3 | [08](08-github-sync.md) | |
| PR opened → review status, PR merged → done | VC, IaP | v1 | M3 | [08](08-github-sync.md) | Replaces VC auto-advance from threads. |
| Copy branch name | IaP | v1 | M1 | [05](05-tickets.md) | |
| GitHub issue detail and timeline | VC | v1 | M3 | [08](08-github-sync.md) | |
| CI check status on linked PRs | IaP | Later | — | — | |
| Create a PR from a ticket | IaP | Later | — | — | |
| Sub-issues, milestones, issue types, Projects fields | New | Later | — | — | |
| GitLab, Gitea, Forgejo, Bitbucket | IaP | Later | — | — | |

## Planning, notifications and dashboards

| Feature | From | Release | Milestone | Spec | Notes |
|---|---|---|---|---|---|
| Cycles (sprints) with transfer of unfinished work | IaP | v1 | M5 | [09](09-planning.md) | |
| Initiatives with health (on track, at risk, off track) | IaP | v1 | M5 | [09](09-planning.md) | Workspace-level, may span projects. |
| Initiative status updates | IaP | v1 | M5 | [09](09-planning.md) | |
| Notification inbox (assigned, mentioned, commented, status changed, reacted) | IaP | v1 | M6 | [11](11-notifications-and-dashboards.md) | Workspace-level inbox. |
| Snooze, mark read, bulk clear | IaP | v1 | M6 | [11](11-notifications-and-dashboards.md) | |
| Desktop notifications | IaP | v1 | M6 | [11](11-notifications-and-dashboards.md) | |
| Agent and GitHub events in the inbox | New | v1 | M6 | [11](11-notifications-and-dashboards.md) | For example "agent marked plan Ready". |
| System notifications: an edit that didn't apply, a forged system operation, a document stuck in sync (`edit_not_applied`, `forged_operation`, `sync_stuck`) | New | v1 | M6 | [11](11-notifications-and-dashboards.md#event-types) | The last two go to owners and admins. |
| Email, Slack, Telegram, Discord, web push delivery | IaP | Later | — | — | Needs a hosted server and an outbound queue. |
| Dashboards with widgets (count, breakdown, throughput, burn-up, pulse, recent tickets, activity feed) | IaP | v1 | M6 | [11](11-notifications-and-dashboards.md) | |
| Initiative progress widget (`initiative_progress`) | New | v1 | M6 | [11](11-notifications-and-dashboards.md#widget-catalog) | Progress bar and health per initiative. |
| GitHub sync health widget (`github_sync_health`) | New | v1 | M6 | [11](11-notifications-and-dashboards.md#widget-catalog) | Per bound repository: mode, last sync, last error, open GitHub issues, tickets with conflicts. |
| Workspace dashboard across projects | IaP Pro | v1 | M6 | [11](11-notifications-and-dashboards.md) | Cheap for us because the index spans projects. |

## Agents and integrations

| Feature | From | Release | Milestone | Spec | Notes |
|---|---|---|---|---|---|
| Domain MCP server with the `tl_*` tools | VC | v1 | M4 | [10](10-agent-api.md) | |
| `ticket-landia-mcp` bridge, so any MCP client connects per project | New | v1 | M4 | [10](10-agent-api.md#the-bridge) | D24. |
| Agent identity and attribution | VC | v1 | M4 | [10](10-agent-api.md) | Delegated Renown keys. |
| Read-only and tickets access levels for agents | VC | v1 | M4 | [10](10-agent-api.md#sessions-and-access-levels) | |
| Agent field and status auto-advance | VC | v1 | M4 | [10](10-agent-api.md#tickets) | An agent sets the agent field with `tl_ticket_set_agent`; the automation processor moves the ticket (D11). |
| Links from a ticket to an agent thread, with the thread's live state | VC | Out | — | — | No hooks for one client (D24). An agent can add its session as a URL link. |
| `#TL-42` ticket chips in an agent tool's composer | VC | Out | — | — | Belongs to the client (D24). |
| "Create with agent" ticket drafting | VC | Out | — | — | Belongs to the client (D24). An agent creates tickets with `tl_ticket_create`. |
| Import of Vetra Code tickets, plans and statuses | New | Out | — | — | D25. |
| GraphQL API (index subgraph) | New | v1 | M1 | [18](18-index-api.md) | For our own clients. The skeleton and the administrative mutations in M1, the full read side in M2. The generated per-model subgraphs stay off ([14 §3](14-security.md#3-settings-per-shape)). |
| REST API with OpenAPI | IaP | Later | — | — | |
| Outgoing webhooks | IaP | Later | — | — | |
| Importers: Linear, Plane, Trello | IaP | Later | — | — | |
| Hosted AI agents, schedules, workflows, agent chat | IaP | Out | — | — | Agents run in their own tools and connect over MCP. |

## Knowledge, sharing and platform

| Feature | From | Release | Milestone | Spec | Notes |
|---|---|---|---|---|---|
| Light and dark themes | IaP | v1 | M0 | [12](12-design-system.md) | |
| Extra palettes and custom theme | IaP | Later | — | — | |
| Desktop app (Tauri) and installable PWA | New | v1 | M0 | [02](02-architecture.md) | Powerhouse `desktop` host from M0. Installers and signed updates in M7, the desktop release. The installable PWA arrives with the hosted Connect in M8. |
| Docs pages with inline comments | IaP | Later | — | — | D3. |
| Sticky-note boards | IaP | Later | — | — | D3. |
| Onboarding tour, What's new | IaP | Later | — | — | |
| Localization (14 languages) | IaP | Later | — | — | v1 is English only. |
| Mobile layout | IaP | Later | — | — | v1 targets desktop widths. |
