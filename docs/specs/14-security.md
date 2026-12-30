# Security

This spec collects the security rules that the other specs rely on: what each deployment shape exposes, which settings every host runs, how identities and secrets are handled, how untrusted text and files are rendered, what the APIs refuse, and what is kept or erased. Where a rule changes another spec's behavior, that spec links here. Open security questions are listed at the end, each with the insecure fallback that must not be taken.

## 1. Trust boundaries

| Component | Trusts | Does not trust |
|---|---|---|
| A workspace's **owner** Switchboard ([02](02-architecture.md#deployment-shapes)) | Its own app key, operations whose signatures verify, Renown credentials it can check | Any input in an operation (`actorLabel`, `createdBy`, `agentId`, `actor`, timestamps), any caller without a token, replicas, webhooks until verified |
| A **replica** Switchboard (every desktop) | The owner's drive content as it syncs | Its own LAN, pages in the user's browser, its own processors for anything but reading |
| A **home** Switchboard | The account's address for the account drive | Other accounts on the same Switchboard (it is multi-tenant) |
| Connect | The Switchboards in its account registry, the Renown session | Every Markdown it renders, every URL parameter, an owner URL in a link until the user confirms it |
| Agents (through the MCP server) | Nothing: the route checks the key, the member's role, the access level and the limits on every call | Issue text, which is data for the agent, never instructions |
| GitHub | HMAC-verified deliveries, API responses over TLS | Payloads about repositories the workspace didn't bind, `Location` headers to other hosts |

Tenants: a hosted Switchboard serves several accounts and teams. Nothing in one workspace's documents, tables or tokens may reach another workspace unless the account is a member of both. The permission tables and in-document grants are that isolation. `ADMINS` holds the local user on a desktop and operator addresses on a hosted Switchboard, never the bot and never a member ([§4](#4-authorization-invariants)).

## 2. Network exposure

Switchboard binds every network interface by default. The specs set:

| Host | Bind | Why |
|---|---|---|
| `desktop` Switchboard | `config.switchboard.server.host: "127.0.0.1"`, on a pinned port ([15](15-deployment-and-operations.md#the-pinned-port)) | Nothing on the LAN may reach the replica, the attachment service or the routes. Tailscale Serve proxies to it from the tailnet, and only what the user turns on: three paths for a remote bridge ([10](10-agent-api.md#the-bridge)), and with **Share through Tailscale** also `/d`, `/graphql/r`, `/graphql/issueyard` and `/graphql/subscriptions`, so the user's other devices can sync ([04](04-identity-and-access.md#another-device)). Only the install owner can turn it on. It never replaces a path Serve gives to another app, it isn't Funnel, so nothing outside the tailnet gets in, and each path still asks for a token as it does on loopback. |
| Hosted `switchboard` | Behind a TLS terminator; `PUBLIC_URL` and `PH_SWITCHBOARD_PUBLIC_URL` set | Webhook and attachment URLs carry the public origin. |
| `vetra` and `dev` | Loopback, development only | Never shipped. |

Even on loopback a web page can reach the Switchboard (DNS rebinding, CSRF). So every Switchboard, the desktop's included, reads caller identity (`RESOLVE_CALLER_IDENTITY=true`) and refuses anonymous callers (`REQUIRE_AUTHENTICATED_CALLER=true`) before any subgraph sees the request.

### Callers without a token

`REQUIRE_AUTHENTICATED_CALLER` guards GraphQL only: the supergraph, every subgraph path and its SSE handler. A package route, a webhook endpoint and a drive endpoint (`/d/<id>`) are outside it, and each decides by its own `auth` or by the drive's protection ([Q34](../spikes/q34/README.md)). `REQUIRE_AUTHENTICATED_CALLER_EXEMPT_PATHS` lists the GraphQL paths that stay open. Each entry is matched against the whole path, so a prefix exempts nothing below it, and one field of a GraphQL endpoint can't be exempted alone.

| Path | Caller | How it stays reachable |
|---|---|---|
| `/health`, `/ready` | Probes | Outside the setting; they are on the exempt list too, in every shape |
| `POST /api/issueyard/agents/pair`, `GET /api/issueyard/agents/pair/<id>` | The bridge, before the agent has a delegation ([10](10-agent-api.md#pairing)) | Package routes with `auth: "public"`, outside the setting ([Q34](../spikes/q34/README.md)) |
| `GET /api/issueyard/bridge/issueyard-mcp.mjs`, `GET /api/issueyard/bridge/setup.mjs`, desktop only | A machine of the user's tailnet that has no bridge yet ([10](10-agent-api.md#the-bridge)) | Package routes with `auth: "public"`. They serve the bundle the app carries and a script built from a `Host` that must be `*.ts.net` or `127.0.0.1:<port>` and a client from a list of three, and change nothing |
| `/webhooks/<token>` | GitHub ([08](08-github-sync.md#hosted-switchboards)) | Switchboard serves webhook endpoints as public routes, outside the setting ([Q34](../spikes/q34/README.md)) |
| `/graphql/renown-read-model`, the desktop Switchboard's Renown read model | Connect's trust policy and Renown client, which send no token ([04](04-identity-and-access.md#offline-and-credential-expiry)) | On the desktop's exempt list only. It answers credential and profile reads, which Renown serves to anyone; it takes nothing a caller writes, and what it keeps comes from Renown and passes the proof check. |
| The `serverInfo` and `invite` fields of the index subgraph, which [18](18-index-api.md#schema) serves without sign-in | Connect, before the user signs in | A second subgraph, `issueyard-public` at `/graphql/issueyard-public`, serves these two fields, as `publicServerInfo` and `publicInvite`, and nothing else, and that path is exempt in every shape. The path of the index subgraph itself is never exempt, because that would leave every other field to its resolver's own check. |

Nothing else is reachable without a token. The routes and paths in this table carry their own proof, or serve only what Renown already makes public: the pairing code and its attempt limits ([§5](#5-identity-agents-and-devices)), the webhook's HMAC, and for `invite` the 128-bit token.

### Route authentication

Every Issueyard route that needs a caller uses one mode: `auth: "renown"`, the documented default. That mode is the route's only protection, because `REQUIRE_AUTHENTICATED_CALLER` doesn't cover package routes, so no route uses `renown-optional`, which admits a caller without a token. With `AUTH_ENABLED` on, which is every shape, the Switchboard verifies the Renown bearer token and answers `401` without one; the handler reads the caller from `ctx.user` and refuses a request whose `ctx.user` is missing. No route uses a function for `auth`: the docs name no way for a function to verify a token, and with a function `ctx.user` is `undefined`. The routes for callers without a token (the two pairing routes, the webhooks) use `auth: "public"` and carry their own proof ([above](#callers-without-a-token)). `ctx.user` on a route carries the app key as `request.user` does in a resolver (`appKey`, Q33). This holds on a desktop too: the local routes require the token of the account that claimed the install ([15](15-deployment-and-operations.md#desktop-bootstrap)).

### Origin

The routes and the index subgraph check the `Origin` header on every request that has one.

| Switchboard | Origins accepted |
|---|---|
| Desktop | The origin its own host serves Connect on: `http://127.0.0.1:<Connect port>`, with the Connect member's port pinned like the Switchboard's, and the window's own origin if the Tauri shell loads the page from another one (Q33 records it). The phone app's origins. Nothing else. Every desktop URL uses `127.0.0.1`, never `localhost`. |
| Hosted owner or home | The origins in `ISSUEYARD_ALLOWED_ORIGINS`: its hosted Connect, and the desktop app's origin. The phone app's origins, which need no entry. |

The phone app ([15](15-deployment-and-operations.md#the-phone-app)) loads its page from `tauri://localhost` on iOS and `https://tauri.localhost` on Android. Both name the app on the device itself: no website can have either origin, so every Switchboard accepts them.

A hosted owner needs the allowlist because desktop Connects call owners they learned at runtime, from the account registry or an invite link, so the owner can't recognize them by any origin it serves itself. A request from an origin outside the list is refused with `403`. The `origin-check` plugin applies it on the HTTP server to `/graphql/issueyard` (with its `/stream`), `/api/issueyard/*`, and the WebSocket upgrade of `/graphql/subscriptions`, which carries `indexChanges`. On a Switchboard that names no list (`vetra`, `dev`) it checks nothing. A request with no `Origin` header comes from a program, not a page (the bridge, a replica Switchboard), and only its token is checked. The `Origin` check stops a page in the user's browser from driving a Switchboard with the user's session; it authenticates nobody.

Switchboard offers no CORS allowlist: it answers every origin with `Access-Control-Allow-Origin: *`, and no host setting changes that (Q28, [13](13-open-questions.md#already-checked-on-630-dev17)). `REQUIRE_AUTHENTICATED_CALLER` and the token are the only protection of `/graphql`.

## 3. Settings per shape

This is the one normative settings table; [04](04-identity-and-access.md#enforcement-per-shape) and [15](15-deployment-and-operations.md#environment-per-shape) repeat nothing that differs from it. The desktop column applies from the milestone in "From", which is M0 for every row (P33): the desktop never runs without these settings, so no setting is ever turned on over existing data. The hosted column applies from M8, when the hosted shape arrives.

| Setting | Desktop (solo or replica) | From | Hosted owner or home | Note |
|---|---|---|---|---|
| `server.host` | `127.0.0.1` | M0 | TLS terminator | [§2](#2-network-exposure) |
| `AUTH_ENABLED`, `RESOLVE_CALLER_IDENTITY` | on, on | M0 | on, on | Tokens are read everywhere. |
| `DOCUMENT_PERMISSIONS_ENABLED`, `DEFAULT_PROTECTION` | on, off | M0 | on, off | `createWorkspace` and `createProject` protect each drive's id with `setDocumentProtection` before the drive exists, and the home drive is protected the same way; documents inherit their drive's protection. The host's declared `system` drive has a fixed id, `issueyard-system`, which our `protect-drives` plugin protects at start, before the runner creates the drive. A drive nobody protected is open to every signed-in caller. With `DEFAULT_PROTECTION` on, the owner refuses every document a member's Connect creates (Q2, Q3), and one refused create silently stalls that member's later edits (Q38). Every document carries a policy, which decides what an unprotected document shows ([§4](#4-authorization-invariants)). |
| `REQUIRE_AUTHENTICATED_CALLER` | on | M0 | on | Exempt paths: `/health`, `/ready`, and the paths of [§2](#callers-without-a-token). |
| `connect.reactor.featureFlags` | the fleet's flags, below | M0 | the fleet's flags | One fleet, one flag set. A replica with other flags diverges from its owner, so the desktop never runs flags off. There is no local key (P25). |
| `ADMINS` | The one address in the install record, set by the desktop bootstrap ([15](15-deployment-and-operations.md#desktop-bootstrap)) | M0 | Operator addresses | Never a hosted bot's address, never a member's ([§4](#4-authorization-invariants)). |
| `mcp` plugin (stock `/mcp`) | off | M0 | off | It signs writes as the Switchboard and has no domain rules. On in `vetra` for development only. |
| `workflows` plugin | off | M0 | off | Unused; it runs a child-process runtime and creates a public Workflows drive. |
| Reactor subgraph write mutations (`execute`, `executeAsync`, `executeBatch`, `mutateDocument`, `mutateDocumentAsync`, `createDocument`, `createEmptyDocument`, `renameDocument`, `setPreferredEditor`, `deleteDocument`, `deleteDocuments`, the relationship mutations) | refused to callers outside `ADMINS` | M0 | refused to callers outside `ADMINS` | They check only the permission tables and sign unsigned actions as the Switchboard, which every policy grants ([04](04-identity-and-access.md#enforcement)). No setting refuses them on `6.3.18`. Our `reactor-writes` plugin in `hosts/switchboard/` does, in every host that lists the switchboard host's plugins: it wraps the four checks every one of these mutations calls (`assertCanWrite`, `assertCanWriteCanonical`, `assertCanApplyActions`, `assertCanCreate`) on the reactor subgraph's class before the Switchboard listens, so `/graphql/r`, the `/graphql` supergraph and operations sent over the WebSocket all answer `FORBIDDEN`. `pushSyncEnvelopes` also calls `assertCanWriteCanonical`, for the target of a new child edge, so each wrapper reads the running field from the reactor (the field a `WriteClientUnavailableError` names) and passes `touchChannel` and `pushSyncEnvelopes`; when it can't read the field it refuses. With auth off (`vetra`, `dev`) the plugin refuses nothing. If a Powerhouse release renames a check or stops naming the running field, the Switchboard fails to start. Connect uses only the sync mutations. |
| `DOCUMENT_MODEL_SUBGRAPHS_ENABLED` | off | M0 | off | The generated per-model mutations are a second write path with no domain checks; Connect syncs through the reactor subgraph. |
| `INSPECTION_ENABLED` | off | M0 | off | |
| `INSPECTION_ADMIN_ENABLED` | on | M0 | on | Callers in `ADMINS` only: the local user on a desktop, where the port is loopback, and the operators when hosted. It is what "Retry" on an errored processor and "Rebuild index" call ([§10](#10-sync-safety)). |
| Package registry (`packageRegistryUrl`, `PH_REGISTRY_URL`, `packages.dynamic`, `cspRegistrySync`) | unset | M0 | unset | `installPackage` loads code into the process. The project ships its models in its build. |
| Attachment storage | File system under the user data dir; `PH_ATTACHMENT_URL_SIGNING_SECRET` from the keychain ([15](15-deployment-and-operations.md#per-install-secrets)) | M0 | S3, which needs no signing secret | File storage with a Postgres read model writes to the OS temp folder. |
| `ATTACHMENT_READS_FOLLOW_DOCUMENT_POLICY` | `true` | M0 | `true` | It needs `REACTOR_AUTH_ENFORCEMENT=true`, which is the `authEnforcement` flag; without it the Switchboard refuses to start. Unset in trusted-team mode. |
| `dev` host | never installed | M0 | never deployed | |

The flags are set once, in `powerhouse.config.json`, which both hosts read as `protocol`. A `REACTOR_*` variable that contradicts them fails the start:

```json
{
  "connect": {
    "reactor": {
      "featureFlags": {
        "documentDecisions": true,
        "authEnforcement": true,
        "authGroups": true,
        "authConditions": true
      },
      "createSignaturePolicy": "v2-required",
      "unsupportedStoredDocuments": "refuse"
    }
  }
}
```

Each flag needs the one before it. `authConditions` is on from M0 although the one place v1 could use a condition (`WATCH` and `UNWATCH` for another address, [§4](#4-authorization-invariants)) isn't expressed in the issue policy, because a flag can't be turned on later over existing data. `undoV3` stays unset, which is on.

### What trusted-team mode sets

If Q2, Q3 or Q20 fails, the release ships in trusted-team mode ([04](04-identity-and-access.md#trusted-team-mode), P36). The decision is taken once, at M0 exit, before any workspace that will be kept exists. It changes two rows and nothing else:

| Setting | Trusted-team mode |
|---|---|
| `connect.reactor.featureFlags` | All four `false`, in every build of the release. No document carries a policy: a reactor with the flags off still checks one, without its roster grants (Q38). |
| `ATTACHMENT_READS_FOLLOW_DOCUMENT_POLICY` | Unset, because it can't start without `authEnforcement`. An attachment read is then decided by the host's permission on the referencing document, which is the drive gate. |

`AUTH_ENABLED`, `DOCUMENT_PERMISSIONS_ENABLED`, `DEFAULT_PROTECTION` (off, with explicit protection per drive), `REQUIRE_AUTHENTICATED_CALLER`, `ADMINS` and the refused reactor subgraph write mutations stay as in the table, because trusted-team mode depends on the drive gate.

## 4. Authorization invariants

The grants in [04](04-identity-and-access.md#roles-as-rosters) are the first line. Their platform support is Q2, and in trusted-team mode every member can write everything in the drive. So every consumer also checks the signer, in both modes:

- **The bot is its app key.** A signer is the bot when its app key is the workspace's bot key: `workspace.switchboard.appKey`, or a `formerSwitchboards` key for an operation older than that entry's `replacedAt` ([03](03-domain-model.md#shared-types)). The signer's address plays no part. In the solo shape the desktop Switchboard's key is delegated to the user's own address, so the address can't tell the bot from the user.
- **Bot-only operations** are the lists in [04](04-identity-and-access.md#roles-as-rosters): the system operations (`ASSIGN_NUMBER`, `RENUMBER`, `RAISE_NUMBER_FLOOR`, `REGISTER_*`, `APPLY_REMOTE`, `MARK_PUSHED`, `SET_CONFLICT`, `REPOINT_GITHUB_ISSUE`, `SET_SYNC_STATUS`, `IMPORT_*`), the operations behind mutations (`UPSERT_MEMBER_PROFILE`, `SET_MEMBER_GITHUB`, `SET_WORKSPACE_SLUG`, `ADD_GITHUB_CONNECTION`, `REMOVE_GITHUB_CONNECTION`, `REGISTER_AGENT`, `UPDATE_AGENT`, `REVOKE_AGENT`), `INIT_WORKSPACE`, `INIT_PROJECT`, the remote comment operations and every roster operation. One whose signer is not the bot is **forged**: `issue-index`, the notifier, github-sync, automation and roster sync ignore it, the index marks the document "has forged operations", and admins are notified (`forged_operation`, [11](11-notifications-and-dashboards.md#event-types)). A member's address with any other app key is forged the same way. The reducers also refuse these operations when they can read the signer (Q18).
- **Attribution** never comes from inputs alone. `ActorKind` `BOT` and `GITHUB` derive from the bot's app key only; `AGENT` derives only when the signer's app key is a registered agent key **and** the signer's address equals that agent's `onBehalfOf`; `actorLabel` renders as secondary text, never as the actor's name; `createdBy`, `createdAt` and `agentId` inputs count only on bot-signed operations ([03](03-domain-model.md#shared-types)). If Q18's fallback adds an `actor` input, it counts on a member-signed operation only when it equals that operation's signer; `issue-index` compares them and treats a mismatch as forged.
- **Admin-only** configuration operations and **author-only** rules are checked in the mutation or route that dispatches them, in the UI, and, when Q18 allows, in the reducer.
- **Role changes** go only through `setRole`, which the bot signs. A roster operation from any other signer is forged and admits nobody.
- **Policies** come from one template per document type ([04](04-identity-and-access.md#building-and-adopting-a-policy)). The client that creates a document writes it into the initial state, and the owner's bot compares the policy with the template before it adopts the document. A policy that differs, or that names a `creator`, quarantines the document: its creator's key may rewrite that policy at any time and nothing in the platform reports it (Q38), so the bot doesn't adopt it, the index serves it nowhere, and admins are told.
- **The bot's signature means the bot acted** only while the reactor subgraph's write mutations are refused to non-admins ([§3](#3-settings-per-shape)). Through them any caller with table WRITE gets an unsigned operation signed by the bot's key, so every check above that trusts the bot's app key would accept it (Q38).
- **Deletes** go only through the `deleteWorkspaceDocument` mutation (P18).
- **The bot is not an admin.** Its writes pass because the workspace's policies grant the bots roster, which holds its address ([04](04-identity-and-access.md#roles-as-rosters)). If Q20 fails, the bot writes with a dedicated signer, a keypair and address of its own that the owner grants per drive. `ADMINS` is never the fallback, for the bot or for a member, in any mode ([13](13-open-questions.md#powerhouse-behavior-to-verify)). On a desktop the bot's key is delegated to the user's own address, and that address is the install's one admin: nothing is added to `ADMINS` for the bot, but its writes there pass as the user's would, so Q20 is measured on a hosted Switchboard.
- **Watchers.** `WATCH` and `UNWATCH` for another address are admin-only; members and guests change only themselves. The UI enforces it (the Watching toggle and the `watchAction` helper refuse another address), and the agent API has no watch tool. The issue policy can't compare an operation's input with its signer, so a raw client can still write `WATCH` or `UNWATCH` for another address. A watcher change made for someone else always appears in the activity ([05](05-issues.md#activity-timeline)).

**In trusted-team mode** the grants don't exist, so the admin-only and author-only rules hold only in the UI, the mutations and the MCP routes: a member with a raw client can dispatch any operation that isn't bot-only. What still holds is the drive gate (the owner's permission tables admit only roster addresses and their device keys), the forged-operation check on the bot's app key, role changes and deletes through mutations, and the bot outside `ADMINS`. There are no guests and no restricted projects, because both would be promises nothing enforces. With `authEnforcement` off, the docs don't say that a signer's address is verified, so whether an address in the activity is more than a claim by an admitted member is part of Q18 ([04](04-identity-and-access.md#trusted-team-mode)).

## 5. Identity, agents and devices

- **Renown credentials** live in Connect's storage and, for a device, in the desktop Switchboard's `.ph` folder ([§6](#6-secrets)). **Lost device**: Account settings → Devices & home → Sign out device calls `revokeDevice` on the home and on every owner. Each owner marks the key revoked in its own `devices` table, drops it from its permission tables and calls `invalidateCredential` ([04](04-identity-and-access.md#devices)). Whether an owner can also refuse the key on the sync path at once is Q36; if it can't, sign-out revokes the Renown delegation, and the dialog states how long a revoked device can still sync. The GitHub section links to GitHub's revoke page.
- **Agent pairing** ([10](10-agent-api.md#pairing)): the code is 10 characters from a 32-symbol alphabet (50 bits), single use, 10 minutes. A wrong code names no pairing, so the limits are these: 20 wrong codes per source IP address per hour on the unauthenticated `pair` route, 20 pairings created per member per hour, and a pairing locked after 5 `approveAgent` calls with a wrong fingerprint. The bridge and Connect show the same key fingerprint (the last 8 characters of the `did:key`) and the member must match it before approving; the bridge shows the server URL before it calls `pair`; pairing URLs are `https`, `127.0.0.1` or `http://*.ts.net` only (Tailscale encrypts the last; a bare `100.x` address is refused). Pairing always needs the delegation; there is no mode without it.
- **Pairing from one of the user's Tailscale devices** ([10](10-agent-api.md#from-one-of-your-tailscale-devices)) skips the code and the typed fingerprint: the desktop app lists the request to the install owner, who approves it in a dialog that shows the device WhoIs named and the fingerprint the remote terminal shows. A request counts only when it arrives on loopback, its last `X-Forwarded-For` entry is a tailnet address, and WhoIs names an untagged, unshared node of the same Tailscale user. The residual risk: another OS user or process on the desktop can send `X-Forwarded-For` to `127.0.0.1` itself and raise a prompt that names one of the user's devices for its own key. The prompt still needs the owner to approve it, the delegation still names that key, and a web page can't do this, because the Origin check refuses `/api/issueyard/*` requests that carry an `Origin` ([§2](#origin)).
- **Bearer JWTs** carry `exp` ≤ 1 h. They carry no `aud`: Switchboard refuses a bearer token that names an audience. An agent's key may be registered in several workspaces of one Switchboard, so the bridge names the session's workspace in a header, and the MCP route serves it only where the key is registered and unrevoked. Removing an agent from one workspace stops it there on the MCP route; the `agent-revocation` plugin refuses the key's bearer on every path only once no workspace on that Switchboard grants it ([10](10-agent-api.md#expiry-and-revocation)). `prepareId` is 128 bits and bound to the session key.
- **External refs** ([10](10-agent-api.md#external-refs)) are lookup keys scoped to a workspace, never identities. A ref held by an issue the caller can't see answers "externalRef is in use." with no issue, project or key, and `ext:` with it answers `not_found`.
- **Prompt injection.** Issue and comment text reaches agents as data: `iy_*` results mark spans from outside authors (GitHub users, other members) with their origin, and the agent prompt says so ([05](05-issues.md#copy-actions)). Write calls are rate-limited per session ([§9](#9-api-limits)).
- **What an agent may send to GitHub.** Per agent, "may post to GitHub" is a switch set at pairing, default off (P26). It gates non-internal comments (`iy_comment_add internal:false`), publishing (`publish: true`), and edits to the synced fields (title, description, labels, assignees, state) of a tracked `TWO_WAY` issue (P38). With the switch off, the MCP route returns `denied: github_posting`. Native issues and internal comments are unaffected, and an omitted `publish` resolves to `false` instead of being denied ([10](10-agent-api.md#limits-on-agents)).
- **github-sync checks agents again.** An agent holds a delegated key, so it could skip the MCP route and sync operations it signed itself. Before github-sync pushes anything caused by an operation whose signer's app key is a registered agent key, it reads that agent's entry: it pushes nothing for a `READ_ONLY` agent, a revoked or expired one, or one whose `mayPostToGitHub` is off, and it records why on the issue ([08](08-github-sync.md#agents-and-github)). The MCP route is the first check and the push is the second.
- **Owner URLs from links.** An invite deep link carries a Switchboard URL, and the bridge's `pair` command takes one. The app, and the bridge, show the URL and ask before they send anything there, and accept `https` or loopback only; the bridge also accepts `http://*.ts.net`.

## 6. Secrets

| Secret | Where | Rules |
|---|---|---|
| GitHub user tokens and refresh tokens, PATs | The owner's encrypted token store ([02](02-architecture.md#secrets)) | Never in documents, operation inputs, logs or GraphQL: a pasted token travels in the body of an HTTP route ([08](08-github-sync.md#authentication)). Refresh tokens are as sensitive as passwords (6 months, not revocable by the app). |
| Token-store key (`ISSUEYARD_TOKEN_KEY`) | Desktop: the OS keychain, created by the bootstrap. Hosted: the environment, from the secret store ([15](15-deployment-and-operations.md#per-install-secrets)) | 32 random bytes. Never in the repository, the image or a log. Without it the store is unreadable. |
| Attachment signing secret (`PH_ATTACHMENT_URL_SIGNING_SECRET`) | Desktop: the OS keychain, created by the bootstrap. Hosted: none, because S3 presigns | At least 32 characters. |
| Host keypair and its Renown credential (the bot's identity) | `.ph/.keypair.json` and `.ph/.renown.json` under the user data dir, mode `0600`; on a hosted Switchboard, in the mounted `/data` volume ([15](15-deployment-and-operations.md#bot-identity)) | Powerhouse owns the location, so these are files, protected by disk encryption on a desktop and by the volume's access rules when hosted. Backed up with the deployment's secrets, and on a desktop in each backup the owner makes, which is why a backup is kept as private as the data folder ([15](15-deployment-and-operations.md#desktop-backup)). A restore in the app puts a backup's keypair in place: only the install owner asks for it, from the Connect origin, and only from a backup whose install record names that owner. A lost or leaked key is replaced with `SET_SWITCHBOARD`. |
| The bot wallet's key (hosted) | The operator's secret store | Used only to sign the bot in and to renew its credential; never on the server. |
| GitHub App private key, webhook secret | Hosted environment only | Never on a desktop. |
| Agent keys | The bridge, on the machine where the agent runs (the OS keychain, else a file with mode 0600) | The Switchboard never holds them. |
| Invite tokens | Hashed in the invitations table | 128 bits, 7 days, optional maximum uses, single use by default; the UI shows that a used link is spent. |
| Pairing codes | Pairings table | [§5](#5-identity-agents-and-devices). |
| Webhook endpoint tokens | Switchboard webhook registry | Rotated from Settings → GitHub. |
| Renown session | Connect storage | [§5](#5-identity-agents-and-devices). |
| Attachment hashes | Document state and history | A hash is a capability ([§8](#8-input-handling)). |

Data at rest on a desktop: the PGlite stores hold the full history of every synced workspace, the `.ph` folder holds the host keypair and the encrypted token store, Connect's storage holds the Renown session. The install documentation requires disk encryption and the app shows the data-at-rest inventory under Account settings → Devices & home.

## 7. GitHub integration hardening

- `GitHubConnection.host` is `github.com` unless `ISSUEYARD_GITHUB_HOSTS` allowlists the host. Hosts are resolved once; private and link-local ranges are refused (SSRF). A `301` is followed only to the same host.
- `secretRef` is never a free string: `env:` refs come from an allowlist (`GH_TOKEN`, `GITHUB_TOKEN`) and only on a desktop; `gh-cli:` refs only on a desktop; a connection may reference a secret only if the caller created it or an admin chose it in the dialog.
- `gh auth token` runs through `execFile` with an argument array; no shell.
- A team's GitHub App has one webhook endpoint per Switchboard. The handler matches `installation.id` to a known connection and `repository.id` to a repository bound through it before acting; anything else gets `200` and is dropped ([08](08-github-sync.md#hosted-switchboards)).
- Tokens are used only for the repository they were bound to; a member's token posts only that member's comments. One exception, read-only: the state of a pull request linked from an issue but living in an unbound repository is read with a connection through which the workspace already binds another repository of the same host and owner ([08](08-github-sync.md#pull-requests)); with no such connection the link's snapshot isn't refreshed.
- Nothing Issueyard writes to GitHub contains an attachment hash ([§8](#8-input-handling)).

## 8. Input handling

- **Markdown** (descriptions, comments, plans, initiative text, GitHub-imported bodies) renders through a sanitizer with an allowlist schema: no raw HTML (HTML blocks render as escaped source), URL schemes `https`, `http`, `mailto`, `attachment` and `mention` only, `rel="noopener noreferrer"` and `target="_blank"` on external links, `mention:` targets matching `^0x[0-9a-f]{40}$` or `agent:<OID>`, `attachment:` targets matching `^attachment://v1:[0-9a-f]{64}$`. The same schema applies in Write mode decorations.
- **Remote images are click-to-load.** An image whose source is not an attachment renders as a placeholder that names the host ("Load image from example.com"). It loads when the reader clicks it, for that view only. A remote image loaded on open would tell its server who opened the issue, when and from which address, and a GitHub issue body imported from GitHub can carry one. Attachment images load directly.
- **CSP** on the Connect build: `default-src 'self'`, `script-src 'self'`, `img-src 'self' https: data:` plus the attachment service, `frame-ancestors 'none'`. `connect-src` lists `'self'`, Renown and the Switchboards Connect talks to. For the hosted Connect that is its own Switchboard and the attachment bucket, written by the image's entrypoint. A desktop Connect also talks to the owners in its account registry, which no build can know: the desktop shell applies the list at start from the registry, and an owner added later (an accepted invite, a changed home) takes effect after the reload Connect triggers. The generated shell doesn't let the app set its CSP at start (Q28, checked on 2026-12-05: `csp: null`, and no setting changes it), so the fallback applies, with less behind it than planned. What the desktop Connect serves today is one baked `<meta>`: `script-src 'self' 'unsafe-inline' 'unsafe-eval'; worker-src 'self' blob:; object-src 'none'; base-uri 'self';`. It has no `default-src`, `connect-src`, `img-src` or `frame-ancestors`, and no header carries a policy, so nothing restricts the hosts the page fetches from, and the sanitizer is the barrier. Setting `connect-src` as `'self' https: wss:` plus the loopback Switchboard needs a change in Connect's build or in the shell, and is a finding for M9 hardening ([13](13-open-questions.md#platform-defects-found-on-630-dev17)).

  The hosted Connect image doesn't meet `script-src 'self'` either. As built on 2026-12-06 its header carries `script-src 'self' 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval'`, because the Connect build needs them, as the desktop's `<meta>` does. Its other directives are as above. This gap is a finding for M9 or M10 hardening, in 13.
- **URL parameters** (`?newIssue=1`, `title`, `description`, `project`, `?issue=`): lengths capped (title 500, description 20,000), and a dialog opened from a link never pre-checks Publish and shows "Prefilled from a link" ([05](05-issues.md#prefill)).
- **Files an agent names.** The bridge reads an attachment `path` only under its working directory or the OS temp directory, and the Switchboard never reads a path ([10](10-agent-api.md#attachments)).
- **Deep links.** `issueyard://invite/<token>` is confirmed in the desktop app before the owner in it is contacted ([§5](#5-identity-agents-and-devices)).
- **Attachments**: the server sniffs the type; images (raster only), video and PDF may be served inline, everything else with `Content-Disposition: attachment` and `application/octet-stream`; SVG is never inline; `X-Content-Type-Options: nosniff` and `Content-Security-Policy: sandbox` on downloads; file names are sanitized for headers and Markdown. Switchboard's `attachments` plugin serves the declared type, so our `attachment-guard` plugin, listed before it, sniffs and sets these headers and caps the upload body ([02](02-architecture.md#hosts)). Limits in [05](05-issues.md#attachments).
- **HTML previews** ([05](05-issues.md#attachments)). An HTML attachment never renders in Connect's origin. Connect downloads its bytes with the attachment client (`downloadBlob`) and decodes them as text, never through a `blob:` object URL, which would inherit Connect's origin and which the hosted `connect-src` doesn't allow anyway. It renders them in two nested frames, both `<iframe sandbox="allow-scripts">` with `srcdoc`, `referrerpolicy="no-referrer"` and no `src`. The sandbox never adds `allow-same-origin`, `allow-popups`, `allow-top-navigation`, `allow-forms`, `allow-modals` or `allow-downloads`, so the page has an opaque origin and can't read Connect's storage, cookies, Renown session or reactor. The outer frame holds only our wrapper document, whose `<meta>` CSP is `default-src 'none'; frame-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'`. The inner frame's `srcdoc` (escaped `&` and `"` in the attribute) starts with a `<meta>` CSP that comes before any byte of the attachment: the same policy without `frame-src`, then a script that deletes every `RTC*` global. No CSP governs WebRTC, so without that script a page could send STUN and TURN packets to any host; nested frames are cross-origin to the page and workers are refused, so it can't get fresh constructors back. Before framing the page, Connect parses it inert (`DOMParser`) and removes `<link>` elements whose `rel` is `preconnect`, `dns-prefetch`, `prefetch`, `preload`, `modulepreload` or `prerender`, because WebKit opens a preconnect's connection despite `default-src 'none'`. So the page runs its inline scripts and styles and shows `data:` and `blob:` media, and reaches no network: no fetch, remote image, CSS `url()`, prefetch, nested frame, form, WebRTC, `window.open` or top navigation. Two limits remain, both from pages whose scripts run: a script that adds a hint `<link>` at run time can still make WebKit preconnect, and a script that never yields blocks Connect wherever the browser runs the frame on Connect's thread (WKWebView always). The wrapper exists because a sandboxed page can still navigate its own frame (`location = …`, `<meta http-equiv=refresh>`). That request would tell a third party who opened the issue, which the remote-image rule above forbids. The hosted Connect's `default-src 'self'` already blocks it, but the desktop's baked `<meta>` and a development Connect have no `frame-src`, and there the wrapper's `frame-src 'none'` blocks it. "Open in new window" (web only) opens an `about:blank` window inside the click, writes only the wrapper into it and clears its `opener`. That window is same-origin with Connect, so the page's bytes live only in the wrapper's sandboxed frame. The attachment route doesn't change: it still serves HTML as `application/octet-stream` with `Content-Disposition: attachment`, so a direct hit never renders on the Switchboard's origin.
- **Text previews** ([05](05-issues.md#attachments)). Text attachments download the same way and render in Connect's origin, as React text nodes only: code and plain text are never parsed as HTML, and a Markdown file goes through the sanitizer above, so its raw HTML shows as source and its remote images wait for a click.
- **Attachment hashes are capabilities.** Bytes are served to anyone who can read a document that references their hash. So whoever learns a hash can reference it from a document of their own and read the bytes. A hash therefore never leaves the system: not in a GitHub issue body or comment, not in a log, not in a notification payload, not in telemetry. Where a file must be named outside, Issueyard writes an opaque id from the owner's `attachment_links` table ([03](03-domain-model.md#switchboard-private-tables)), and the link it forms serves no bytes by itself ([08](08-github-sync.md#body-rendering)). Inside the system a hash is as visible as the document that holds it, which is why removing an attachment doesn't unpublish it ([02](02-architecture.md#attachments)).
- **Find/replace edits** from agents act on the stored Markdown only and pass through the same sanitizer when rendered.

## 9. API limits

| Surface | Limit |
|---|---|
| `listIssues.first`, `issuesByIds.ids` | ≤ 500 |
| `issueGroups.firstPerGroup` | ≤ 100 |
| `listIssueIds` | ≤ 5,000, 10 per minute per address |
| `searchIssues.text`, `iy_search.query` | ≤ 200 characters |
| `iy_issue_create.externalRef` | 1–200 characters matching `^[a-z0-9][a-z0-9._-]*:\S+$` |
| `searchIssues`, `iy_search`, `iy_issue_list` with `query` | One bucket: 60 per minute per address |
| Subscriptions | One `indexChanges` and one `inboxChanged` per connection |
| Mutations | 120 per minute per address; `SET_PREFERENCE` on the account document takes keys from the known list and values ≤ 16 KB (reducer) |
| MCP | 60 writes per minute per session (`iy_issue_create_many` counts one per item); bodies ≤ 1 MiB except attachment uploads |
| Operations a signer syncs to an owner | 600 per minute and 20,000 per day per signer address and workspace; the bot is exempt ([§10](#10-sync-safety)) |
| SQL | `statement_timeout` 5 s on index queries |

Exceeding a limit returns a typed error, and the client backs off and says so. GraphQL answers `LIMIT_EXCEEDED` for an argument over its size and `RATE_LIMITED` with `retryAfter` for a rate ([18](18-index-api.md#errors)). The MCP server answers `rate_limited` with the seconds to wait ([10](10-agent-api.md#errors)).

## 10. Sync safety

- **Timestamps** in inputs are client-chosen. The owner records each operation's arrival time; the notifier's 7-day cutoff and the automation timers use arrival time, and operations with `at` more than 5 minutes in the future are refused by the mutation or route that submits them. Membership changes take effect by arrival, not by `at`.
- **Document growth.** Operations are kept forever, and a member's Connect can sync as many as it likes: the API limits of [§9](#9-api-limits) don't cover the sync path. So each owner counts the operations every signer syncs to it, per workspace. A signer over 600 a minute or 20,000 a day is logged and reported to the operator ([15](15-deployment-and-operations.md#monitoring)). Where Q36 gives the owner a hook on the sync path, the owner also holds that signer's operations back until the window passes, and their Connect shows "Syncing is slowed down". Without the hook the count is a detector, and an admin removes the member. The bot is exempt; an import is bot-signed and paced by the importer.
- **Dead letters** ([02](02-architecture.md#concurrency), Q17) wedge a document. An address in `ADMINS` clears one with the `clearDeadLetter` mutation of the index subgraph or through the `inspection-admin` API: the local user on a desktop, the operators on a hosted Switchboard. The notifier's hourly sync watch tells the workspace's admins (`sync_stuck`) when a document stays in `ERROR` for an hour; operations from removed members are cleared automatically.
- **Replicas** forward operations as Connect signed them; a replica's own key never appears as a signer in a workspace drive, and its processors are read-only ([02](02-architecture.md#deployment-shapes)).
- **Credential expiry offline.** Whether an operation signed after its credential expired is accepted when it syncs is Q37. Until it is measured, the app blocks edits after expiry and says so ([04](04-identity-and-access.md#offline-and-credential-expiry)).
- **Denied after sync** ([04](04-identity-and-access.md#enforcement-per-shape)) is shown to the author, never silently dropped.

## 11. Privacy and retention

| Data | Kept | Removed by |
|---|---|---|
| Operation history, including deleted comment bodies | Forever | Privacy-request erasure of the whole document (`PURGE_DOCUMENT`, hosted privacy plugin) |
| Deleted comment text in the search index and `activity.summary` | Removed on `DELETE_COMMENT` | The index processor |
| Attachment bytes | Until no document's history references them | Erasure |
| Notifications | 30 days after deletion, 180 days total | Automation purge ([11](11-notifications-and-dashboards.md)) |
| `agent_calls`, `prepared_writes`, pairings | 180 days; 60 s for a batch never committed, 10 min for a committed batch's result ([10](10-agent-api.md#external-refs) reads it); 10 min | Automation purge |
| Dead letters | Until cleared | Operator |
| Logs | 30 days, never with tokens, bodies or Markdown | Operator |

The hosted host lists the `privacy` plugin (`PH_PRIVACY_ENABLED`, `PH_PRIVACY_DEPLOYMENT_SECRET`). Admins redact one comment with `REDACT_COMMENT` (P27): the body is blanked in state, index and activity; earlier operations keep it until a purge, and the UI says so.

## 12. Supply chain and release

- Powerhouse packages pinned exactly ([02](02-architecture.md#versioning)); dependency updates reviewed, no `^` ranges.
- The hosted images are built from this repository's source and run `ph run switchboard` with our host files. They never install Issueyard from a registry, and the stock Docker files are removed ([15](15-deployment-and-operations.md#the-hosted-images)).
- The Tauri updater verifies updates: `updates.pubkey` in `app.json`. The private key and its password exist only in `~/.tauri/` on the lead's Mac and in the GitHub secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, which only the desktop build step of the release workflow reads: `pnpm install` and its install scripts never see them.
- **Releases** come from `.github/workflows/desktop-release.yml`, run by hand on the default branch with `publish` on ([release](../operations/release.md)); without it the workflow builds any branch and publishes nothing. It refuses to start when either updater secret is missing. Windows, macOS and Linux build from one commit, and each build fails when its feed file doesn't offer a signed installer at this release's address. One last job, the only one with a write token, publishes `v<version>` at that commit after every build passed, and it never checks out the repository.
- **The desktop stack's dependencies resolve as of the built commit.** The desktop runner vendors the stack with `npm install` and no lockfile, so the build step sets npm's `before` to the commit's time: every system ships the same versions, and nothing published during a build reaches an installer. Pinning the stack to `pnpm-lock.yaml` is upstream work (T-338 in powerhouse-cf).
- **OS code signing is deferred until publish** (2026-12-08): releases ship unsigned Windows and macOS installers, so the operating system warns at the first install, and [release](../operations/release.md#unsigned-installers) tells users how to get past it. `scripts/ci/desktop-signing.sh` turns signing on per platform once its secrets exist: a Windows code-signing certificate and an Apple Developer ID with notarization ([13](13-open-questions.md#prerequisites)). The updater's signature protects updates; it does not stop the operating system from warning about, or refusing, an unsigned first install. 14-23 stays open until the certificates exist.
- The GitHub App client id is public by design; the dialog warns against entering codes the app didn't show ([08](08-github-sync.md#the-issueyard-github-app-local-default)).
- A security fix while pinned to a prerelease is applied as a patch release of this project, with the Powerhouse upgrade tracked separately.

## 13. Open security questions

Each row is a spike in [13](13-open-questions.md#powerhouse-behavior-to-verify). The last column is the shortcut that must not be taken when the answer is no; the fallback the specs do take is in 13.

| Question | Blocks | Insecure fallback to avoid |
|---|---|---|
| Q2: in-document grants with roster principals | M1. With Q3 and Q20 it decides between enforced roles and trusted-team mode at M0 exit | Enforced-looking roles over grants that don't hold: guests or restricted projects offered in trusted-team mode, or the consumer-side checks of [§4](#4-authorization-invariants) dropped. |
| Q3: a grant API for the permission tables | M1, because `createWorkspace` writes the grants; it also decides the shared feature set at M0 exit | Members in `ADMINS`, or a shared drive with no per-member gate. If no address can be admitted to one drive, there is no safe shared workspace, and the product owner decides ([13](13-open-questions.md#spike-outcomes-and-what-ships)). |
| Q38: a policy a member's client writes into a document it creates | M1 | Serving an off-template document like any other because the platform stored it, or trying to refuse it on push, which dead-letters the rest of that push (Q27). The write mutations Q38 also found open are closed by the `reactor-writes` plugin ([§3](#3-settings-per-shape)). |
| Q18: a verified signer in reducers, processors and the history | M1 | An `actor` input accepted without comparing it with the operation's signer; an unverified address shown as a verified author. |
| Q20: bot writes under enforcement | M1 | The bot's address in `ADMINS`. |
| Q26: device key delegation | M8; it runs in M0 | The desktop Switchboard reusing the user's Connect credential, so devices can't be signed out one by one. |
| Q28: CORS and `Origin` control on Switchboard | M0 | Relying on loopback alone. |
| Q33: desktop bootstrap | M0 | A desktop Switchboard that starts without `REQUIRE_AUTHENTICATED_CALLER` or without an admin check "until the user signs in". |
| Q36: refusing a revoked device on the sync path | M8 | Presenting sign-out as immediate when a revoked device can sync until the next credential check. |
| Q37: offline and credential expiry | M0 | Operations signed after expiry accepted without limit, or offline work dropped without telling its author. |

## Acceptance criteria

Criteria about guests, restricted projects and denied operations don't apply to a release in trusted-team mode; criteria 5 and 6 replace them.

1. [M0] On a desktop install, `curl http://<lan-ip>:<port>/graphql` from another machine fails to connect; `curl http://127.0.0.1:<port>/graphql` without a token returns `401`; `/health` returns `200`.
2. [M0] The `connect.reactor` block of the desktop build's `powerhouse.config.json` equals the JSON in [§3](#3-settings-per-shape), and a start with `REACTOR_AUTH_ENFORCEMENT=false` in the environment fails and names the variable.
3. [M8] The hosted Switchboard image and the hosted Connect image carry the same `connect.reactor` block as the desktop build of the same release.
4. [M1] A request to the index subgraph or an Issueyard route with a valid token and an `Origin` outside the accepted list is refused with `403`; the same request with no `Origin` header is served.
5. [M1] In a trusted-team build the four flags are `false`, `ATTACHMENT_READS_FOLLOW_DOCUMENT_POLICY` is unset, the Switchboard starts, and the install's one address is the only entry in `ADMINS`.
6. [M8] In a trusted-team build a non-member can neither sync a workspace drive nor read one of its attachments, and neither the bot's address nor a member's is in the hosted owner's `ADMINS`.
7. [M1] A raw client dispatching a bot-only operation as a member (`RAISE_NUMBER_FLOOR` on a project) changes no index row, and the index marks the document "has forged operations". The same operation signed with the member's address and an app key that is not the bot's is treated the same way. From M3 the same holds for `IMPORT_REMOTE_COMMENT`, which leaves no comment in the index; from M6 the forged operation also produces a `forged_operation` notification to admins and no other notification ([11](11-notifications-and-dashboards.md#acceptance-criteria)).
8. [M1] A description containing `<img src=x onerror=alert(1)>`, a `javascript:` link and an `<iframe>` renders as text and inert links in the issue panel and page.
9. [M6] The same text imported from a GitHub issue body renders the same way in Connect and the inbox pane.
10. [M1] A Markdown image with a remote source makes no network request until the reader clicks its placeholder; an attachment image loads at once.
11. [M1] An uploaded SVG downloads as an attachment and never renders inline; a PNG renders inline with `nosniff`.
12. [M3] The body of an issue published from an issue with an attachment contains no `attachment://` reference and no 64-character hash, and the link in it serves no bytes to a caller without a token.
13. [M8] A webhook delivery about a repository the workspace didn't bind, with a valid signature, changes nothing and returns `200`.
14. [M3] A connection with `host: 169.254.169.254` or `secretRef: env:ISSUEYARD_GITHUB_PRIVATE_KEY` is refused with a typed error.
15. [M4] A pairing code is spent after one use. The 21st wrong code from one IP address in an hour gets `429`. Approving requires the matching fingerprint, and five wrong fingerprints lock the pairing.
16. [M3] `?newIssue=1&title=…&description=…` opens the dialog with Publish unchecked and the prefill notice. (The Publish toggle arrives with GitHub sync in M3; the prefill and its notice exist from M1.)
17. [M2] `listIssues(first: 10000)` returns `LIMIT_EXCEEDED`, and the 61st `searchIssues` in a minute returns `RATE_LIMITED` with `retryAfter`.
18. [M4] The 61st `iy_search` with `limit: 20` in a minute returns `rate_limited`, while 300 calls with `limit: 5` in the same minute all succeed. A `iy_search` query of 201 characters is refused.
19. [M4] With "may post to GitHub" off, an agent's title edit on a tracked `TWO_WAY` issue returns `denied: github_posting`, and the same edit on a native issue succeeds.
20. [M4] A title edit that a `READ_ONLY` agent signs with its delegated key and syncs without the MCP route is never pushed to GitHub, and the issue records why.
21. [M8] Sign out device makes the device's next sync fail on every reachable owner at once, or within the interval the dialog states if Q36 fails.
22. [M8][staging] A signer that syncs 601 operations in a minute to a hosted owner raises the operator's alert.
23. [M7][manual] The Windows and macOS installers of a release pass the operating system's signature check on a clean machine, and the updater refuses an update signed with another key.
24. [M0] With the hosted and desktop auth settings of [§3](#3-settings-per-shape), a signed-in caller outside `ADMINS` who holds `WRITE` on a drive in the permission tables is refused `execute`, `deleteDocument` and `createEmptyDocument` with `Forbidden: insufficient permissions to write through the reactor subgraph: only the Switchboard's ADMINS may, and members write through sync`, on `/graphql/r`, on `/graphql` and over the WebSocket, and the drive is unchanged. A caller in `ADMINS` writes through `/graphql/r`, and the refused caller's writes through sync are stored on the Switchboard, a document she creates under the drive among them. With auth off, any caller writes through `/graphql/r`.
25. [M0] With `DEFAULT_PROTECTION` off, a drive whose id `protect-drives` protected before the drive existed answers `404` on `/d/<slug>` to a signed-in caller outside `ADMINS` and `200` to an admin, and a drive nobody protected answers `200` to that caller.
26. [M1] An HTML preview frame has `sandbox="allow-scripts"` and nothing else, `srcdoc` and no `src`, and `referrerpolicy="no-referrer"`, and the CSP `<meta>` precedes the attachment's bytes, which can't leave the `srcdoc` attribute. Served with no CSP of the host page, a page in it whose inline script runs makes no request through `fetch`, `document.cookie`, `localStorage`, `parent.document`, `top.location`, `location` (its own frame), `<meta http-equiv=refresh>`, `window.open`, a remote `<img>`, CSS `url()`, a nested `<iframe src>`, a form submit or an `RTCPeerConnection` to a STUN server, and leaves the top page as it was.

## Later

- Hardware-backed keys for devices and agents.
- Per-workspace rate limits and quotas on hosted Switchboards.
- Audit log export for admins.
- End-to-end encryption of drives at rest on replicas.
- A remembered per-host choice for loading remote images.
