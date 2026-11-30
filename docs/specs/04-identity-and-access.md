# Identity and access

This spec covers how people and agents sign in, how they are identified on every change, how workspace roles and project restriction work, and what Powerhouse enforces versus what ticket-landia builds.

## Sign-in

ticket-landia uses Renown in-page sign-in, configured in the Connect host (`connect.renown.switchboardUrl` plus adapters):

| Method | Adapter | For |
|---|---|---|
| Email or Google | Privy | People without a crypto wallet. Privy creates the wallet behind the scenes. |
| Ethereum wallet | RainbowKit | People who already have one. |
| Local key | Desktop shell only | Solo use without an account or internet. |

After sign-in, the Connect app key (`did:key`) holds a Renown credential that delegates it to act for the user's address. The credential lasts 7 days by default; the UI renews it before expiry and shows a banner if renewal fails.

The chain id is fixed to `1` for every deployment. The same wallet on another chain would be a different user.

### Identity in the app

- A user is identified by their lowercase Ethereum address.
- Display name and avatar come from the Renown profile (`username`, `userImage`), then ENS, then a short address (`0x12ab…9f3c`).
- `useRenownAuth()` provides `address`, `displayName`, `avatarUrl`, `login` and `logout`. The account menu in the sidebar footer uses it.
- The workspace document caches each member's display data in `members` so lists render without a Renown lookup.

### Local key

A local-key user can create and use workspaces on their own machine. Their key has no Renown credential, so a Switchboard that enforces authorization refuses their writes. The UI therefore disables "Share workspace" for local-key users and asks them to sign in with Renown first. Their existing local workspaces stay theirs.

## Who did what

Every Powerhouse operation stores its signer: `{ user: { address, chainId }, app: { name, key } }` plus signatures. ticket-landia derives all attribution from it:

| Signer | Shown as |
|---|---|
| A member's address with the Connect app key | The member |
| A member's address with a registered agent key (`workspace.agents[].appKey`) | "Agent label (for Member)", for example "Vetra Code (for Alice)" |
| The owning Switchboard's key | "ticket-landia" (system), or "GitHub" when the operation came from sync |

`app.name` is not covered by the signature, so agent identity is matched on `app.key`, never on the name. Operations from an unknown agent key show the human address with "via unknown app".

## Roles

Roles are per workspace:

| Role | Can |
|---|---|
| Owner | Everything, including deleting the workspace and changing owners. At least one owner always exists. |
| Admin | Manage members, roles, projects, statuses, labels, GitHub connections and repositories. Edit all tickets. |
| Member | Create and edit tickets, plans, comments, cycles, initiatives, views and dashboards. Create private views. |
| Guest | Read everything they can see and add comments and reactions. Cannot change ticket fields. |

Agents act for a human and get that human's role. An agent key can be revoked by its human or by an admin (`REVOKE_AGENT`).

### Project restriction

A project can be restricted to a subset of members. Restricted projects live in their own drive ([architecture](02-architecture.md#drives)), because anyone who can read a drive receives all its documents during sync. The choice is made when the project is created and can't change in v1. Owners and admins are always in every project roster. Members outside a project's roster:

- don't see the project, its tickets or its plans anywhere, including search, views, dashboards and the inbox;
- can't reference its tickets except by key, which resolves to "Not found".

Making an existing project restricted, or lifting a restriction, would copy every document to another drive with new ids and lose their operation history. That is a backlog item.

## Enforcement

Powerhouse offers two authorization layers, and neither has roles. ticket-landia builds roles on top of them:

| Layer | What we use it for |
|---|---|
| **Switchboard permission tables** (`AUTH_ENABLED`, `DOCUMENT_PERMISSIONS_ENABLED`, `DEFAULT_PROTECTION`, `REQUIRE_AUTHENTICATED_CALLER`) | Network gate. Only members can sync a workspace drive or a restricted project drive. READ for guests, WRITE for members and above. |
| **In-document grants** (`auth` scope with `reactor-group` roster principals; flags `REACTOR_DOCUMENT_DECISIONS` → `REACTOR_AUTH_ENFORCEMENT` → `REACTOR_AUTH_GROUPS`) | Role rules inside a drive: guests may only run comment and reaction operations; only admins may run project configuration operations; only the bot may run system operations (`ASSIGN_NUMBER`, `APPLY_REMOTE`, …). |
| **Index subgraph** (`defineIndexSubgraph` plus `assertCan*` in custom resolvers) | Every list, search, dashboard and inbox query is filtered to documents the caller can read. |
| **MCP routes** | The caller's bearer token resolves to a member or agent; the same checks apply before submitting. An agent's rights are its access level (`READ_ONLY` or `TICKETS`) capped by its human's role. |
| **Agent key check** (Switchboard plugin) | Renown's trust policy ignores credential expiry and revocation, so the Switchboard refuses operations signed by a revoked or expired `workspace.agents` key on the MCP, GraphQL and sync routes. |
| **UI** | `useCanExecute` hides or disables controls. A `denied` error shows a toast explaining the role required. |

### Roles as rosters

Each workspace has four `powerhouse/reactor-group` rosters (owners, admins, members, guests). Each restricted project has a roster of its own. Changing a role is one roster operation. Every document is created with `INITIALIZE_AUTH` from a template that grants:

| Principal | Grant |
|---|---|
| Owners, admins rosters | `execute` on all scopes, including `auth` |
| Members roster (or the project roster for a restricted project) | `execute` on `global`, except system and configuration operations |
| Guests roster | `read` on `global`; `execute` limited to `ADD_COMMENT`, `EDIT_COMMENT`, `DELETE_COMMENT`, `ADD_REACTION`, `REMOVE_REACTION`, `WATCH`, `UNWATCH`, `ADD_PLAN_COMMENT`, `DELETE_PLAN_COMMENT` |
| The owning Switchboard's address (bot) | `execute` on all `global` operations, because GitHub sync, automation and the importer create tickets, move statuses and write comments. System operations (`ASSIGN_NUMBER`, `REGISTER_PLAN`, `UNREGISTER_PLAN`, `ASSIGN_PLAN_NUMBER`, `REGISTER_TICKET_NUMBER`, `MARK_NUMBER_MOVED`, `MARK_NUMBER_DELETED`, `ADD_LEGACY_REF`, `SET_SYNC_STATUS`, `APPLY_REMOTE`, `MARK_PUSHED`, `SET_CONFLICT`, `IMPORT_TICKET_RECORDS`, `IMPORT_PLAN_RECORDS`) are bot-only. |

**Configuration operations** are admin-only: on the project, `SET_PROJECT_DETAILS`, `SET_FEATURES`, `ARCHIVE_PROJECT`, `RESTORE_PROJECT`, `SET_AUTOMATION`, and all status, label and repository operations; on the workspace, `SET_WORKSPACE_NAME`, `SET_WORKSPACE_SLUG`, `SET_WORKSPACE_APPEARANCE`, `SET_WORKSPACE_SETTINGS`, `REMOVE_MEMBER_PROFILE` and `REMOVE_GITHUB_CONNECTION`. Cycle operations are member-level.

The bot-only list also includes `INIT_WORKSPACE`, `INIT_PROJECT`, `REGISTER_PROJECT`, `UPDATE_PROJECT_ENTRY`, `SET_PROJECT_KEY`, `UPSERT_MEMBER_PROFILE`, `SET_MEMBER_GITHUB`, `ADD_GITHUB_CONNECTION`, `REGISTER_AGENT`, `UPDATE_AGENT`, `REVOKE_AGENT`, `IMPORT_REMOTE_COMMENT`, `APPLY_REMOTE_COMMENT_EDIT` and `APPLY_REMOTE_COMMENT_DELETE`. Rules that depend on the caller rather than the operation ("your own profile", "your own agent", "your own comment", "your private view") can't be expressed as grants. They are checked by the Switchboard route that dispatches the bot operation, or by the reducer comparing the signer with state (comment `author.address`, view `ownerAddress`). `REVOKE_AGENT` is allowed to the agent's human and to admins; the route checks which.

A **roster sync** job on the Switchboard mirrors roster membership into the Switchboard permission tables, so the network gate follows the same roles.

### Local versus shared

| Shape | Enforcement |
|---|---|
| Local workspace, one person | Flags off. Everything is allowed. Roles exist but aren't enforced; the UI still respects them. |
| Shared workspace on a hosted Switchboard | Permission tables on. In-document grant flags on for every node that syncs the workspace: the hosted Switchboard (`REACTOR_*` env) and every Connect (`PH_CONNECT_CONFIG_JSON`). The flags are part of the deployment contract; a node with different flags diverges permanently. |

When grants are enforced, an offline change by someone whose access was revoked turns into a denied operation once the revocation arrives. The ticket shows "This change was reverted because your access changed".

### Fallback if the grant flags aren't usable on dev.17

The permission tables are documented as "not yet available on production", and the grant flags are experimental. If either is not usable on `6.3.0-dev.17` ([open questions](13-open-questions.md#powerhouse-behavior-to-verify)):

- Shared workspaces use only the drive-level gate: all members can write everything in the drive.
- Admin-only operations are enforced in the MCP routes and the UI only.
- Guests are not offered.
- Restricted projects still work, because they rely on drive-level access.

## Invitations

Shared workspaces only.

1. An admin creates an invite link with a role and optional project list. The Switchboard stores the invite (token, role, projects, expiry, created by) in its own table and returns `https://<host>/invite/<token>`.
2. The invitee opens the link, signs in with Renown, and accepts.
3. The Switchboard adds their address to the rosters and writes their `MemberProfile`.

Invites expire after 7 days and can be revoked. An admin can also add a member directly by address or ENS name.

## Agent identities

Agents (Vetra Code first, any MCP client after) need keys of their own so their changes are attributed and revocable:

1. In ticket-landia, a member opens **Settings → Agents → Authorize agent** and gets a one-time pairing code, or the agent starts a Renown console login (`consoleLogin`).
2. The agent generates a `did:key`. The member approves the delegation in Renown, as vetra-app's "Authorize agent" does.
3. ticket-landia registers the key in `workspace.agents` with a label ("Vetra Code on alice-laptop").
4. The agent calls the MCP server with a bearer token minted for that key and pre-signs its operations, so the Switchboard stores them as the agent's, not its own. The full pairing flow, access levels and renewal are in [10](10-agent-api-and-vetra-code.md).

Agents with their own Ethereum address (their own role, not a human's) are a backlog item: no documented headless sign-in flow exists yet.

## GitHub identity

A member's GitHub account is separate from their Renown identity. Members connect GitHub in **Settings → GitHub** ([GitHub spec](08-github-sync.md#authentication)). The Switchboard records the GitHub login on their `MemberProfile`, which maps GitHub assignees and comment authors to members.
