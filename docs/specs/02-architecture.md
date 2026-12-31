# Architecture

This spec maps Issueyard onto Powerhouse `6.3.0-dev.17`: which process runs what, where data lives, how reads and writes flow, and which constraints shape the rest of the specs. The domain model itself is in [03-domain-model.md](03-domain-model.md).

## Summary

- Each **workspace is one Powerhouse drive** of type `powerhouse/reactor-drive`. Projects, issues, plans, initiatives, views and dashboards are documents in it.
- **One document per issue and per plan.** Conflicts, permissions, undo and processor work stay per issue.
- **The Switchboard that owns a workspace drive is its single writer for derived data.** It assigns issue numbers, syncs GitHub, builds the search index, writes notifications and runs automations. For a solo user, that Switchboard runs on the user's machine. This is a design rule, not a platform limit ([one authoritative Switchboard](#one-authoritative-switchboard-per-workspace)), and it runs as one process per workspace database.
- **Lists, boards and search read from a relational index**, built by a processor and served by an index subgraph ([18](18-index-api.md#schema)). They never load every issue document.
- **The UI is our own Connect host**: a custom layout and routes with no generic Connect chrome.
- **Agents use a domain MCP server** mounted as an HTTP route from a processor factory on the same Switchboard, so it can write.
- **Every shape runs the final enforcement flags from M0** (D18). No flag is turned on over existing data.

## Components

```text
                 ┌──────────────────────────── user's machine ────────────────────────────┐
                 │                                                                        │
 Browser / Tauri │  issueyard Connect build                                           │
                 │  - _app.tsx shell (sidebar, header, panels, ⌘K)                        │
                 │  - routes /$workspace/$projectKey/...                                  │
                 │  - reactor client, signs ops as the user (desktop: remote; web: worker)│
                 │            │ sync (GraphQL)          │ index queries (GraphQL)         │
                 │            ▼                         ▼                                 │
                 │  Switchboard (desktop host, loopback)                                  │
                 │  - owns the solo user's workspace drives, replicates the others        │
                 │  - processors: issue-index, allocator, github-sync, notifier,         │
                 │    automation, agent-gateway                                           │
                 │  - subgraph: issueyard index (permission-filtered)                 │
                 │  - routes: /api/issueyard/mcp, /api/issueyard/github/*         │
                 │  - secret store (GitHub tokens)                                        │
                 │            ▲ MCP (HTTP)                                                │
                 │  MCP clients (agents), through the bridge                              │
                 └────────────┼───────────────────────────────────────────────────────────┘
                              │ REST/GraphQL, polling
                              ▼
                           GitHub
```

With several devices or a team, the same Switchboard package also runs in the cloud as the owner of the drives, and each desktop's Switchboard keeps a synced replica ([Deployment shapes](#deployment-shapes)).

## Deployment shapes

### Roles a Switchboard plays

| Role | Meaning |
|---|---|
| **Home** | The Switchboard that holds an account's registry: the account's home drive with the `account` document, which lists the account's workspaces and devices. It also owns the account's personal workspaces. The desktop's own Switchboard for a solo user. A self-hosted cloud Switchboard, run by the user or their team, for anyone who uses more than one device (D19). There is no first-party service. |
| **Owner** | The Switchboard that owns a workspace drive: it created the drive or received it through a move, holds the private tables and the tokens, and runs every authoritative job for it (allocator, GitHub sync, notifier, automation, MCP server). It is recorded in `workspace.switchboard`. |
| **Replica** | A Switchboard that syncs a workspace drive from its owner (`remote.url` in the host file, or `this.syncManager.add` at runtime), serves the copy to its own Connect, and does only read-only processor work on it (`issue-index`). It never signs as the bot for that workspace. |

A Switchboard is the owner of some drives and a replica of others. The host makes one processor per drive and every instance receives every drive's operations (Q31), so no processor is started or stopped per drive. Every authoritative processor instead resolves each document to its workspace ([Processor instances](#processor-instances)), compares `workspace.switchboard.appKey` with its own key (`module.host.key`), and skips the documents of workspaces it doesn't own. The comparison uses app keys only. In the solo shape the desktop Switchboard's key is delegated to the user's address ([04](04-identity-and-access.md#devices)), so an address can never tell the bot from the user.

### Shapes

| Shape | Home and owner | Devices | What works offline on a device |
|---|---|---|---|
| **Solo, one device** | The desktop Switchboard | One | Everything: numbers within a second, lists, search, inbox, attachments. |
| **One account, several devices** | A self-hosted Switchboard in the cloud (the account's home) owns the personal workspaces | Each desktop runs its own Switchboard as a replica of every workspace in the account registry. A browser-only Connect attaches the owner's drives directly. | Editing, opening issues and plans, lists and search from the replica's index. Numbers stay provisional until the owner is reached; attachments, the inbox, GitHub status and agents need the owner. |
| **Team** | The team's self-hosted Switchboard owns the team workspaces | Each member's devices replicate them as above; the team workspace sits in each member's own account registry | As above |

The three shapes are one mechanism. The desktop host always runs a Switchboard, bound to `127.0.0.1`, and a Connect that attaches that Switchboard's drives as remotes; whether a drive is owned or replicated is a per-drive fact. The standalone cloud app and the installed Connect editor attach selected drives to a persistent browser Reactor. Each organization has one primary drive and one owner Switchboard. The account home can be separate. A browser can show an authorized list while the documents arrive. Offline the shared list and board views use the device’s authorized documents, group and sort the rows locally and keep pending edits visible.

Desktop and standalone use the generated Connect routes. The installed editor mounts the same [workspace pages](../../ui/embedded/pages.mjs) and [shell](../../ui/shell/shell.tsx) inside the selected Connect drive. The host owns identity, drive selection, history and the Reactor worker. The [drive adapter](../../ui/embedded/workspace.tsx) supplies the verified organization, owner API, personal preferences, write checks and sync status. The package adds no route, sidebar entry or dialog to Connect. A person adds the drive with Connect's **Add drive**, and [the drive asks them to approve its server](../../ui/embedded/drive-approval.tsx) on the first open. The package scopes its stylesheet and dialog portals to Issueyard. The [route coverage test](../../ui/embedded/navigation.test.ts) requires each new workspace route to be shared or explicitly designated as host-only. See the [three-host operator guide](../operations/three-hosts.md).

Every shape runs the same enforcement flags and the settings of [14 §3](14-security.md#3-settings-per-shape), and the desktop runs them from M0 (D18). There is no flags-off mode, so a solo workspace never has to be converted before it can replicate or move.

The first multi-device or team setup needs an operator: someone runs the hosted Switchboard with Postgres, S3, TLS and their own GitHub App ([15](15-deployment-and-operations.md#run-your-own-home)). The hosted shape, replicas, devices, invitations and the workspace move arrive in M8; M0 to M7 are built, tested and released on the solo shape.

### The account registry

- An account is a Renown address. Its **home** is the Switchboard where its registry lives. First run offers two choices: **This device only**, which makes the desktop Switchboard the home, and **Connect to a home Switchboard**, which takes the URL in an empty field. The desktop build ships no prefilled URL (D19). A hosted home creates an account only when `ISSUEYARD_ALLOWED_ACCOUNTS` is empty or lists the address.
- The home is not the credential source. A fleet has one credential source, and in v1 it is Renown at `connect.renown.url` ([04](04-identity-and-access.md#home-and-the-credential-source)). The home URL is an app setting that says only where the account registry lives. Storing credentials through the home (`connect.renown.switchboardUrl`) comes with in-page sign-in, which is Later (Q32).
- The home holds a **home drive** per account (`powerhouse/reactor-drive`, slug `account-<short address>`) with one `issueyard/account` document ([03](03-domain-model.md#account-issueyardaccount)): the workspaces the account belongs to (owner URL, drive id, slug, name, joined at) and the devices it has registered (label, the device Switchboard's key, last seen). Only that address may read or write the drive. The solo home drive and the account document exist from M1.
- A new device (M8): the user signs in with Renown; Connect reads the registry from the home (`account` query); the local Switchboard adds a remote for every membership (`attachReplica` mutation on the local Issueyard subgraph, which calls `this.syncManager.add` on the reactor that `hosts/desktop/plugins/replica-reactor.js` builds for the desktop host, S1; the sync manager persists its remotes itself, so nothing adds them again at start, and the `replicas` table is the record that `detachReplica` and the membership check use, Q26); Connect attaches each drive from the local Switchboard with `addRemoteDrive`. Creating a workspace, or accepting an invite on another Switchboard, adds a membership (`addMembership` on the home); leaving removes it; every device follows on its next connection.
- The registry lists the account's devices for the user. Owners can't read the account document, so each owner keeps its own `devices` table ([03](03-domain-model.md#switchboard-private-tables)). A device registers itself with its Switchboard's key when it first attaches: Connect calls `registerDevice` on the home and on every owner in the registry. **Account settings → Devices & home** lists devices; **Sign out device** calls `revokeDevice` on the home and on every owner, and each owner stops admitting that Switchboard ([04](04-identity-and-access.md#devices)). Whether an owner can refuse a revoked key on the sync path is Q36.
- The bridge learns each workspace's owner URL at pairing and from `iy_workspace_get` ([10](10-agent-api.md#pairing)); the registry keeps the same URL for Connect, so the MCP server is always the owner's.

### One authoritative Switchboard per workspace

A Switchboard can sync a drive that another Switchboard serves, so replicas are possible, but the allocator, GitHub sync, the notifier, automation and the MCP server do their work only on the owner, because the owner holds the private tables and the tokens. What follows:

- **Numbers.** Only the owner's allocator assigns them. A device offline from the owner shows provisional keys until it reconnects, in every shape but solo.
- **Attachments.** Bytes live in the owner's attachment service; a replica keeps none, so attaching and viewing need the owner.
- **Inbox and notifications.** Written by the owner's notifier and read from the owner; the badge keeps its last count offline ([11](11-notifications-and-dashboards.md)).
- **Agents.** The bridge talks to the owner's MCP server. The route is registered on every Switchboard and answers 404 when that Switchboard owns no workspace, so a replica serves no agent routes.
- **GitHub.** The owner's github-sync polls; a replica never talks to GitHub.
- **Lists and search** come from the local `issue-index`, so they work offline on every device with a Switchboard. The index on a replica is read-only and rebuilt from the replica's documents.
- **Ownership moves one way.** A workspace owned by a desktop can move to a cloud home ([Moving a workspace to a cloud home](#moving-a-workspace-to-a-cloud-home), D20). Cloud-to-desktop and cloud-to-cloud moves are backlog ([open questions](13-open-questions.md#product-questions), P6).
- **Conflicts.** Two devices of one account editing offline meet the same sync rules as two members ([Concurrency](#concurrency), Q17).

### Moving a workspace to a cloud home

**Settings → Workspace → Move workspace to a cloud home** (M8, D20) hands a workspace that a desktop owns to a cloud Switchboard. The user-facing flow is in [04](04-identity-and-access.md#moving-a-workspace-to-a-cloud-home); the operator procedure is in [15](15-deployment-and-operations.md#move-a-workspace-to-a-cloud-home). The move is one way. Each step that needs a Switchboard to act is one phase of the `moveWorkspace` mutation ([18](18-index-api.md#administrative-mutations)).

Preconditions, checked by the desktop before it starts and again before step 6:

- The user is signed in to the cloud home, and the cloud home admits the account (`ISSUEYARD_ALLOWED_ACCOUNTS`).
- The user is in the workspace's `owners` roster.
- This desktop owns the workspace: `workspace.switchboard.appKey` equals the desktop Switchboard's key.
- Nothing is pending: no operation waits to sync, no document is in sync `ERROR`, the push queue is empty, and every allocator row has `dispatched_at`.

Steps:

1. **Start.** Connect calls `moveWorkspace` with phase `PREPARE` on the cloud home. The cloud Switchboard checks the caller, reserves the workspace slug (`reserveSlug`) and returns the identity that step 6 puts in `SET_SWITCHBOARD`. The call carries only the workspace id, so `PREPARE` can't know the drive ids. A repeat call, once the workspace has arrived, protects its drives. Until then the cloud's drives are unprotected for a short window; a `driveId` argument would close it.
2. **Freeze.** Connect calls `moveWorkspace` with phase `FREEZE` on the desktop. The desktop bot sets the `moving` flag for the workspace in its private tables (`workspace_moves`, [03](03-domain-model.md#switchboard-private-tables)). While the flag is set, the allocator, github-sync, the notifier, automation and the MCP server skip the workspace. People keep editing; new issues keep their provisional keys. `FREEZE` is refused with `MOVE_NOT_READY` while an allocation is undispatched or a remote operation is unsynced. The same call starts step 3.
3. **Replicate.** The drives, and each restricted project drive, are copied to the cloud with their full operation history. The move continues only when the cloud reports the same document and operation counts as the desktop. The desktop Switchboard carries them: its `FREEZE` adds one remote per drive, named `move:<driveId>`, on the cloud's GraphQL endpoint. The desktop's reactor is the one `hosts/desktop/plugins/replica-reactor.js` builds, whose `gql` channels send the bearer token of the account the Switchboard is signed in as, the device's account. The cloud admits that account with a table row for the owner, so `FREEZE` refuses an owner the desktop isn't signed in as (`FORBIDDEN`) and a desktop that isn't signed in (`MOVE_NOT_READY`). The cloud holds none of the drive yet, so each remote starts with the desktop's own peer manifest, which the cloud shares because both run the same release ([15](15-deployment-and-operations.md#move-a-workspace-to-a-cloud-home), step 1). A retried `FREEZE` finds the remotes. The desktop's `CANCEL` removes them, and its `FINALIZE` removes them once step 8 has attached the replica remotes. Q26 found that a remote on the sending side fills a Switchboard that doesn't hold the drive when that Switchboard runs with `DEFAULT_PROTECTION` off, as a hosted owner does ([14 §3](14-security.md#3-settings-per-shape)). Q38 moved a workspace the same way from the owner's Connect.
4. **Copy attachment bytes.** The move job uploads the bytes of every attachment the workspace's documents reference to the cloud's attachment service. Uploads are by hash, so a retry sends only what is missing.
5. **Copy what can't be rebuilt.** The move job exports `agent_calls`, `invites`, `notifications`, `attachment_links` and `agent_external_refs` for the workspace and imports them on the cloud, in chunks of at most 1 MiB, each table in the order of a key unique within the workspace (`external_ref` for the refs, `id` for the others). Of `agent_external_refs` it copies the `final` rows, with their `origin_json`, and no `pending` row of a batch nobody committed or of a batch that's gone: prepared batches don't move. A `pending` row of a committed batch whose `INIT_ISSUE` outcome is unknown ([10](10-agent-api.md#external-refs)) may name a live issue, so it arrives `final`; if the issue never came to be, the cloud frees the ref as it frees any `final` ref of a gone issue. The cloud doesn't keep the 10 minutes the desktop holds such a ref while its issue isn't live. Tokens never move.
6. **Hand over.** An owner signs `SET_SWITCHBOARD {switchboard}` on the workspace document, naming the cloud Switchboard's app key, address and URL ([03](03-domain-model.md#workspace-issueyardworkspace)). In the same step the desktop's bot adds the cloud's address to the bots roster and to each roster's own policy; documents name the bot only through the bots roster, so no other document changes ([04](04-identity-and-access.md#roles-as-rosters)). From this operation on, the cloud's key is the bot. The desktop's key moves to `formerSwitchboards`, so the operations it signed before the handover still count as the bot's.
7. **Rebuild.** Once `SET_SWITCHBOARD` has replicated, Connect calls `moveWorkspace` with phase `FINALIZE` on the cloud home, which answers `MOVE_NOT_READY` until the desktop's `FINALIZE` (steps 6 and 8) has reached it: the desktop runs its own `FINALIZE` after `SET_SWITCHBOARD`. The cloud owner rebuilds its private tables from the documents ([03 recovery](03-domain-model.md#switchboard-private-tables)): allocator counters and reservations, the comment map, the GitHub issue link table. Cursors, ETags and the push queue start from scratch. Issues created during the freeze get their numbers now.
8. **Demote the desktop.** The desktop deletes its private rows and its tokens for the workspace (`move-forget.ts`), clears the `moving` flag, and keeps the drive as a replica of the cloud owner. The cloud home updates the membership's owner URL in the account document (`UPDATE_MEMBERSHIP`).
9. **Authorize again.** GitHub connections are connected again on the cloud, and repositories stay paused with "Needs a connection" until then ([08](08-github-sync.md)). Agents are paired again, because a pairing names the owner URL ([10](10-agent-api.md#pairing)).

A failure before step 6 is fully reversible. Phase `CANCEL` undoes it: the desktop removes the remotes of step 3, clears the `moving` flag and resumes its jobs, and the cloud deletes its copy and releases the slug. Connect cancels on the desktop first, so the cloud's deletion can't travel back over those remotes. After step 6 the cloud owns the workspace, `CANCEL` is refused, and steps 7 to 9 are retried there until they finish. v1 has no way back.

As built (2026-12-06): `FREEZE`, the replicate-and-compare step, the cloud's `PREPARE` and `FINALIZE`, step 8 and `CANCEL` work in process. The export and import library of step 5 (`move-transfer.ts`) is written and tested, and the phases don't call it yet: they need `moveExport` and `moveImport` fields. Step 4, the attachment bytes, and the "Pair again" marks of step 9 aren't built. Since 2026-12-09 the desktop Switchboard carries the drives of step 3, not Connect: a Connect on the `remote` backend has no sync manager of its own. `tests/api/move-freeze.test.ts` runs the carrying against a cloud Switchboard in the same process. The cross-process move to a Postgres-backed cloud fails on a platform defect ([13](13-open-questions.md#platform-defects-found-on-630-dev17)), so 02-11 and 04-16 are tagged on the in-process and jsdom tests, and their cross-process half is an `it.fails`.

The same `SET_SWITCHBOARD` operation rotates a bot key that was lost or changed ([15](15-deployment-and-operations.md#bot-identity)).

## Hosts

Generated by `ph init` into `hosts/` and run with `ph run <host>`. The classic `ph connect` and `ph switchboard` commands don't read the host files and warn that they stop working in 6.4, so we don't use them; `ph vetra` runs `ph run vetra`. Host files are experimental: their shape can change between releases.

| Host | Use | Changes from the scaffold |
|---|---|---|
| `connect` | Our Connect build | `runner.routes` points at `ui/routes/`, which holds our `_app.tsx` shell, our pages and the overrides of `_app/index`, `_app/d/$driveSlug` and `_app/settings` that redirect Connect's own pages into ours ([12 §6](12-design-system.md#6-route-map)). The shell imports only from `@powerhousedao/connect/layout`, which is what keeps the generic plugin's UI out; leaving the `generic` plugin out of the host drops its drive chrome and lets core modals take our `modalFrame`. The host sets `runner.plugins: []`: a host with no `runner.plugins` key serves Connect's default composition, generic plugin included. The theme is `ui/style.css`, beside the routes folder ([12 §2.1](12-design-system.md#21-files)). `hosts/connect/routes/` stays empty, because `ph build` offers every non-override file in it to other Connects with no opt-out. Branding `appName: "issueyard"`, icon, favicon, PWA manifest. Renown sign-in config. Reactor backend: `worker` on the web; the `desktop` host's Connect is a `remote` client of its own Switchboard (see [Read path](#read-path)). |
| `switchboard` | Hosted Switchboard: an account's home or a team's owner (M8) | Keep the `attachments` plugin, listed after our `attachment-guard` plugin (`hosts/switchboard/plugins/attachment-guard.js`), which caps upload bodies and serves downloads under [14 §8](14-security.md#8-input-handling), and add `privacy`, our `reactor-writes` plugin (`hosts/switchboard/plugins/reactor-writes.js`), which refuses the reactor subgraph's write mutations to callers outside `ADMINS` ([14 §3](14-security.md#3-settings-per-shape)), our `origin-check` plugin, which applies the Origin check of [14 §2](14-security.md#origin), and our `agent-revocation` plugin, which refuses a revoked agent key's bearer token ([10](10-agent-api.md#expiry-and-revocation)); the desktop, `dev` and `vetra` hosts inherit the list. Drop `mcp` (the stock reactor-mcp signs writes as the Switchboard) and `workflows` (unused). Workspace drives are `powerhouse/reactor-drive` (Q29). Settings per shape in [14 §3](14-security.md#3-settings-per-shape) and [15](15-deployment-and-operations.md#configuration). A hosted Switchboard runs with a dedicated address: the operator signs in once with `ph login` on a workstation and the container starts from the stored keypair and credential ([15](15-deployment-and-operations.md#bot-identity)); the bot is recognized by its app key, never by that address ([identity spec](04-identity-and-access.md#who-did-what)). |
| `desktop` | Local install | Switchboard plus Connect. The Switchboard binds `127.0.0.1` (`config.switchboard.server.host`; the default binds every interface), owns a solo user's workspaces and replicates the account's other workspaces ([Deployment shapes](#deployment-shapes)). It runs the final enforcement flags and the [14 §3](14-security.md#3-settings-per-shape) settings from M0. This is the default way to run Issueyard. |
| `dev` | Debugging | The scaffold's `cli` host, renamed in M0: a compound of `dev-switchboard` (the `switchboard` host bound to `127.0.0.1`) and `dev-connect`, a remote client of it with `routes: false`, the `generic` plugin and the `$map` over the Switchboard's drives. Developers use it to inspect drives, documents and operation history. |

`ph init` also scaffolds `vetra` (Vetra Studio with a local Switchboard) and `assistant`. They stay for development and are not part of the product.

### Scaffold edits (M0 checklist)

The scaffold as `ph init` wrote it differs from the table above. M0 makes these edits, and `ph host check` passes after them:

1. `hosts/switchboard/host.js`: remove the `mcp` and `workflows` plugins, add `privacy`, `reactor-writes` and `origin-check`, keep `attachments` and put `attachment-guard` before it. Keep one declared drive and rename it from `powerhouse` to `system`: declared drives replace the default drive Switchboard creates when nothing is declared, so removing every declared drive brings that default drive back. The `system` drive holds no documents. The desktop's Connect member keeps the scaffold's `$map` over the Switchboard's drives, so it attaches `system` at start; our shell never lists it. Issueyard creates its own drives at runtime, and Connect attaches those itself (Q29).
2. `hosts/desktop/host.js`, `hosts/vetra/host.js` and `hosts/cli/host.js`: each Connect member still adds `@powerhousedao/connect/plugins/workflows` with an `$output` entry that reads the Workflows drive from the Switchboard. Remove the plugin entry and its `$output` config in all three, together with the Switchboard's `workflows` plugin, or the hosts fail to resolve the output. `hosts/cli/host.js` and `hosts/assistant/host.js` also read `["drives", "powerhouse", "url"]`; change `powerhouse` to `system` in both.
3. `hosts/desktop/host.js`: remove `packages: { dynamic: true }` from the Switchboard member's backend and `cspRegistrySync: true` from `config`. The desktop loads no package at runtime ([14 §3](14-security.md#3-settings-per-shape)).
4. `hosts/desktop/host.js`: set `config.switchboard.server.host` to `127.0.0.1` and pin the Switchboard port with `runner.port` and `strictPort`; on one machine the port changes only through the command that starts the stack, `ph run desktop --switchboard-port <port>`, because a plugin can't move it ([15](15-deployment-and-operations.md#the-pinned-port), Q33). Without a pin, a busy default port moves the Switchboard to the next free port, which breaks the MCP URL an agent was paired with ([10](10-agent-api.md#pairing)).
5. `hosts/vetra/host.js`: the Switchboard member inherits the `switchboard` host's plugin list, so it adds `mcp` back explicitly. `reactor-mcp` keeps working while developing; Q20 checks that it still does with the enforcement flags on.
6. `powerhouse.config.json`: remove `packageRegistryUrl` and set `connect.packages.externalEnabled` to `false`. A missing `packageRegistryUrl` falls back to the public registry, so the criterion is that the Switchboard serves no `/graphql/packages` and loads nothing at runtime, not that the key is absent. The four `connect.reactor.featureFlags` are all `false` in the scaffold; set them per [14 §3](14-security.md#3-settings-per-shape). Set `connect.branding.appName`. The Sentry and OpenPanel plugins are not in the scaffold's `hosts/connect/host.js`; they stay unlisted ([17](17-engineering-conventions.md#telemetry)).
7. Remove the stock `Dockerfile` and the `docker/` folder. The hosted image is built from this repository in M8 ([15](15-deployment-and-operations.md)).
8. Rename `hosts/cli/` to `hosts/dev/` and edit it as the Hosts table says.
9. `hosts/connect/host.js`: set `runner.routes` to `ui/routes` and `runner.plugins: []`. Move the scaffold's `hosts/connect/style.css` to `ui/style.css`.
10. Type-check and lint `ui/routes/` on its own, as the docs require for a routes folder other than `hosts/connect/routes/`: exclude `ui/routes` from the root `tsconfig.json`; add `ui/routes/tsconfig.json`, which maps `@powerhousedao/connect/route-tree` and `@powerhousedao/connect-core/route-tree` to the tree that `ph run connect build` writes for the host (`.ph/ui/routes.gen.ts`: the build names the tree after the folder that holds the routes folder, not after the host, so the docs' `.ph/hosts/<host>/routes.gen.ts` holds only for routes under `hosts/<host>/`) and repeats the root's `paths` that `ui/` imports; add `ui/routes` to `ignorePatterns` in `.oxlintrc.json`; and add `tsc -p ui/routes/tsconfig.json` to the `tsc` script.
11. `ph generate desktop-shell` writes `hosts/desktop/app.json` and the shell's icon. Commit them with `updates` unset until M7. The app identifier it writes is fixed before M7 ([13](13-open-questions.md#prerequisites)), because the installed app's data folder is named after it.
12. `hosts/desktop/host.js`: set the Switchboard member's `config.switchboard` constants by their host-file keys ([15](15-deployment-and-operations.md#desktop-bootstrap) lists them), including `features.documentModelSubgraphs: false`. An installed app has no environment, so a setting that exists only as an environment variable in [14 §3](14-security.md#3-settings-per-shape) is set here.

How the desktop gets its per-install secrets, its `ADMINS` value and its first sign-in is in [15](15-deployment-and-operations.md#desktop-bootstrap).

## Drives

| Drive | Type | Holds |
|---|---|---|
| Workspace drive | `powerhouse/reactor-drive` | One `workspace` document, all non-restricted `project` documents and their issues and plans, `initiative`, `view`, `dashboard` documents, and the role rosters. |
| Restricted project drive (M8) | `powerhouse/reactor-drive` | One restricted `project` document with its issues, plans, and project-scoped views and dashboards. |
| Home drive | `powerhouse/reactor-drive` | One `account` document per account, on the account's home Switchboard; readable and writable by that address only. |

Workspace drives are created at runtime by `createWorkspace`. `write.drives.create` always creates a `powerhouse/document-drive` and ignores `slug`, so the mutation builds the drive with `read.newDocument("powerhouse/reactor-drive")`, sets its name, slug and `preferredEditor`, and stores it with `write.create`. Connect attaches a drive created this way at runtime without a restart, but can't list its nodes with `read.drives.listNodes` ([Q29](../spikes/q29/README.md)); Issueyard reads lists from the index, not from drive nodes.

Whether a project is restricted is chosen when it is created and can't change in v1, because changing it would mean copying every document to another drive with new ids and losing their operation history.

A workspace drive is a hot document. Q24 measured both drive types on 6.3.0-dev.17 ([`docs/spikes/q24/`](../spikes/q24/README.md)). A `powerhouse/reactor-drive` keeps no node list in its state, but each `addFile` adds about two operations to the drive document's own history, which a new device replays. A `powerhouse/document-drive` keeps every node in its state. Creating an issue and numbering it stays well inside a second at every size measured (under 200 ms up to 3,000 documents). A cold sync of the drive into a new device misses the 60-second budget of P19 ([06](06-views-and-navigation.md#performance-budgets)) from 500 documents on (42 to 123 s), and takes 2 to 4 minutes at 1,000. On the laptop Q24 ran on, the cold sync stays inside the budget only under 500 documents per workspace drive, counting issues, plans and every other document. **It is a measured platform limit.** On 2026-12-02 the product owner accepted the risk: one document per issue and one drive per workspace stay, the product sets no ceiling on documents per workspace, and the limit is raised with Powerhouse instead of designed around (P19). The budgets of [06](06-views-and-navigation.md#performance-budgets) stay, and 06 says which ones the platform misses today. The reference runner of [16](16-testing-and-verification.md#reference-machine) measures the cold sync again at 200, 500 and 1,000 documents. v1 doesn't shard issues across drives.

The workspace drive is the unit of sharing and sync. A restricted project needs its own drive because anyone who can read a protected drive receives every document in it during sync ([identity spec](04-identity-and-access.md#project-restriction)).

Inside a drive, every document sits at the root, with no folder per project, because Connect can't list a reactor-drive's folders on 6.3.0-dev.17 (`createProject` step 5). The app never depends on folder layout; it uses the `projectId` and `issueId` fields.

## Document models

All models are written code-first with `defineDocumentModel`. Type ids use the `issueyard/` prefix. Fields and operations are in [03-domain-model.md](03-domain-model.md).

| Model | One per | Edited by |
|---|---|---|
| `issueyard/workspace` | Workspace | Owners and admins; the bot (project registry, member profiles, agents, connections) |
| `issueyard/project` | Project | Admins; allocator (`numberFloor`); github-sync (repository error status) |
| `issueyard/issue` | Issue | Members, agents, github-sync, allocator, automation |
| `issueyard/plan` | Plan | Members and agents |
| `issueyard/initiative` | Initiative | Members |
| `issueyard/view` | Saved view | Owner of a private view; members for shared views |
| `issueyard/dashboard` | Dashboard | Members |
| `issueyard/account` | Account | The home's bot, through the account mutations; the account itself for preferences |
| `powerhouse/reactor-group` | Role or project roster | The bot, through `setRole` and the invitation mutations ([04](04-identity-and-access.md#roles-as-rosters)) |

## Write path

1. The UI dispatches operations to an issue document through Connect's reactor client, which signs them with the user's Renown identity (user address plus the Connect app key).
2. On the web the client is a browser reactor (`worker`): the operation is stored locally, shown at once, and synced to the owning Switchboard when online. On the desktop the client is `remote`: the operation goes straight to the local Switchboard, which stores it and syncs it on as it does an agent's. A document Connect creates is the exception: the Switchboard signs its creation with its own key for the caller's address, and every later operation is the user's.
3. Processors on the Switchboard react to the stored operation.

Agents write through the MCP server in two steps: the route prepares the operations, the agent's own client signs them with the agent's delegated key, and the route submits them pre-signed. The Switchboard never holds agent keys ([agent spec](10-agent-api.md)). A route can submit actions signed by another key through `module.dispatch`, which keeps their signatures ([Q7](../spikes/q07/README.md)).

### Rules every reducer follows

- Reducers are pure and synchronous. Ids, timestamps and random values come from the action input, never from `Date.now()` or `generateId()` inside the reducer. Reducers re-run when concurrent operations merge.
- Validate before mutating. A thrown error doesn't roll back draft changes.
- Errors are named per operation, so the UI can explain a failed or reverted change.
- Author fields (`createdBy`, comment `author`, view `ownerAddress`) are copied from the signer inside the reducer, and author-only rules compare the signer with state. The docs document the reducer context as `{ errors }` only, but Q18 showed that a reducer reads the verified signer from `action.context.signer` ([docs/spikes/q18](../spikes/q18/README.md)).

Q17 and Q18 decide the shape of every reducer and of the error handling around it. Both run first, on a throwaway model, before any Issueyard model is written ([16](16-testing-and-verification.md#spikes)).

### Concurrency

Q17 ran two peers' offline edits of one document against a Switchboard on 6.3.0-dev.17 ([13](13-open-questions.md#already-checked-on-630-dev17), [`docs/spikes/q17/`](../spikes/q17/README.md)). Sync uses both mechanisms that were open:

- **Conflicts reorder and re-run.** When a peer sends operations older than ones the receiver already holds, the receiver puts them in timestamp order and applies the later operations again. Each re-applied operation is stored again, with `skip` counting the operations it replaces. Reducers re-run, so an operation that applied on its author's device can fail after the merge; it is stored with its error, every peer ends in the same state, and nothing is dead-lettered. A merge that re-applied 1,000 operations succeeded (`MAX_SKIP_THRESHOLD` is 1,000).
- **What a peer can't apply goes to a dead letter.** When a received page's load job fails, the operations go to the channel's dead letter, the document's status becomes `ERROR` and stays there, and later operations for it are held back. The first sync of a 10,000-operation document into a new peer failed this way: its load job passed the reactor's 30-second job timeout, on both peers and on a second run. The owner kept the operations it couldn't deliver (`OUTGOING`), and the offline edits never merged.
- An operation whose signer the receiver refuses (no credential binds its key to the address it claims) is dropped on load with no dead letter and no error, and both sides report `SYNCED` while their copies differ ([Q18](../spikes/q18/README.md)).

| Consequence | Handling |
|---|---|
| Two people set the same field: the later timestamp wins. | Accepted for issue fields. The activity timeline shows both changes. |
| A value derived in a reducer can change after sync. | Nothing user-visible is derived in reducers. Numbers come from the allocator. |
| An operation accepted offline can fail after the merge. | The UI lists "changes that didn't apply" for a document after sync, with the error. |
| A merge stores every re-applied operation again, so history grows by the operations a merge re-applies: one older offline edit met 1,000 imported comments and the owner held 2,002 operations for 1,001 changes. Past 1,000 re-applied operations is untested. | One document per issue keeps this rare. The growth budget in [03](03-domain-model.md#schema-evolution-and-document-growth) counts stored operations. |
| A document whose state grows with every operation stops syncing into a new peer at a few thousand operations. Under a 30-second job timeout (a Switchboard, the harness peer) a 5,000-entry document went to the dead letter with the document in `ERROR`; under Connect's 270 s a new device took about 6 minutes for it, and a 10,000-entry one hadn't arrived after 30 minutes. | No document of the design grows with the number of issues. The project document holds no entry per issue ([Identifiers and the allocator](#identifiers-and-the-allocator), D9), and every model has a growth budget ([03](03-domain-model.md#schema-evolution-and-document-growth)). The workspace drive document's history does grow with its files; that is the limit Q24 measured ([Drives](#drives)). |
| Description edits need conflict detection. | Text-heavy operations (`SET_DESCRIPTION`, plan `UPDATE_PLAN`, initiative descriptions) carry the revision id they were based on; the reducer throws `StaleRevision` on mismatch. Ids, not counters, because two offline edits can both produce "revision 6" ([03](03-domain-model.md#plan-issueyardplan)). The editor shows the Reload / Keep mine banner ([05](05-issues.md#autosave-and-conflicts)). |
| Powerhouse's undo is id-targeted for new documents (`undoV3`, on by default): `write.undo` retracts the scope's last applied operation, whoever made it. | The UI doesn't call it. Undo dispatches inverse operations for the user's own last gesture, while those operations are still the newest on the document ([05](05-issues.md#undo)). |

### Identifiers and the allocator

New Powerhouse documents get hash-derived ids, and slugs are last-writer-wins, so neither can carry a unique `IY-42`. The **allocator** processor on the owning Switchboard assigns numbers. Numbers are per project, start at 1 and only grow. No number is given to two issues of one project, and none is given again after its issue moved or was deleted. A project has no limit on its number of issues.

1. A new issue is created with `number: null`. The UI shows a provisional key (`IY-·k3f9`, from the document id) until a number arrives ([05](05-issues.md#provisional-key)).
2. The allocator sees the issue's creation, takes the next number for its project from its own table in one SQL transaction, and dispatches `ASSIGN_NUMBER` to the issue.
3. The issue carries its number, and every number it had before a move, in `formerNumbers`. The index builds its `issue_keys` table from them, and `resolveRef` turns a key into an issue from that table ([18](18-index-api.md#schema)).

The number registry is the allocator's table on the owner plus the numbers the issues carry. The project document holds no entry per issue (D9), so neither its state nor its history grows with the issues, and the size at which Q17 saw a document stop syncing doesn't apply to it. It holds one number of its own, `numberFloor`: no number at or below it is given again. The allocator raises it when a number stops being carried by any issue document, so that the table can be rebuilt from documents without reusing a number ([Recovery](#recovery)).

Two allocations never return the same number:

- **One allocator per workspace.** Only the owner's allocator dispatches, after checking that its app key is the workspace's bot key ([Q27](../spikes/q27/README.md) measured 0 dispatches on a replica). A replica, a browser and a device offline from the owner never assign a number; they show the provisional key.
- **One transaction per number.** The counter increment and the row insert commit together, under a unique constraint on (project, number). A second processor instance, a redelivery and a replay find the row and reuse its number.
- **A restart.** A stop between the commit and the dispatch leaves a row without `dispatched_at`, and the sweep dispatches it after the restart ([Re-dispatch](#re-dispatch)).
- **A workspace move.** The desktop's allocator stops at the freeze, before the cloud rebuilds its tables, and the cloud's starts only after `SET_SWITCHBOARD` ([Moving a workspace to a cloud home](#moving-a-workspace-to-a-cloud-home)).
- **Every stored number raises the counter.** The allocator reads every `ASSIGN_NUMBER` and `RENUMBER` the owner stores, from any dispatch, and keeps the counter above it. A table restored from an older backup catches up as devices sync newer numbers back.

No reducer can refuse a duplicate across issues, because no document sees every number of a project. The guards are the unique constraint on the owner, the issue reducer's refusal of a second `ASSIGN_NUMBER`, and the repair in [Duplicate numbers](#duplicate-numbers) for the case where two Switchboards both acted as owner.

Plan numbers (`P1`, `P2`), project keys and workspace slugs use the same allocator. On the owner an issue shows its real number almost at once. An issue created on a device offline from the owner keeps the provisional key until its `INIT_ISSUE` reaches the owner and the `ASSIGN_NUMBER` comes back, so numbers follow the order in which creations reach the owner, not the order of creation. Tables, triggers, the re-dispatch rule and recovery are in [Allocator protocol](#allocator-protocol).

## Read path

The reactor can only find documents by type, parent, id or slug. It can't filter, sort or search by field. So list views read from an index:

- **`issue-index` processor** (relational, on the Switchboard). For each issue, plan, project, initiative and cycle operation it upserts rows from the resulting state: issues, assignees, labels, relations, links, status history, comment counts, a full-text `tsvector`. Tables are listed in [03-domain-model.md](03-domain-model.md#index-tables). Its filter selects document types (`ProcessorFilter` has no action-type field; it branches on `action.type` in code), it registers with `replayState: "exact"` so a replay carries each operation's own state, and it keeps one namespace for the whole Switchboard (`getNamespace` override) with a `drive_id` column on every table ([Processor instances](#processor-instances)).
- **Index subgraph**, a `Subgraph` class (`ph generate subgraph`) that queries the processor tables through `subgraph.relationalDb` and limits every result with `subgraph.indexAccess(request, driveId)` and `applyReadableFilter`. It serves the list, board, count, search, dashboard and inbox queries, the `indexChanges` subscription, and the administrative mutations that need the write client (`request.clients.write`). The complete schema, the list of administrative mutations with their roles and errors, the error convention and the endpoint routing are in [18](18-index-api.md#schema). `defineIndexSubgraph` is legacy in the installed docs and is not used. On 6.3.0-dev.17 the readable-documents read model behind `indexAccess` doesn't start ("No search criteria provided"), so `indexAccess` answers `none` to everyone outside `ADMINS`. Until it does, the subgraph reads a drive whose `indexAccess` is `none` in full when the caller holds a row for that drive in the permission tables, which is the row roster sync writes ([04](04-identity-and-access.md#roles-as-rosters)); every document of a workspace drive grants read to every roster, so the two answers match.
- **The subgraph reads; processors write.** `subgraph.relationalDb` "has no write methods. Only the processor writes its tables" (docs, Serve processor data from a subgraph). A mutation or a factory route that must write a private table (a key or slug reservation, an invite, a device, a notification's read state) calls a function exported by the module of the processor factory that owns the table. That module holds the write handle in the same process. Whether such a function can write when it is called from outside `onOperations` is Q30. Key and slug uniqueness also stand on the documents (`REGISTER_PROJECT` throws `DuplicateKey`), so a reservation that can't be written loses the early refusal and not the rule.
- **Connect** calls the index subgraph over GraphQL and refreshes when the documents it shows change (reactor subscription) or when the subgraph's `indexChanges` subscription pushes a change (polling is the fallback, [06](06-views-and-navigation.md#live-refresh)). Which calls go to the local Switchboard, which go to the owner, and what each does offline is one table in [18](18-index-api.md#endpoint-routing).
- **A single issue or plan** opens with `useDocumentById`. On the web it reads the browser reactor's local copy, so the detail panel works offline; on the desktop it reads the local Switchboard, which holds the same copy. Both update live: the web through the reactor's own events, the desktop through the Switchboard's realtime channel.

The subgraph and the index grow by milestone:

| Milestone | `issue-index` tables | Subgraph |
|---|---|---|
| M1 | `projects`, `statuses`, `labels`, `members`, `issues`, `issue_keys`, `issue_assignees`, `issue_labels`, `issue_relations` | The administrative mutations `createAccount`, `createWorkspace`, `createProject`, `setProjectKey`, `deleteWorkspaceDocument` and `setHandle`; the `resolveRef` query; one plain project issue list (`listIssues` for one project, with no filters, search or grouping); the small reads the issue screens need, which 18 tags M1 (`firstSortKey`, `issueChildren`, `issueRelations`, `issueCounts`, `indexStatus`, `account`, `serverInfo`) |
| M2 | Every other table of [03](03-domain-model.md#index-tables) that needs no later model: search text, links, status history, activity, `index_changes` | The list, board, count and search queries of 18 and the `indexChanges` subscription |
| M3 to M8 | `plans`, `plan_attachments`, `plan_revisions` and `agents` in M4; `cycles`, `issue_cycles`, `initiatives`, `initiative_projects` in M5; `notifications` in M6 | The fields and mutations each milestone's spec names; 18 tags each one |

The scaffold's Connect uses the `worker` reactor backend. The research read browser processors as unavailable with `worker`; the docs only say processors run in Connect with `--apps connect` (Q16). Connect reads lists from a Switchboard: on every device with a Switchboard (owner or replica) the local `issue-index` serves lists offline. The backend depends on the host:

- **Web (`connect` host)** uses a persistent worker. The owner runs the index and integrations. After a first sync, the browser can reopen the shell, browse its local copy and queue signed edits across restarts. A complete local index processor remains a separate enhancement.
- **Desktop (`desktop` host): `remote`.** The `desktop-connect` reactor declares one `remote` backend pointed at the local Switchboard's system drive, so Connect keeps no copy of its own and attaches no sync remotes. The Switchboard on the same machine already holds every document the window shows and works offline, so a second copy in the webview bought nothing. It cost memory: PGlite's WebAssembly memory (PGlite 0.3.15 fixes `shared_buffers` at 128 MB), the Postgres files `idb://` keeps in JS memory, and the worker's heap, about 200 to 250 MB of the installed app's webview by analysis. On the desktop e2e stack with a seeded workspace open, the browser's processes took 736 to 759 MiB with it and 336 to 355 MiB without (`footprint`, three runs each, Chromium), and the Switchboard's process showed no change beyond its run-to-run spread. Joining a workspace attaches it on the Switchboard (`attachReplica` when another Switchboard owns it), and moving a workspace carries it on the Switchboard ([15](15-deployment-and-operations.md#move-a-workspace-to-a-cloud-home)). The desktop Switchboard refuses a caller without a token ([14 §3](14-security.md#3-settings-per-shape)), so before anyone signs in Connect lists no drives and drops that refusal rather than showing core's sign-in gate over first run (`ui/lib/sign-in-refusal.ts`). With no copy of its own, the window shows nothing while the Switchboard doesn't answer: the desktop host starts the Switchboard first and serves Connect once it reports its drives (`config.startOrder` and the `$output` tokens of `hosts/desktop/host.js`), and a Switchboard that stops mid-session takes the window's reads and writes with it until it is back.

## Side effects

Anything that needs an HTTP server, a timer or a secret runs on the Switchboard. Connect has none of these. Where a job lives matters: a route or subscription on a subgraph has no write client, so routes that write and anything on a timer are mounted from a processor factory (`module.http`, `module.dispatch`); Connect-initiated administrative writes are mutations on the index subgraph (`request.clients.write`). Authoritative jobs do their work only for the workspaces their Switchboard owns. Every instance receives every drive's operations, so the check is per document, not per drive ([Processor instances](#processor-instances)); on a replica only `issue-index` has work to do.

| Job | Mechanism | Trigger | Signer |
|---|---|---|---|
| Allocator | Processor, plus a 60-second sweep ([Allocator protocol](#allocator-protocol)) | Issue and plan creation, moves and deletions; key and slug reservations from mutations | The bot: the Switchboard's own key (`module.host.key`) |
| Adoption (M1) | The automation processor, on the owner only | A document in a workspace drive whose `auth` scope has no operation yet: the bot re-sends its roster grants, or leaves it unadopted when its policy is off-template. `issue-index` runs the same check on its own and keeps an off-template document out of every list ([04](04-identity-and-access.md#building-and-adopting-a-policy)) | Bot |
| GitHub outbound | Processor on issue operations, plus a push queue | Operations not signed by the bot; bot jobs that change synced fields (PR automation, sub-issue rules) add to the push queue directly | Bot, or the author's GitHub token for comments |
| GitHub inbound | Interval started once per process by the github-sync processor factory (processors have no timer API; a factory is plain code with `module.dispatch`), guarded by a lock row so a second factory call or process is harmless ([Q19](../spikes/q19/README.md)) | Per bound repository: every 60 s while the workspace is in use, 5 min when idle, 10 min with healthy webhooks | Bot |
| GitHub webhooks | `module.http.webhooks.register` from the github-sync factory: `verify: { scheme: "hmac-prefixed" }` (`x-hub-signature-256`), `dedupe: { field: { header: "x-github-delivery" } }`. A team's GitHub App has one endpoint per Switchboard, routed by `installation.id` and `repository.id`; per-repository endpoints remain only for hand-made repository webhooks ([08](08-github-sync.md)). Webhook endpoints are public routes, which `REQUIRE_AUTHENTICATED_CALLER` doesn't cover ([Q34](../spikes/q34/README.md)). | GitHub delivery, hosted only (M8); triggers an immediate poll | Bot |
| GitHub routes | `module.http` routes from the github-sync factory at `/api/issueyard/github/*` | Device flow, live sync status | Bot (connection records) |
| Notifier | Processor | Assignment, mention, comment, status change, reaction, plan review, agent started, GitHub conflict, sync error, an edit that didn't apply (Q6), a forged operation, a stuck sync | Writes index rows, not documents |
| Sync watch | An hourly interval in the notifier factory | Finds documents in sync `ERROR` for over an hour and writes a `sync_stuck` notification ([11](11-notifications-and-dashboards.md)) | Writes index rows, not documents |
| Automation | Processor plus a daily timer | Cleanup after status, label, cycle, initiative, issue and plan deletion; PR-driven status moves when a `PULL_REQUEST` link's snapshot changes, whoever updated it ([08](08-github-sync.md)); agent-started moves, when `SET_AGENT` fills an empty agent field (forward only, once per agent start, P20); sub-issue rules; auto-archive; notification purge | Bot |
| MCP server | `module.http.nodeRoute` from the agent-gateway processor factory at `/api/issueyard/mcp` | Agent requests | Pre-signed by the agent's key ([Q7](../spikes/q07/README.md)) |
| Agent pairing | `module.http` routes from the agent-gateway factory at `/api/issueyard/agents/*`: the ones the bridge calls (`auth: "public"`, [Q34](../spikes/q34/README.md)) and the ones Connect calls to list the member's agents and start, watch and reject a pairing ([10](10-agent-api.md#pairing)); plus the `approveAgent` and `grantAgent` mutations (called by Connect) | "Pair agent" flow | Bot (`REGISTER_AGENT`) |
| Invitations (M8) | Mutations on the index subgraph (`createInvite`, `revokeInvite`, `acceptInvite`); the link opens a Connect route | Admin creates or invitee accepts an invite | Bot (roster changes) |
| Deletes | `deleteWorkspaceDocument` mutation on the index subgraph: checks the role rule for the kind (creator or admin for issues, members for plans, initiatives, dashboards and shared views, the owner for private views), then deletes the document (P18) | A person deletes an issue, plan, initiative, dashboard or view | Bot |
| Sync admin | `clearDeadLetter` mutation on the index subgraph, for callers in `ADMINS` only: the local user on a desktop, the operators on a hosted Switchboard ([14 §10](14-security.md#10-sync-safety)). The docs offer no GraphQL mutation for dead letters; this one calls the subgraph's `this.syncManager`. | A document stuck in sync `ERROR` | None |
| Workspace move (M8) | `moveWorkspace` mutation on the cloud home plus a move job on both sides ([Moving a workspace to a cloud home](#moving-a-workspace-to-a-cloud-home)) | An owner moves a workspace | The owner signs `SET_SWITCHBOARD`; the bots sign the rest |

Processors are at-least-once, and nothing stops a processor from receiving its own writes, so every outbound job checks the operation's signer and skips the bot's own operations. A processor that lets an error escape `onOperations` is marked errored, stays errored across restarts, and is retried only through the `inspection-admin` subgraph (`INSPECTION_ADMIN_ENABLED=true`, callers in `ADMINS`), which no `ph` command runs. So no Issueyard processor throws: each job catches, records the error (on the project's sync status, or in its own table) and moves on, and the UI shows the error with Retry. Every processor also treats a bot-only operation as forged when its signer's app key is not the workspace's bot key ([03](03-domain-model.md#shared-types)): the operation is ignored, the document is marked, and admins are notified ([14 §4](14-security.md#4-authorization-invariants)).

Every route and every mutation that writes checks the caller's role before it writes. The routes that write are listed in [08](08-github-sync.md) and [10](10-agent-api.md); the mutations are in [18](18-index-api.md#administrative-mutations).

| Processor | `startFrom` | `replayState` | On replay |
|---|---|---|---|
| issue-index | beginning | `exact` | Upserts every row; drops every row of a document on `DELETE_DOCUMENT` and on `PURGE_DOCUMENT` ([03](03-domain-model.md#index-tables)) |
| allocator | beginning | `latest` | Each trigger finds its row. It dispatches again only for an issue or plan whose state still has no number ([Allocator protocol](#allocator-protocol)) |
| github-sync | current | `latest` | Watermarks and the push queue live in its own tables, so a replay enqueues nothing |
| notifier | current | `exact` | Namespace `Notifier`. It acts only for workspaces whose bot key is this Switchboard's, so it runs on the workspace's owner only. Each snapshot row keeps the `head_index` of the last operation applied, so an older redelivery is a no-op, and its rows are keyed by operation id; operations older than 7 days don't notify ([11](11-notifications-and-dashboards.md#how-the-notifier-works)) |
| automation | current | `latest` | Fired-event tables make redelivery a no-op |
| agent-gateway | current | `latest` | Mounts the MCP server and the pairing routes; records `agent_calls` |

A code change while Vetra runs drops every cursor and replays from the beginning, which the table above tolerates. Rebuilding the index on purpose is the same replay, started from the `inspection-admin` subgraph; Connect shows "Indexing N of M" meanwhile ([06](06-views-and-navigation.md#empty-and-loading-states)).

## Processor instances

The host calls each processor factory once per drive, and no filter field names a drive: "Every drive's processor receives the matching operations of documents in every drive, whatever its type" (docs, How processors work). A Switchboard with N drives runs N instances of every processor, and each instance sees every operation. Issueyard needs each piece of work done once per Switchboard. Three rules give one logical instance ([Q31](../spikes/q31/README.md) checked the first two):

- **One namespace.** Every relational processor overrides `getNamespace` to return one name for all drives, so its tables exist once.
- **Work keyed by operation id and index.** Each job records the operations it has handled in its own table, keyed by operation id and index under a unique constraint, in the transaction that does the work. Every instance tries every operation; the instance whose insert succeeds does the work, and an instance that finds the key present skips the operation. The index is part of the key because a merge delivers an operation again with the same id at a new index and with a new resulting state, and a claim by id alone skipped it and left the row on a state the document no longer had ([Q27](../spikes/q27/README.md)). Work that must happen once per operation whatever its position, such as answering a trigger, may claim by id alone: doing it twice is the failure there. `issue-index` keeps `head_operation_index` on each document's main row (`issues`, `plans`, `projects`, `initiatives`) for the same purpose, and skips an operation at or below it; that value is per Switchboard and is never compared across Switchboards.
- **Routes and timers once per process.** Every instance shares the package's HTTP scope, and a second registration of the same method and path throws (docs, Add HTTP routes and webhooks). So a route with a fixed path (`/api/issueyard/github/*`, `/mcp`, `/agents/*`) and a timer are registered by the factory's outer function, which the host calls once with its module, and never by the per-drive function it returns. The handles live in module scope and are disposed when the process stops, not in one instance's `onDisconnect`: a drive that goes away must not take the shared route with it. A timer that could also start in a second process takes a lock row (`processor_locks`: processor name, holder, heartbeat) before each run; a tick lost while a lock expires is caught up by the next one. The holder names the timer, not only the process, so a second factory call in one process, as a code reload may make, can't pass the lock alongside the first. [Q19](../spikes/q19/README.md) checked this shape with one route, one timer and two drives, one of them deleted.

The claim alone makes the work happen once and never be missed. Every instance receives every operation, so when a drive goes away and its instance with it, the other instances still try the same operations. No instance returns early from `onOperations` because another one holds a lock: on 6.3.0-dev.17 a lock lost every operation that arrived between its holder's drive being deleted and the lock expiring, because the other instances skipped them and their cursors moved on (Q31). The cost is one claim attempt per instance for each operation.

**From a document to its workspace.** Every authoritative processor needs the workspace of the document an operation belongs to: to compare app keys, to find the project, and to fill `drive_id`. It resolves the workspace in this order and caches the answer per document id:

1. From state. An issue's `projectId` gives the project, and `project.workspaceId` gives the workspace. A plan resolves through its `issueId`. A project carries `workspaceId`. A `workspace` document is its own answer.
2. From the drive. Initiatives, views, dashboards and rosters carry no workspace id, so the processor takes the drive that holds the document's node. A workspace drive holds exactly one `workspace` document. A restricted project's drive resolves through the `ProjectEntry` whose `driveId` names it.

`drive_id` on an index row is the drive that holds the document's node, never the drive of the instance that wrote the row. Whether an instance can read a document's drive is part of Q31. If it can't, step 1 is the only path, and the documents that carry neither id get a `workspaceId` field set at creation ([03](03-domain-model.md#schema-evolution-and-document-growth)).

## Allocator protocol

The allocator assigns issue numbers and plan numbers and holds the reservations for project keys and workspace slugs. It runs on the owner only. Everything below is idempotent: a redelivery, a replay, a second instance and a crash between two steps all end in the same state.

### Tables

All in the allocator's namespace, private to the owner ([03](03-domain-model.md#switchboard-private-tables)).

| Table | Columns | Constraints |
|---|---|---|
| `project_counters` | `project_id`, `next_number`, `floor` (the highest `numberFloor` the allocator has asked the project document for), `shown_floor` (the project document's `numberFloor` as the allocator last saw it; the sweep repeats `RAISE_NUMBER_FLOOR` while it is below `floor`) | Primary key `project_id` |
| `issue_numbers` | `project_id`, `number`, `issue_id`, `state` (`ACTIVE`, `MOVED_OUT`, `DELETED`), `assigned_at` (the timestamp of the operation that gave the issue the number; the time the number was taken until that operation is stored), `dispatched_at`, `replaces` (set on a number taken to repair a duplicate: the number its `RENUMBER` replaces) | Unique (`project_id`, `number`); at most one `ACTIVE` row per (`issue_id`, `project_id`) |
| `plan_numbers` | `issue_id`, `number`, `plan_id`, `dispatched_at` | Unique (`issue_id`, `number`); unique `plan_id` |
| `plan_counters` | `issue_id`, `next_number` | Primary key `issue_id` |
| `key_reservations` | `workspace_id`, `key_ci` (the key in lowercase), `project_id`, `reserved_at` | Unique (`workspace_id`, `key_ci`) |
| `slug_reservations` | `slug`, `workspace_id`, `released_at` | Unique `slug`. A deleted workspace's row keeps the slug for 30 days after `released_at` |
| `allocator_errors` | `document_id`, `error`, `at` | None |
| `allocator_claims` | `operation_id`, `claimed_at` | Primary key `operation_id`. The claim of [Processor instances](#processor-instances): a trigger that takes a number or marks a deletion inserts it in the same transaction, so one instance answers each trigger once |

### Functions other code calls

The allocator module exports these functions. Mutations, `resolveRef` and github-sync's initial import call them in the same process (Q30):

- `reserveKey(workspaceId, key, projectId)` inserts a `key_reservations` row, or fails when another project holds the key. Changing a key reserves the new one and deletes the old row in one transaction, which also checks that the project's `next_number` is still 1. Taking a number locks the same `project_counters` row, so a key change and the first number never interleave.
- `reserveSlug(slug, workspaceId)` inserts a `slug_reservations` row, or fails when the slug is taken or still held.
- `reserveNumbers(projectId, issueIds[])` takes one number per issue id in one transaction and assigns them in the order given. github-sync's initial import passes its issues in GitHub issue order ([08](08-github-sync.md#initial-import)).
- `lookupNumber(projectId, number)` returns the `issue_numbers` row, for the keys the index can't resolve ([18](18-index-api.md#schema)).

### Triggers

| Operation the allocator sees | What it does |
|---|---|
| `INIT_ISSUE` | Reads `projectId` from the resulting state, not from the input, so a replay of an old creation uses the project the issue is in now. Takes a number for (issue, project) and dispatches `ASSIGN_NUMBER` to the issue. |
| `MOVE_TO_PROJECT` | Marks the issue's `ACTIVE` row in the old project `MOVED_OUT`. The issue reducer has already put the old number into `formerNumbers`, so nothing goes to the old project. Takes a number in the target project, as for `INIT_ISSUE`. An issue that moves from A to B and back to A gets a third number: its first number in A stays `MOVED_OUT` and keeps resolving to the issue, and no number is ever reused. |
| `ASSIGN_NUMBER`, `RENUMBER` stored with no error, from any dispatch | Raises `next_number` above the number when it is not already. Inserts the issue's row when it is missing. When the row for (project, number) names another issue, repairs the duplicate ([Duplicate numbers](#duplicate-numbers)). |
| `DELETE_DOCUMENT` or `PURGE_DOCUMENT` of an issue | Marks every row of the issue `DELETED`, in every project it was numbered in. For each such project whose `floor` is below the deleted number, dispatches `RAISE_NUMBER_FLOOR {next_number - 1}` to the project. The deleted document no longer carries the number, and the floor keeps a rebuild from giving it again. |
| `INIT_PLAN` | Takes the next plan number of the issue from `plan_counters` (an issue with no row starts at 1), increments it, and dispatches `ASSIGN_PLAN_NUMBER` to the plan and `REGISTER_PLAN` to the issue. |
| `DELETE_DOCUMENT` of a plan | Dispatches `UNREGISTER_PLAN` to the issue. The plan's number is not reused. |

An operation stored with an error triggers nothing: an `INIT_ISSUE` that failed gets no number. Whether a processor receives such operations at all is Q6; the allocator checks the operation's `error` either way. A bot-only operation whose signer isn't the bot triggers nothing either ([Side effects](#side-effects)).

### Taking a number

1. In one SQL transaction: look for an `ACTIVE` row for (issue id, project id). That pair is the idempotency key. If a row exists, keep its number. If none exists, read and increment `project_counters.next_number` and insert the row with `dispatched_at` null. When this is the project's first number, set `floor` to 1 in the same transaction.
2. After the commit, dispatch `ASSIGN_NUMBER {number, projectId}` to the issue, and with the project's first number `RAISE_NUMBER_FLOOR {1}` to the project, which fixes the project key. The issue reducer refuses a number for a project the issue is no longer in (`ProjectMismatch`): an issue created in A and moved to B before A's number arrived would otherwise show `B-<A's number>`, because `MOVE_TO_PROJECT` clears the number and the late `ASSIGN_NUMBER` would find it empty.
3. When the dispatch is stored, set `dispatched_at`. A `NumberAlreadyAssigned` answer for the same number counts as stored. A `ProjectMismatch` answer means the move superseded the number: the row is already `MOVED_OUT`, `dispatched_at` is set, and because no document carries that number the allocator raises the old project's floor as for a deletion.

Numbers can skip. A number taken and never shown is not given again: one superseded by a move, or one a second allocator took to repair a duplicate that the first had already repaired.

### Re-dispatch

- On a redelivery or a replay, the row exists. The allocator dispatches `ASSIGN_NUMBER` again only when the issue's state still has `number: null` and the issue is still in the row's project. Otherwise it does nothing. The reducer refuses a second `ASSIGN_NUMBER`, so a race between two dispatches leaves one number.
- A sweep runs every 60 seconds and repeats step 2 for every row whose `dispatched_at` is null and older than 60 seconds. The sweep closes the window in which the process stops between the SQL commit and the dispatch.
- `RAISE_NUMBER_FLOOR`, `RENUMBER`, `ASSIGN_PLAN_NUMBER`, `REGISTER_PLAN` and `UNREGISTER_PLAN` follow the same rule: the table row is the intent, and the sweep repeats the dispatch until the document shows it. For the floor, the intent is `project_counters.floor` and the document shows it when its `numberFloor` is at least that.

### Duplicate numbers

Two issues of one project carry the same number only when two Switchboards both assigned numbers as owner: for example a desktop restored from a backup taken before its workspace moved to a cloud home, or an owner restored from an older backup while devices still hold numbers it gave out after that backup. The allocator finds a duplicate when it stores an `ASSIGN_NUMBER` or `RENUMBER` for a (project, number) whose row names another issue, and when a rebuild finds two issues with one number.

1. The **keeper** is the issue whose operation giving it the number has the earlier timestamp; on equal timestamps, the smaller document id. Every Switchboard and the index apply the same rule, so they agree on the keeper without talking to each other.
2. The allocator takes the next number for the other issue and dispatches `RENUMBER {number, projectId, replaces}` to it. The issue reducer moves `replaces` into `formerNumbers` with reason `DUPLICATE` and sets the new number; it refuses the operation when the issue's number is no longer `replaces` (`NumberMismatch`), so a second allocator repairing the same duplicate changes nothing.
3. Until the `RENUMBER` arrives, both issues show the key, and `resolveRef` returns the keeper. Afterwards the old key also resolves to the keeper, because an `ACTIVE` number wins over a former one. The renumbered issue's activity says why ([05](05-issues.md#activity-timeline)).

### Errors

The allocator never throws out of `onOperations`. A failed dispatch or a broken invariant is written to `allocator_errors` with the document id. The project shows a banner, "Numbers aren't being assigned in this project", with **Retry**, which runs the sweep for the project now. An issue keeps its provisional key meanwhile.

### Recovery

The tables can be rebuilt from documents, after a restore or on the cloud side of a workspace move:

- `project_counters.next_number` is one above the largest of the project document's `numberFloor` and every number and former number that an issue in the workspace carries for the project. `floor` is `numberFloor`.
- `issue_numbers` gets an `ACTIVE` row for each issue's `number` and a `MOVED_OUT` row for each entry of its `formerNumbers` with reason `MOVED`. `assigned_at` is the timestamp of the operation that gave the number. Two issues with one number are repaired as in [Duplicate numbers](#duplicate-numbers).
- `DELETED` rows come back from this Switchboard's `issue_keys` index rows, when it has them. Without them a deleted issue's key resolves to `NOT_FOUND` instead of `DELETED`; its number is still never given again, because `numberFloor` covers it.
- Plan numbers come from `Issue.plans`, key reservations from `ProjectEntry.key` and `project.key`, slug reservations from `workspace.slug`.

A number that was taken in SQL and lost with the table before its dispatch may be given again. No issue ever carried it. The allocator runs this rebuild by itself at start, before it handles any operation, when `project_counters` is empty while a workspace it owns exists or a document shows a number was given. The index keeps its cursor in the reactor store, so its tables lost alone never replay: at start, when it holds no workspace row while the reactor holds workspace documents, it feeds each workspace, project and issue to its projection once, as its last global operation with its current state. Activity and status history need every operation's own state and restart from that point. The rest of the procedure and its limits are in [03](03-domain-model.md#switchboard-private-tables).

## Creating workspaces and projects

Both need the owning Switchboard, because they create drives, rosters and unique keys. A personal workspace is created on the account's home, a team workspace on the team's Switchboard. Signatures, roles and error codes are in [18](18-index-api.md#administrative-mutations).

**`createWorkspace`**

1. Check the caller. On a desktop, the caller is the signed-in account. On a hosted Switchboard, `ISSUEYARD_ALLOWED_ACCOUNTS` is empty or lists the caller's address (D19).
2. Reserve the slug (`reserveSlug`, [Allocator protocol](#allocator-protocol)).
3. Protect the drive's id in the permission tables (`setDocumentProtection`) before the drive exists, then create the drive: build it with `read.newDocument("powerhouse/reactor-drive")` with the name, the slug, `preferredEditor` naming the drive app, and its policy on the drafted document's state, because the drive model drops `initialState.auth` ([04](04-identity-and-access.md#roles-as-rosters)). Store it with `write.create`; `write.drives.create` would make a `powerhouse/document-drive` ([Q29](../spikes/q29/README.md)).
4. Create the five rosters (`powerhouse/reactor-group`: owners, admins, members, guests, bots) in the drive, each with its policy in its initial state, with the caller in `owners` and this Switchboard's address in `bots`.
5. Create the `workspace` document with `INIT_WORKSPACE`, which records the rosters and the Switchboard's own signer in `switchboard`.
6. Add the caller's `MemberProfile` with `UPSERT_MEMBER_PROFILE`. The handle follows P21: the Renown username, else the short address.
7. Adopt the drive and the workspace document (`SET_GRANT` of each grant that names a roster, [04](04-identity-and-access.md#roles-as-rosters)), then admit each roster address with WRITE on the drive in the permission tables, last. Every document is born with its policy, so none is open at a moment a peer could see it (Q38). This step runs for every workspace, in every shape.
8. Return the slug and the drive id.

A failure after step 2 deletes what the mutation created and releases the slug, so the caller can try again. After the mutation returns, Connect attaches the drive, and the membership goes into the caller's account document. When this Switchboard is also the caller's home, which is always the case in the solo shape, the mutation records the membership itself (`ADD_MEMBERSHIP`). Otherwise Connect calls `addMembership` on the caller's home ([04](04-identity-and-access.md#first-run), M8).

**`createProject`**

1. Check that the caller is an owner or an admin of the workspace.
2. Reserve the key (`reserveKey`): unique per workspace, case-insensitive, not on the reserved list ([12 §6.1](12-design-system.md)).
3. For a restricted project, create its own drive and roster as `createWorkspace` creates the workspace drive: the drive's id protected first, each document born with its policy and adopted, table rows last. The creator, the owners and the admins go in the roster. Restricted projects exist from M8 and never in trusted-team mode (D21).
4. Create the `project` document in the drive with `INIT_PROJECT`: the default statuses, features and automation of [03](03-domain-model.md#project-issueyardproject).
5. Create no folders: the project's issues and plans go at the drive's root. On 6.3.0-dev.17 a reactor-drive's folders are drive-scoped actions that only the Switchboard can list; Connect's `read.drives.listNodes` throws on a reactor-drive (`allNodes is not iterable`, [Q29](../spikes/q29/README.md)), because only the Switchboard registers its node source. Connect reads a workspace drive's documents from the drive's `drive/child` relationships, which carry each document's type but nothing a folder could be listed from in Connect, and nothing in the app reads folders.
6. Dispatch `REGISTER_PROJECT` on the workspace document. Its `DuplicateKey` error is the second guard on key uniqueness.
7. Return the project id.

**`setProjectKey`**

Until the first issue is numbered, an admin can change the key. The mutation checks the caller, reserves the new key and releases the old one (`reserveKey`, which refuses once the project's first number is taken) and dispatches `SET_PROJECT_KEY` and `UPDATE_PROJECT_ENTRY`. Once the project document's `numberFloor` is above 0, which the first number makes it, the reducer answers `KeyFixed`.

## Secrets

GitHub tokens never go into document state. The docs call the `local` scope private to each user, but a Switchboard processor can filter on it, so the specs treat it as possibly synced and never put a secret in it (Q11). Tokens live in a **token store** on the Switchboard, referenced by id (`GitHubConnection.secretRef`) from the workspace document, and readable only by that Switchboard; replicas hold no tokens, and a workspace move carries none.

github-sync must read tokens and replace them every 8 hours when GitHub refreshes them. Powerhouse's workflow secret store binds each secret to one document, returns its value only to a running workflow step, and lets only its creator rotate it, so github-sync can't use it (Q4, closed). Tokens live in an encrypted file under `.ph/` (an encrypted table in the read-model database when hosted on Postgres), keyed by a key kept in the OS keychain on a desktop and in the environment when hosted ([14 §6](14-security.md#6-secrets)). A hosted Switchboard also holds the GitHub App private key in its environment.

The Switchboard's own keypair is the bot's identity, and its Renown credential is what lets the fleet accept its signatures. Both are in the backup set ([15](15-deployment-and-operations.md#backup-and-restore)). A lost keypair is replaced with `SET_SWITCHBOARD`.

## Attachments

Issue and comment attachments are `AttachmentRef` fields (`attachment://v1:<sha256>`). Bytes live in the owning Switchboard's attachment service (file system, or S3 when hosted). Connect keeps no bytes and neither does a replica, so uploading and viewing attachments needs the owner's attachment service. In the solo shape the owner is always reachable.

The upload follows the documented order: `preprocess` hashes the file and returns the reference, the client dispatches the operation that carries the reference, and then it uploads the bytes. Between the dispatch and the end of the upload the attachment is pending. Bytes that no operation references are served to no one, the uploader included, so nothing is uploaded ahead of its operation ([05](05-issues.md#attachments)).

On a replica device the question was where the bytes go (Q35). The docs send them to "the Switchboard of its first remote backend", and `preprocess(file, { documentId })` to "the Switchboard that serves the document, when Connect talks to several". A desktop Connect attaches only the local Switchboard, which for a replicated workspace is not the owner. Q35 failed: bytes attached on a replica stay on it. So the replica's attachment routes proxy reservation, upload and download to the owner with the caller's credentials (`hosts/switchboard/plugins/attachment-proxy.js`), and attaching is disabled while the owner is unreachable. A reservation carries no document id, so a Switchboard that replicates two or more owners refuses it with 409 `ambiguous_owner`, and a desktop that owns local workspaces and also replicates a hosted one sends its local attachments to the hosted owner. Both are follow-ups.

Removing an attachment from an issue hides it, but anyone who can read the issue's history can still fetch it. The one way bytes go away is a privacy-request erasure, which purges a document and drops the bytes that no other document references.

## Versioning

- `ph init` pinned the `@powerhousedao/*` runtime packages and `document-model` exactly to `6.3.0-dev.17` (`@powerhousedao/document-engineering` follows its own `1.x` line). Keep exact pins while on prereleases: a `~6.3.0` range excludes `6.3.0-dev.17`, and `^6.3.0` would accept the breaking 6.4.
- Document models upgrade through `upgrades/` transitions. Existing documents upgrade only when an `UPGRADE_DOCUMENT` action is sent, so the Switchboard sends it to all documents of a model after a release. Never change an existing operation's input; add a new operation.
- Use the split read and write clients: `request.clients.read` and, in mutations only, `request.clients.write` in subgraphs; `module.dispatch` in processor factories. The single-client facade's write methods are deprecated.

## Repository layout

[17](17-engineering-conventions.md#repository-layout) holds the one repository layout: every folder, what it contains and who may import from it.

Each workspace drive's `header.meta.preferredEditor` names the drive app, so a Connect link to `/d/<drive>` lands inside our routes.

## Acceptance criteria

1. [M0] `ph run desktop` starts the Switchboard bound to `127.0.0.1` on the pinned port, with the enforcement flags of [14 §3](14-security.md#3-settings-per-shape), and a Connect attached to its drives; `ph run switchboard` starts the hosted shape with exactly the plugins listed under Hosts (the start log names them). `ph host check` passes for every host after the scaffold edits.
2. [M1] Every processor of the registration table that exists at the current milestone (`issue-index`, allocator and automation in M1; github-sync in M3; agent-gateway in M4; notifier in M6) registers with the listed `startFrom` and `replayState`; a code change in Vetra replays the index without duplicate rows.
3. [M1] Creating 100 issues while every allocator operation is delivered twice assigns 100 distinct consecutive numbers. The allocator dispatches no `ASSIGN_NUMBER` to an issue whose state has a number, and an `ASSIGN_NUMBER` sent to a numbered issue fails with `NumberAlreadyAssigned`.
4. [M8] A replica Switchboard syncs a workspace it doesn't own, serves lists from its own index, and dispatches no bot operation to that drive during a day of activity on the owner.
5. [M1] A bot-only operation signed by a member is ignored by every processor that exists at the current milestone, and the index marks the document. The same operation signed with the member's address and another app key is treated the same way. The `forged_operation` notification to admins is [11](11-notifications-and-dashboards.md#acceptance-criteria)'s, in M6.
6. [M1] `createWorkspace`, `createProject` and `setProjectKey` refuse callers below the role each requires. Every route and mutation that writes checks the caller's role first; the routes that write arrive with 08 (M3) and 10 (M4), and their specs carry the same criterion.
7. [M2] The `indexChanges` subscription delivers a change made on the owner to a subscribed Connect within the budget in [06](06-views-and-navigation.md#performance-budgets).
8. [M1] Stopping the Switchboard between the allocator's SQL commit and its dispatch leaves a row without `dispatched_at`; after a restart the sweep assigns that number within 60 seconds, and no number is skipped or used twice.
9. [M1] An issue moved from project A to B and back to A has three numbers: two `MOVED_OUT` and one `ACTIVE`. All three keys open the issue.
10. [M1] On a Switchboard with three drives, one issue creation produces one row in each index table and one `ASSIGN_NUMBER`.
11. [M8] Moving a seeded workspace to a cloud Switchboard ends with the same document and operation counts on the cloud, `workspace.switchboard` naming the cloud, the desktop as a replica that dispatches no bot operation, and the next issue numbered by the cloud with the next number. A move stopped before `SET_SWITCHBOARD` leaves the desktop as owner with every job running.
12. [M1] The allocator, given 5,000 issue creations in one project, dispatches `ASSIGN_NUMBER` with the numbers 1 to 5,000, each once, and exactly one operation to the project document (`RAISE_NUMBER_FLOOR {1}`). The project document's state has no field that grows with its issues.
13. [M1] A bot-signed `ASSIGN_NUMBER` that gives a second issue of a project a number another issue already carries, as a second owner would, ends within one sweep with the issue whose `ASSIGN_NUMBER` is older keeping the number, the other issue renumbered with `RENUMBER` to a number no issue of the project had, and the old key resolving to the keeper.
14. [M1] In a project whose highest number belonged to an issue that was then deleted, dropping the allocator's tables and rebuilding them from documents ends with the next issue numbered above the deleted one. No number that an issue carries, carried before a move or carried before its deletion is given again.
15. [M1] An `ASSIGN_NUMBER` stored on the owner with a number above the allocator's counter, as after a restore from an older backup, raises the counter, and the next issue of that project gets the number after it.

## Later

- Moving a workspace from a cloud Switchboard to a desktop, or between cloud Switchboards (P6).
- Running `issue-index` in the browser for browser-only Connects.
- A relay for devices that can't reach an owner directly.
- Sharding one workspace's issues across several drives.
