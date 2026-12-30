# Deployment and operations

This spec says how each shape is installed, configured, backed up, upgraded and watched. Security settings are in [14](14-security.md#3-settings-per-shape); this spec names where they are set. Shapes and roles are in [02](02-architecture.md#deployment-shapes).

## Summary

- Three installable things: the **desktop app** (Tauri shell around the `desktop` host), the **hosted Switchboard image** (our own image running `ph run switchboard`), and the **hosted Connect image** (the built Connect site).
- There is no first-party service (P34). Anyone who wants a second device or a team runs their own hosted Switchboard ([Run your own home](#run-your-own-home)).
- One configuration source per host: `powerhouse.config.json` plus `hosts/<host>/host.js`; secrets and per-deployment values come from the environment, never from the repository. A desktop install makes its own secrets at first start ([Desktop bootstrap](#desktop-bootstrap)).
- Backups are of the owner's two databases, its attachment storage and its bot identity; replicas are disposable.
- Upgrades keep Connect, Switchboards and document models in step: the owner refuses clients below a minimum version on the server side, and document upgrades run only after every registered device can read the new shape.

## Installables

| Artifact | Built by | Contains | Runs | From |
|---|---|---|---|---|
| Desktop installer (nsis, dmg, deb and AppImage) | `ph run connect build`, `pnpm run build`, `pnpm bridge:build`, `node scripts/build-desktop.mjs`, in that order, with Rust and the Tauri CLI ([02](02-architecture.md#hosts)) | The built Connect, the Switchboard with our package, the Tauri shell from `hosts/desktop/app.json` | On the user's machine, as the `desktop` host | M7, the desktop release, with signed updates. `.github/workflows/desktop-release.yml` builds the installers on Windows, macOS (Apple silicon) and Linux; run by hand it publishes them as GitHub release `v<version>`, which feeds the updater ([Releasing the desktop app](#releasing-the-desktop-app)). The OS installers are unsigned until publish; each OS signing step switches on when its secrets exist ([13](13-open-questions.md#prerequisites)). A build installed today doesn't start its stack ([13](13-open-questions.md#platform-defects-found-on-630-dev17)) |
| Phone app (Android, iOS), a prototype | `deploy/phone`: the web client from `ph run connect build` in a Tauri shell ([The phone app](#the-phone-app)) | The built Connect with its own reactor. No Switchboard | On the user's phone, synced with a hosted owner, or with a desktop through Tailscale | Not released |
| Hosted Switchboard image | `deploy/Dockerfile`, target `switchboard` | Node, this repository's source and its build, our host files and plugins | As an account's home or a team's owner | M8; hardened in M9 |
| Hosted Connect image | `deploy/Dockerfile`, target `connect` | The static site from `ph run connect build` and a web server | Behind the same TLS terminator as the Switchboard, on its own origin | M8; hardened in M9 |

### The hosted images

Both images are built from this repository's source. Neither installs Issueyard from a package registry, so the image always runs the commit it was built from and the host files it was reviewed with ([14 §12](14-security.md#12-supply-chain-and-release)).

The stock `Dockerfile` and `docker/` folder that `ph init` wrote do the opposite: they run `ph init` inside the image, install a published package, start the classic `ph switchboard`, ignore `hosts/`, and their Connect stage doesn't read `PH_CONNECT_CONFIG_JSON`. They are removed in the M0 checklist ([02](02-architecture.md#scaffold-edits-m0-checklist)) so nobody deploys them by mistake.

What `deploy/Dockerfile` does:

1. **Build stage.** Copies the repository, runs `pnpm install --frozen-lockfile`, then `ph run connect build` and `pnpm run build`, in that order, because a Connect build empties `dist/`. `ph build` runs `tsc` through `pnpm`, so `pnpm` stays on the stage's `PATH` ([Q19](../spikes/q19/README.md)).
2. **`switchboard` target.** Copies the built project and `hosts/`, runs as a non-root user, sets `PH_USER_DATA_DIR=/data` and declares `/data` a volume. Its entrypoint runs `ph run switchboard migrate` and then `ph run switchboard`. The host file gives the port, so `PORT` doesn't apply.
3. **`connect` target.** Copies the built site into a static web server that sends the CSP and the other headers of [14 §8](14-security.md#8-input-handling). Its entrypoint does the two things the stock files don't:
   - It merges `PH_CONNECT_CONFIG_JSON` into the built copy of `powerhouse.config.json`, the way the Connect image that Powerhouse publishes does. Connect reads no environment variables, so this is the one way to give a deployment its Renown settings without a rebuild.
   - It writes `ISSUEYARD_HOME_URL`, the public URL of the Switchboard the site belongs to, into `home.json` beside the built config. A hosted Connect reads it at boot as its home and as the owner that invite links name. The desktop build has no `home.json`, so it ships no home URL (P34). The file is `{ "homeUrl": "<origin>" }`. The web server reads `SITE_DIR` (default `/site`) and `PORT` (default `8080`), writes nothing to disk, and takes extra `connect-src` origins from `ISSUEYARD_CSP_CONNECT_SRC`.

As built (2026-12-06): the Switchboard and Connect services of `deploy/compose.yaml` run with a read-only root file system (the Switchboard keeps `/tmp` and `/data` writable), and both images run as the non-root `node` user. The Connect image's `script-src` is looser than [14 §8](14-security.md#8-input-handling) says, because the Connect build needs `'unsafe-inline'`, `'unsafe-eval'` and `'wasm-unsafe-eval'` ([13](13-open-questions.md#platform-defects-found-on-630-dev17)). The base image is `node:26-slim` by tag, with no digest.

M8 needs the images to run the topology tests and a first deployment ([16](16-testing-and-verification.md)). M9 hardens them (the digest pin, the shell-free final stage, the image scan and the signed image aren't built yet): a pinned base image by digest, a read-only root file system, no shell in the final stage, an image scan in CI and a signed image.

## Configuration

| Where | Holds |
|---|---|
| `powerhouse.config.json` | Ports, branding, `connect.reactor` (the fleet's flags and signature policy, [14 §3](14-security.md#3-settings-per-shape)), the Renown URL (`connect.renown.adapters` stays unset in v1, because it turns on in-page sign-in, which D26 defers; the desktop host sets `connect.renown.switchboardUrl` to its Switchboard's Renown read model, which keeps the redirect, [04](04-identity-and-access.md#offline-and-credential-expiry)), `github.appClientId` and `github.appSlug` |
| `hosts/<host>/host.js` | Plugins, drives, bind address, storage kind, start order. A host file never reads `process`; it reads the environment only through `{ $env }` tokens, and an unset variable fails the start |
| Environment (`.env` locally, the platform's secret store when hosted) | Every row of the [environment table](#environment-per-shape) |
| Desktop user data dir (`${userData}/.ph/`) | Reactor and read-model stores, the host keypair and its Renown credential, the token store, the install record, run records, logs |
| Desktop OS keychain | The attachment signing secret and the token-store key ([Desktop bootstrap](#desktop-bootstrap)) |
| `PH_CONNECT_CONFIG_JSON` and `ISSUEYARD_HOME_URL` on the Connect image | Per-deployment Connect values ([The hosted images](#the-hosted-images)) |

Every key the product reads is listed in [17](17-engineering-conventions.md#configuration-keys) with its shape, default and owner. A variable that contradicts the host file's `protocol` block fails the start by name, which is intended: the enforcement flags are set in `connect.reactor.featureFlags` and never through `REACTOR_*` variables.

## Data directories and storage

| Shape | Reactor store | Read model | Attachments |
|---|---|---|---|
| Desktop | PGlite at `${userData}/.ph/reactor-storage` | PGlite at `${userData}/.ph/read-storage` | File system under `${userData}/.ph/attachments` (owned workspaces only; replicas keep no bytes) |
| Hosted | Postgres (`PH_REACTOR_DATABASE_URL`) | Postgres (`DATABASE_URL`) | S3 (`PH_ATTACHMENT_STORAGE=s3`). File storage with a Postgres read model writes to the OS temp folder, so it is never used |

Two PGlite instances must never share a data dir. In the installed app the shell sets `PH_USER_DATA_DIR` to the user's profile folder; from the command line `${userData}` is the project root.

## Desktop bootstrap

A fresh install has no secrets, no admin and no account. The bootstrap provides all three and asks the user for nothing but the Renown sign-in. It is one Switchboard plugin, `hosts/desktop/plugins/bootstrap.js`, listed only in the `desktop` host's Switchboard member, plus one route. A plugin's hooks get no package HTTP scope, so the route belongs to the `issueyard` subgraph (`this.http`, registered in `onSetup`), which M0 creates with this one route and no GraphQL field; M1 fills in the rest of [18](18-index-api.md). Switchboard refuses a subgraph with no schema entry, so until M1 the subgraph declares one object type that no field reaches. The subgraph registers the route only when the bootstrap plugin ran, which the plugin signals with `ISSUEYARD_DESKTOP=1` in the process environment, so a hosted Switchboard has no claim route.

A host file can't do this work. It never reads `process`, and a `{ $env }` token fails the start when its variable is unset, which is the normal state of an installed app: nobody sets variables for it. A plugin is ordinary code, and its `transformServerOptions` hook runs before any store or port opens, so it can read the keychain and set the options the Switchboard starts with.

### Per-install secrets

| Secret | Generated by | Stored | How it reaches the Switchboard |
|---|---|---|---|
| Attachment signing secret | The bootstrap plugin at the first start: 48 random bytes, base64 | OS keychain, item `issueyard/attachment-signing` | The plugin sets `config.attachments.urlSigningSecret` on the hook's context in `transformServerOptions`. Switchboard has parsed the environment by then, so `PH_ATTACHMENT_URL_SIGNING_SECRET` set in the hook would never reach it (Q33) |
| Token-store key | The bootstrap plugin at the first start: 32 random bytes, base64 | OS keychain, item `issueyard/token-key` | The plugin sets `ISSUEYARD_TOKEN_KEY` the same way; the github-sync factory reads it ([02](02-architecture.md#secrets)) |
| Host keypair (the bot's `did:key`) | Powerhouse, the first time the Switchboard needs its identity | `${userData}/.ph/.keypair.json`, mode `0600`, which the bootstrap plugin sets at every start because Powerhouse writes the file with the process umask | The Switchboard reads it itself; processors see it as `module.host.key` |
| The keypair's Renown credential | The user, who delegates the host key to their address at the first sign-in ([04](04-identity-and-access.md#devices), Q26) | `${userData}/.ph/.renown.json`, mode `0600`, set the same way | The Switchboard reads it itself; processors see the address as `module.host.address` |

The keypair is a file because Powerhouse owns its location; the docs name no way to keep it in the keychain. Disk encryption is what protects it ([14 §6](14-security.md#6-secrets)). On a Linux desktop with no Secret Service, the two keychain items fall back to `${userData}/.ph/issueyard/secrets.json`, mode `0600`, and Account settings → Devices & home says so. The plugin asks for the Secret Service by name: the keychain binding (`@napi-rs/keyring`) otherwise falls back to the kernel keyring, which forgets its items at reboot. Each item's account is derived from the user data dir's path.

An install that kept its secrets in `secrets.json` moves them into the keychain at the first start that finds one. On an installed app that is the first start of a release whose staged stack carries the keychain binding ([13](13-open-questions.md#platform-defects-found-on-630-dev17)). New keychain items would replace the secrets the install uses, so every stored GitHub token and every signed attachment URL would stop working. For each item that the file holds and the keychain lacks, the plugin writes the item to the keychain, reads it back, and only then removes it from the file. It deletes the file when the file is empty. A crash between two steps leaves the value in at least one store, and the next start, which finds the same value in both, finishes the move. An item whose write or read-back fails stays in the file, and the plugin reads it from there until a later start moves it. When the two stores hold different values for an item, the plugin uses the keychain's value, logs `secret_conflict` with the item's name, and leaves the file's item for a person to recover. A fresh install has no file and creates its items in the keychain. The log names items, never values.

Deleting the user data dir resets the install. The next start finds no `${userData}/.ph/issueyard/` folder and replaces the keychain items; GitHub tokens encrypted with the old key are gone with the folder.

### Start order

Every start:

1. The shell starts the `desktop` host with `PH_USER_DATA_DIR` set. The Switchboard member starts first (`startOrder`).
2. The bootstrap plugin runs in `transformServerOptions`. It reads the two secrets from the keychain, first moving any that `secrets.json` holds into it ([Per-install secrets](#per-install-secrets)), creates them if absent, and hands them on as the table above says. It reads the install record, `${userData}/.ph/issueyard/install.json`. If the record names an address, the plugin sets the Switchboard's admins to that one address, which is what `ADMINS` holds on a desktop. It writes `ctx.config.auth.admins`: the options the hook returns hold neither the admins nor the port (Q33). The other desktop settings of [14 §3](14-security.md#3-settings-per-shape) are constants in the host file, under `config.switchboard`, because an installed app has no environment to set them in: `server.host: "127.0.0.1"`; `auth.enabled`, `auth.resolveIdentity`, `auth.requireAuthenticatedCaller`, `auth.documentPermissions.enabled`, `auth.defaultProtection` and `auth.attachmentReadsFollowDocumentPolicy`, all `true`; `auth.requireAuthenticatedCallerExemptPaths` with the paths of [14 §2](14-security.md#callers-without-a-token); `inspection.enabled: false` and `inspection.admin: true`; `features.documentModelSubgraphs: false`; `auth.renown.source: "self"` and `auth.credentialCacheTtlMs: 60000`, which make the Switchboard verify signers through the project's `renown-read-model` subgraph, the credential store of [04](04-identity-and-access.md#offline-and-credential-expiry). The Connect member's `config.renown.switchboardUrl` names the same subgraph, the Switchboard's `origin` output followed by `/graphql/renown-read-model`, so Connect verifies signers, the bot's host key among them, through that store too. The key names come from the installed Switchboard config schema, which the docs don't list; `ph host check` confirms them. The same schema has two keys no doc describes, `auth.ownerClaim` and `auth.offlineCredentials`; Q33 and Q23 record what they do before the bootstrap and the offline start are built on anything else.
3. The Switchboard starts on `127.0.0.1` and the pinned port. The Connect member starts and the window opens.

First start only, after step 3:

4. The install record doesn't exist, so the Switchboard has no admin. It holds no account and no workspace, and no caller passes an admin check.
5. Connect shows the first-run page and the user signs in with Renown ([04](04-identity-and-access.md#first-run)). Sign-in needs a connection once.
6. Connect calls `POST /api/issueyard/bootstrap/claim` on the **local Switchboard** with the user's bearer token. The route uses `auth: "renown"` ([14 §2](14-security.md#route-authentication)): the Switchboard verifies the token, and the handler takes the address from `ctx.user` and checks the `Origin`. If no install record exists, it writes one with that address, adds the address to the admin list the Switchboard's auth services read on every request, and answers `{ restart: false }`. If a record exists, it answers `{ restart: false }` to the same address and `403` with `INSTALL_CLAIMED` to any other. One install belongs to one account. `restart: true` would mean the admin takes effect only after a restart; the handler answers it only when it can't reach that list.
7. Nothing restarts: the compound host has no way to restart one member (Q33), and the admin is in effect already. At every later start, step 2 finds the address and sets it as the admin.
8. Connect gets the host key delegated to the signed-in address (Q26). Until then, the Switchboard signs as its key with no user, and Connect refuses every operation it signs (`SIGNER_UNAUTHORIZED`). The first-run page calls `POST /api/issueyard/bootstrap/host-key` on the local Switchboard, which only the install's owner may call, from the Connect origin. The route starts Renown's console session for the Switchboard's own `did:key`, the flow `ph login` runs for the CLI's key (`consoleLogin` in `@renown/sdk`), and answers with the console page's URL. The page opens it in a new tab, the user approves the key with the wallet they signed in with, and the page polls `GET` on the same route. The bootstrap plugin hands the Switchboard's own Renown instance to the subgraph, so the login stores the credential in `${userData}/.ph/.renown.json`, and the Switchboard signs as the user from then on, without a restart. An approval made with another wallet is undone at once. An abandoned one times out after 5 minutes, and the page offers it again. With a valid credential the step does nothing, and the page remembers it in the browser, like the claim. Renown approves the key for 7 days. Once they are over, the Switchboard signs as nobody again from its next start, and issues created from then on wait for a number. So the app checks the route when it starts, after a sign-in, when the approval runs out and when its window gets focus, and asks the owner to approve the key again ([12](12-design-system.md#44-toasts-and-banners)). The allocator's sweep then numbers the issues that waited. Then, on a first run, Connect calls `createAccount` on the local Switchboard ([04](04-identity-and-access.md#first-run), step 4).

Between steps 3 and 6 the Switchboard accepts the first valid Renown token that reaches the claim route from the Connect origin. A local program that claimed first would become the admin of an empty Switchboard; the user would then see "This install belongs to 0x12ab…9f3c" and reset the install. Nothing of the user's exists yet at that point.

Four things in this order are not documented and are checked together as Q33: that the claimed admin takes effect without a restart (the member can't restart), that a signed-out Connect can complete sign-in while `REQUIRE_AUTHENTICATED_CALLER` is on, that redirect sign-in returns into the Tauri window, and that the staged desktop stack carries the plugin file under `hosts/`. The first two passed in M0 in a browser, with the Renown double ([docs/spikes/q33](../spikes/q33/README.md)). The last two need the Tauri window and run at the start of M7 ([16](16-testing-and-verification.md#spikes)).

The first-run page remembers a successful claim in the browser and doesn't send it again. After a restart without a network the Switchboard verifies the token from the credential it kept online (Q23), so a repeated claim would pass too.

**If Q33 fails**, the shell asks who uses the app before the stack starts (`signIn` in `hosts/desktop/app.json`), which also gives each user their own data folder. The plugin takes the address from what the shell hands to the stack and sets the admin in the first start. The claim route and the restart go away, and the first-run page starts at its second step.

### The pinned port

`hosts/desktop/host.js` sets the Switchboard member's `runner.port` and `runner.strictPort: true`. Without the pin, a busy port moves the Switchboard to the next free one, and the MCP URL an agent was paired with stops working ([10](10-agent-api.md#pairing)). With it, a busy port fails the start, and the loading page says "Port 7879 is in use by another program". The pin keeps the Tailscale Serve mounts a remote bridge pairs through pointing at the Switchboard too ([10](10-agent-api.md#the-bridge)).

The default is `reactor.port` of `powerhouse.config.json`, `7879` in this repository. `ISSUEYARD_SWITCHBOARD_PORT` overrides it on one machine, from the environment or from `port` in the install record, which Settings → About writes. A plugin can't apply it: Switchboard picks its port before `transformServerOptions` runs (Q33). The port changes with an argument to the command that starts the stack, `ph run desktop --switchboard-port <port>`, which the CI-mode helper passes, or with a build that carries another `reactor.port`. The shell doesn't pass it (Q33's window part, checked on 2026-12-05): under the installed app neither the environment variable nor `port` in the install record moves the Switchboard, so Settings → About can't change the port there. The bootstrap plugin logs a warning (`port_override_not_applied`) when the requested port isn't the one the Switchboard starts on.

### What Connect needs from the local Switchboard

- **The GraphQL URL.** The desktop host passes the Switchboard member's outputs to the Connect member through `$output` tokens, and the Connect host serves them as the runtime config's default drive, `http://localhost:<port>/d/system`. Issueyard's client reads it with `useDefaultDrivesUrl()` (`@powerhousedao/reactor-browser`), takes the origin and rewrites `localhost` to `127.0.0.1` ([14 §2](14-security.md#origin)), so it follows `--switchboard-port`, which a build constant wouldn't (Q33). A default drive that isn't on loopback means the Connect isn't a desktop.
- **The bearer token.** Connect's Renown session issues it: the token names the Connect app key as its issuer and the user's address as its subject, and the server sees them as `request.user`, and a route as `ctx.user` with `appKey` (Q33). The index client asks `ambientRenownTokenProvider()` for a token for each request (600 seconds, no `aud` claim) and stores none. It is the same identity the browser reactor syncs with, so the local Switchboard needs no second sign-in.

### Links open in the app

A link to the desktop Connect, such as `http://127.0.0.1:6879/powerhouse/issue/PH-243`, opens in the default browser: the operating system sends every `http` link there, and a loopback address can't use Universal Links. So the browser tab hands the page to the app's window:

1. The shell starts the stack with `ISSUEYARD_DESKTOP_SHELL=1`, and `publicServerInfo.desktopApp` answers `true` ([18](18-index-api.md#schema)). A headless `ph run desktop`, as the e2e suite and `verify-issueyard` start it, answers `false`.
2. A page of the app shell in a browser (no `window.phDesktop`) whose default drive is on loopback asks that field. On `true` it opens `issueyard://open?path=<path, query and hash>`, and covers the tab with **Opened in Issueyard**, **Open in the app again** and **Continue in the browser**. Continue lasts for that tab, in `sessionStorage`.
3. The operating system hands the link to the app, the shell brings the window forward and passes it to the page, and the page opens the path. The shell and the page accept only a path on the app's own origin: it starts with `/`, and not with `//` or `/\`.

The browser asks before it opens the app; Chrome offers to remember the answer. The tab stays open, since a page can't close a tab it didn't open. The first-run page (`/onboarding`) never hands over.

## The phone app

`deploy/phone` packages the site `ph run connect build` makes, unchanged, in a Tauri 2 shell. It has no screens, no routes and no build of its own: a change to the web client is a change to the phone app. Its build steps are in [`deploy/phone/README.md`](../../deploy/phone/README.md).

- **The reactor runs on the phone,** in the page, with its store in the web view's IndexedDB. The app opens and edits offline, and sends what it kept when the connection returns. `assets.ts` sets `connect.instance.reactorClient` to `in-process` because Android gives a page the app serves itself no shared worker (tauri-apps/wry#1709).
- **It syncs with a Switchboard,** like every web client: a hosted owner, or a desktop's own Switchboard through Tailscale. How it learns the address is in [04](04-identity-and-access.md#another-device).
- **The shell adds one command,** `open_external`, the desktop shell's own. Sign-in opens Renown in the phone's browser, and the page waits for the approval there.
- **Limits of the prototype.** Every open workspace is held in the web view's memory. The app reads a code only through its own scanner: it registers no `issueyard://` scheme with the system. The layout is what [12 §7](12-design-system.md#7-accessibility-and-responsiveness) gives below 768 px.

## Bot identity

The bot of a workspace is its owning Switchboard's host keypair. Consumers recognize it by its app key, `workspace.switchboard.appKey`, never by its address ([04](04-identity-and-access.md#who-did-what)). The keypair alone signs nothing the fleet accepts: a Renown credential must bind it to an address.

| Shape | Address the key is delegated to | How it signs in |
|---|---|---|
| Desktop | The user's own address | In the first run: the local Switchboard runs Renown's console session for its key, and the user approves it from the first-run page ([Desktop bootstrap](#desktop-bootstrap), step 8) |
| Hosted | A dedicated address: a wallet the operator creates for this Switchboard and uses for nothing else | The operator's procedure below |

### Signing in a hosted bot

`ph login` is the one documented way to create the keypair and its credential, and it opens a browser. The container has none, so the operator signs in once on a workstation and the container starts headless from the files:

1. The operator creates the bot's wallet and keeps its key in the deployment's secret store.
2. On a workstation, in a fresh checkout of the release, the operator runs `ph login --renown-url <the fleet's Renown>`. The command creates `.ph/.keypair.json` in the checkout, opens Renown in the browser, and the operator authorizes the CLI's DID with the bot's wallet. The command stores the credential in `.ph/.renown.json`.
3. The operator copies both files into the deployment's `/data/.ph/` volume, mode `0600`, owned by the image's user, and deletes the checkout. The container sets `PH_USER_DATA_DIR=/data`, the folder that holds `.ph/`.
4. The Switchboard starts. `serverInfo.appKey` ([18](18-index-api.md#schema)) must equal the DID that `ph login --show-did --renown-url <the fleet's Renown>` printed. That `ph run switchboard` takes its identity from these two files is checked with Q20, whose spike signs the Switchboard in this way ([`docs/spikes/q20/`](../spikes/q20/README.md)).

Every `ph login` command takes `--renown-url` whenever the fleet's Renown is not the default `https://www.renown.id`, `--show-did` included. Without it, `ph login --show-did` checks the stored credential against the default service, and a credential that service didn't issue is emptied from `.renown.json`; the Switchboard then signs with no address.

`/data` is a mounted volume. A `.ph` folder inside the container is lost when the container is replaced, and the Switchboard would then start with a new key that no workspace names.

### Renewal

How long the credential lasts is Q8. The operator repeats step 2 with the existing keypair before it expires and copies the new `.renown.json` into the volume. The key doesn't change, so no workspace is touched. The Switchboard exposes the credential's expiry to monitoring, and an alert fires 14 days ahead ([Monitoring](#monitoring)). An expired credential stops every bot write: numbers, GitHub sync, notifications and the administrative mutations fail until it is renewed, and people's own edits keep syncing.

### A lost or changed key

A workspace names its bot's key, so a Switchboard that comes back with another key is not the bot of any workspace: its authoritative jobs skip them all ([02](02-architecture.md#roles-a-switchboard-plays)). Recovery is per workspace:

1. The operator signs the new key in ([Signing in a hosted bot](#signing-in-a-hosted-bot)) and announces the rotation to the workspace owners, with the new key's last 8 characters.
2. Connect compares `workspace.switchboard.appKey` with `serverInfo.appKey` of the owner URL. When they differ, an owner sees the banner "This workspace's Switchboard has a new key", with both fingerprints and **Confirm new key**.
3. The owner confirms. Connect dispatches `SET_SWITCHBOARD {switchboard}` on the workspace document, signed by the owner, naming the new app key, address and URL, and in the same step adds the new address to the bots roster and to each roster's own policy ([04](04-identity-and-access.md#roles-as-rosters)). The old key moves to `formerSwitchboards`, so what it signed before still counts as the bot's ([03](03-domain-model.md#shared-types)).
4. The Switchboard's jobs pick the workspace up at the operation. Issues created in between get their numbers then.

As built, an owner can't add a new bot address to the bots roster: the roster policies grant only the bot itself that right, so the rotation works only for a new keypair on the same wallet. Connect has no **Confirm new key** banner yet (a finding of the chunk 6 rehearsal).

The banner never appears for members and admins, because only an owner may sign `SET_SWITCHBOARD`. An owner who was not told about a rotation should not confirm one: a new key at a known URL is also what a hijacked domain looks like.

## Run your own home

A cloud home is a hosted Switchboard that a person or a team runs themselves (P34). It holds account registries, owns workspaces and serves a Connect build. Nobody runs one for you, and the desktop app ships with no home URL.

What it takes:

| Need | Why |
|---|---|
| A machine or a container platform for two containers | The Switchboard image and the Connect image |
| Postgres | The reactor store and the read model. One process per pair of databases ([02](02-architecture.md#summary)) |
| An S3-compatible bucket, private, with CORS that accepts `PUT` and `GET` from the Connect origin | Attachment bytes. The browser uploads to and reads from presigned URLs |
| A domain with TLS and two origins behind one terminator | One origin for the Switchboard, one for Connect |
| A wallet for the bot | [Bot identity](#bot-identity) |
| A GitHub App of your own, if you want webhooks and installation tokens | [08](08-github-sync.md#hosted-switchboards). Without it, members connect with the device flow of the public app or a token |
| The addresses of the people you admit | The allowlist below |

Steps for the operator:

1. Build or pull the two images of the release ([The hosted images](#the-hosted-images)).
2. Create the databases, the bucket and the `/data` volume.
3. Sign the bot in and place its two files in the volume ([Signing in a hosted bot](#signing-in-a-hosted-bot)).
4. Set the hosted column of the [environment table](#environment-per-shape). Set `ADMINS` to the operators' addresses. Never put the bot's address or a member's address there ([14 §4](14-security.md#4-authorization-invariants)).
5. Decide who may create accounts and workspaces: `ISSUEYARD_ALLOWED_ACCOUNTS` is a comma-separated list of addresses. Empty means every authenticated account may create an account and workspaces on this Switchboard, which suits only a deployment that nobody else can reach. The allowlist doesn't limit invitations: an invited address joins a workspace without being listed, and can't create one.
6. Set `ISSUEYARD_ALLOWED_ORIGINS` to the origins that may call this Switchboard from a browser: the hosted Connect's origin and the desktop app's origin ([14 §2](14-security.md#origin)). The start fails without it, and also fails without `PH_REACTOR_DATABASE_URL` or `DATABASE_URL` (`hosts/switchboard/plugins/hosted-guard.js`). `ISSUEYARD_DEV=1` opts out of that guard in development.
7. Start the Switchboard and wait for `/ready`. Start Connect with `ISSUEYARD_HOME_URL` and `PH_CONNECT_CONFIG_JSON`.
8. Open the hosted Connect, sign in with an allowlisted address and create a workspace, or connect a desktop with **Connect to a home Switchboard** and that URL ([04](04-identity-and-access.md#first-run)).
9. Schedule the backups of [Backup and restore](#backup-and-restore) and wire the alerts of [Monitoring](#monitoring).

A person who already has a solo workspace on a desktop keeps it by moving it ([Move a workspace to a cloud home](#move-a-workspace-to-a-cloud-home)).

The commands below ran on 2026-12-06 against the local stand-in of `deploy/rehearsal/README.md`, from the repository root, except the bot sign-in, which ran with a stub browser that approved the CLI's key on the Renown double (a person does the same on the real console page). A real deployment is still unverified (B2 to B5, [roadmap](../roadmap.md#what-the-product-owner-provides)).

```sh
cp deploy/.env.example deploy/.env           # fill in every blank
docker compose --env-file deploy/.env -f deploy/compose.yaml build switchboard connect
docker compose --env-file deploy/.env -f deploy/compose.yaml up -d postgres caddy
# bot sign-in on a workstation (`ph login --renown-url <the fleet's Renown>`), then into the volume:
docker run --rm -v issueyard_switchboard-data:/data -v "$PWD/.ph:/src:ro" alpine sh -c   'mkdir -p /data/.ph && cp /src/.keypair.json /src/.renown.json /data/.ph/ && chown -R 1000:1000 /data/.ph && chmod 600 /data/.ph/.keypair.json /data/.ph/.renown.json'
docker compose --env-file deploy/.env -f deploy/compose.yaml --profile backup --profile monitoring up -d
curl -sf https://home.<domain>/ready
```

With no public domain, Caddy signs with its own CA. Its root certificate can't be read by the image's user from the Caddy volume, so copy it out and set `CADDY_ROOT_CERT` in `deploy/.env` to the file, which the Switchboard container mounts; a deployment with a public domain needs none of this. `/ready` took 108 to 131 s after a start on a loaded machine. `deploy/rehearsal/RESULTS.md` has every result and `deploy/rehearsal/README.md` the backup and restore commands.

### Environment per shape

Every variable the product reads or relies on. "Unset" means the variable must not be set. Desktop values are set by the host file or by the bootstrap plugin, never by the user. The security settings repeat [14 §3](14-security.md#3-settings-per-shape), which is normative for them.

| Variable | Desktop | Hosted | Note |
|---|---|---|---|
| `PH_USER_DATA_DIR` | The user's profile folder, set by the shell | `/data`, a volume | Root of `.ph` |
| Port | `runner.port` with `strictPort`; `ISSUEYARD_SWITCHBOARD_PORT` overrides | `runner.port` in the host file | `PORT` never applies under `ph run` |
| Bind address | `config.switchboard.server.host: "127.0.0.1"` | All interfaces, inside the container, behind the TLS terminator | Host file, not a variable |
| `PUBLIC_URL` | Unset | The Switchboard's public origin | Webhook URLs and file links ([08](08-github-sync.md)) |
| `PH_SWITCHBOARD_PUBLIC_URL` | Unset; the bootstrap plugin sets the value it stands for, the attachment service URL, to `http://127.0.0.1:<port>`, so attachment URLs use the address the Switchboard binds and the origin Connect is allowed to call | The Switchboard's public origin | Attachment service URLs |
| `BASE_PATH` | Unset | Unset | `/` |
| `LOG_LEVEL` | `info` | `info` | Never `debug` by default ([17](17-engineering-conventions.md#logging)) |
| `PH_REACTOR_DATABASE_URL` | Unset; the host file names `${userData}/.ph/reactor-storage` | Postgres URL, required | Without it, documents stay in a PGlite folder inside the container |
| `DATABASE_URL` | Unset (`.ph/read-storage`) | Postgres URL, required | Read model and private tables |
| `AUTH_ENABLED` | `true` | `true` | |
| `RESOLVE_CALLER_IDENTITY` | `true` | `true` | |
| `DOCUMENT_PERMISSIONS_ENABLED` | `true` | `true` | |
| `DEFAULT_PROTECTION` | `false` | `false` | Each drive is protected explicitly when it is created ([14 §3](14-security.md#3-settings-per-shape)) |
| `REQUIRE_AUTHENTICATED_CALLER` | `true` | `true` | |
| `REQUIRE_AUTHENTICATED_CALLER_EXEMPT_PATHS` | `/health,/ready,/graphql/issueyard-public,/graphql/renown-read-model`, set by the host file (`auth.requireAuthenticatedCallerExemptPaths`) | `/health,/ready,/graphql/issueyard-public` | Only GraphQL paths need an entry; package routes and webhooks are outside the setting ([14 §2](14-security.md#2-network-exposure)). The read model's path is exempt on a desktop only, for Connect's credential reads ([04](04-identity-and-access.md#offline-and-credential-expiry)) |
| `ADMINS` | The address in the install record, set by the bootstrap plugin | The operators' addresses | Never the bot, never a member |
| `ATTACHMENT_READS_FOLLOW_DOCUMENT_POLICY` | `true`; unset in trusted-team mode | `true`; unset in trusted-team mode | Needs `authEnforcement`, or the Switchboard refuses to start |
| `REACTOR_DOCUMENT_DECISIONS`, `REACTOR_AUTH_ENFORCEMENT`, `REACTOR_AUTH_GROUPS`, `REACTOR_AUTH_CONDITIONS`, `CREATE_SIGNATURE_POLICY`, `REACTOR_UNSUPPORTED_STORED_DOCUMENTS` | Unset | Unset | Set in `connect.reactor` of `powerhouse.config.json`; a contradicting variable fails the start |
| `DOCUMENT_MODEL_SUBGRAPHS_ENABLED` | `false` | `false` | |
| `INSPECTION_ENABLED` | `false` | `false` | |
| `INSPECTION_ADMIN_ENABLED` | `true` | `true` | Callers in `ADMINS` only |
| `MCP_ENABLED`, `PH_WORKFLOWS_ENABLED` | Unset | Unset | Their plugins are not listed, so the variables have no effect |
| `PH_PACKAGES`, `PH_REGISTRY_URL`, `PH_REGISTRY_PACKAGES`, `DYNAMIC_MODEL_LOADING` | Unset | Unset | No package is loaded at runtime |
| `PH_ATTACHMENT_STORAGE` | Unset (file system) | `s3` | The topology layer and its replicas use the file system ([16](16-testing-and-verification.md#layers)); the S3 path is the staging run's. MinIO's images are gone from Docker Hub, so the stand-in bucket is `adobe/s3mock`, in tests only |
| `PH_ATTACHMENT_URL_SIGNING_SECRET` | Unset; the bootstrap plugin sets the secret from the keychain in the Switchboard's config | Unset | S3 presigns with the access keys and needs no signing secret |
| `PH_ATTACHMENT_S3_ENDPOINT`, `PH_ATTACHMENT_S3_REGION`, `PH_ATTACHMENT_S3_BUCKET`, `PH_ATTACHMENT_S3_ACCESS_KEY_ID`, `PH_ATTACHMENT_S3_SECRET_ACCESS_KEY` | Unset | Required | A missing value stops the start |
| `S3_ATTACHMENT_PREFIX`, `PH_ATTACHMENT_S3_FORCE_PATH_STYLE`, `PH_ATTACHMENT_S3_UPLOAD_TTL_SECONDS`, `ATTACHMENT_DOWNLOAD_TARGET_MAX_TTL_SECONDS` | Unset | Optional | Defaults `attachments`, `false`, `900`, `300` |
| `PH_PRIVACY_ENABLED`, `PH_PRIVACY_DEPLOYMENT_SECRET` | Unset; the plugin stays idle | `true`, and a secret | [14 §11](14-security.md#11-privacy-and-retention) |
| `ISSUEYARD_ALLOWED_ACCOUNTS` | Ignored; the install's one account | Comma-separated addresses; empty admits every authenticated account | P34 |
| `ISSUEYARD_ALLOWED_ORIGINS` | Ignored; the desktop Connect origin only | Comma-separated origins, required | [14 §2](14-security.md#origin) |
| `ISSUEYARD_DEV` | Unset | Unset. `1` only in development | Opts out of the hosted start guard, which refuses to start without `PH_REACTOR_DATABASE_URL`, `DATABASE_URL` and `ISSUEYARD_ALLOWED_ORIGINS` |
| `ISSUEYARD_TOKEN_KEY` | From the keychain, set by the bootstrap plugin | 32 random bytes, base64, from the secret store | Encrypts the token store |
| `ISSUEYARD_MIN_CLIENT_VERSION` | Unset (`MIN_CLIENT_VERSION` in `packages/agent-client/src/version.ts`) | Unset, or another version during a rollout | [Upgrades and version skew](#upgrades-and-version-skew) |
| `ISSUEYARD_GITHUB_CLIENT_ID`, `ISSUEYARD_GITHUB_APP_SLUG` | Unset (the config values) | The team's own app, if it has one | [08](08-github-sync.md) |
| `ISSUEYARD_GITHUB_APP_ID`, `ISSUEYARD_GITHUB_PRIVATE_KEY`, `ISSUEYARD_GITHUB_WEBHOOK_SECRET` | Never set | The team's own app | [14 §6](14-security.md#6-secrets) |
| `ISSUEYARD_GITHUB_HOSTS` | Unset (`github.com`) | Unset, or the allowlisted Enterprise hosts | [14 §7](14-security.md#7-github-integration-hardening) |
| `OTEL_*`, `PYROSCOPE_*` | Unset | Optional, set in the shell and not in `.env` | [Monitoring](#monitoring) |
| `SENTRY_*` | Unset | Unset by default. An operator who sets `SENTRY_DSN` sends their own Switchboard's errors to their own Sentry; nothing goes to us, so D27 holds | [Monitoring](#monitoring) |
| `ISSUEYARD_CONNECT_URL` | Unset | The public origin of the hosted Connect | Links from GitHub to an attachment's issue ([08](08-github-sync.md#body-rendering)); unset means no link |
| `ISSUEYARD_HOME_URL` (Connect image) | No Connect image | The Switchboard's public origin | [The hosted images](#the-hosted-images) |
| `ISSUEYARD_HOME_APP_KEY` | Unset | Optional public bot app key for pinning the home on Connect and during backup verification | [Hosted recovery](../../deploy/backup/README.md) |
| `PH_CONNECT_CONFIG_JSON` (Connect image) | No Connect image | `connect.renown` and other per-deployment Connect values | A whole `powerhouse.config.json`, with the `connect` wrapper |
| `TAURI_SIGNING_PRIVATE_KEY`, `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | GitHub secrets, read by the release workflow's build jobs | None | [14 §12](14-security.md#12-supply-chain-and-release) |

## Backup and restore

| What | How | Loss tolerated |
|---|---|---|
| Owner reactor store | Database backup (Postgres `pg_dump` or snapshot) every hour, kept 30 days. It holds every document, the account documents of the home drives included | One hour of operations; Connects and replicas re-send what they hold, so in practice less |
| Owner read model | Same backup; every table is rebuildable from the reactor store except `notifications`, `agent_calls`, `agent_external_refs`, `invites`, `devices`, `attachment_links` and the token store ([03](03-domain-model.md#switchboard-private-tables)) | None for the non-rebuildable tables beyond the backup interval |
| Attachment bytes | S3 versioning and replication | None |
| Bot identity | `/data/.ph/.keypair.json` and `/data/.ph/.renown.json`, copied to the deployment's secret store when created and at each renewal | None. A lost keypair costs a `SET_SWITCHBOARD` per workspace ([A lost or changed key](#a-lost-or-changed-key)) |
| Environment secrets | `ISSUEYARD_TOKEN_KEY`, the GitHub App private key, the webhook secret and the privacy secret, in the secret store | None. Without the token key, every GitHub connection is connected again |
| Desktop owned workspaces | **Back up now** under Account settings → Backup & restore, which copies the data folder, the host keypair and its credential included, into a folder the owner picks, and **Restore** on the same page puts one back, from the list of backups the desktop knows or from a folder the owner picks ([Desktop backup](#desktop-backup)). The user's own machine backup of the user data dir also works. **Back up now** leaves out the two per-install secrets | Everything since the last backup: a desktop that owns workspaces and dies loses what no backup, Connect or replica holds. A restore on another computer, or into another folder, makes new secrets, so each GitHub connection is connected again |
| Replicas | Nothing; a replica rebuilds from its owner | None |

Restore: restore both databases from the same point in time and the bot identity files into the volume, start the Switchboard, check that `serverInfo.appKey` is the key the workspaces name, run the index rebuild ([02](02-architecture.md#side-effects)), then let Connects and replicas push the operations they hold that the owner lost; those arrive like any sync. Operations the owner had acknowledged but lost can't be told apart from new ones, which is why the two databases are restored together and the interval is short.

The restore drill runs before each hosted release, from M9, and includes the keys: one run restores the identity files and expects every job to resume, and one run starts with a new keypair and expects every workspace to stay idle until an owner confirms the new key.

### Desktop backup

A desktop is the only copy of the workspaces it owns until they move to a cloud home, so its owner can back it up by hand. It is a safety copy, made when the owner asks, and the owner restores it from the same page. Restoring by hand is the fallback.

**Who.** The install owner: the address in the install record, which is the desktop's only admin and the owner of the workspaces it creates. Account settings → Backup & restore shows the backup only in the desktop app, which a page knows from the shell's bridge, `window.phDesktop`, together with a default drive on loopback, and only to an owner of the open workspace. A browser, a hosted Connect and a headless `ph run desktop` show nothing. The two routes, `GET` and `POST /api/issueyard/bootstrap/backup`, exist only where the bootstrap plugin ran (`ISSUEYARD_DESKTOP=1`), as the claim route does, and answer only the install owner from the Connect origin. Without a token the answer is 401 `UNAUTHENTICATED`, for another address 403 `NOT_OWNER`, and for another origin 403 `ORIGIN_NOT_ALLOWED`.

**What a backup holds.** Paths are relative to `${userData}/.ph`.

| Item | In the backup | Why |
|---|---|---|
| `reactor-storage` and `read-storage` | Yes, both from one point in time | Every document, and the read model's tables that can't be rebuilt: notifications, agent calls, external refs, invites, devices, attachment links and the encrypted GitHub tokens ([03](03-domain-model.md#switchboard-private-tables)) |
| `attachments` | Yes | The bytes the documents reference. On a desktop nothing else holds them |
| `.keypair.json` and `.renown.json` | Yes | The bot's identity. Without it every workspace stays idle until an owner confirms a new key, and as built a new key works only on the same wallet ([A lost or changed key](#a-lost-or-changed-key)). It makes the backup as secret as the data folder: the backup's folders are mode `0700` and its files `0600`, and the page says to keep it private |
| `issueyard/install.json`, `issueyard/version.json` and `issueyard/kept-credentials.json` | Yes | The admin, the release that last opened the stores, and the credentials the read model verifies offline |
| `issueyard/secrets.json`, or the two keychain items | No | The token-store key and the attachment signing secret. A backup goes to the places a person chooses, synced folders among them, and with the key left out a lost backup doesn't give away the GitHub tokens it holds. The keychain items belong to the data folder's path, so a restore into the same folder on the same computer finds them and GitHub keeps working. Elsewhere they are cheap to replace: the first start makes new ones, links signed with the old secret stop working, and each GitHub connection shows **Reconnect needed** until it is connected again ([08](08-github-sync.md#authentication)) |
| `issueyard/previous`, `run`, `logs`, lock files, `.partial` folders, the backup's own records and anything else | No | Copies, records of one run, or files a start makes again. The backup lists what it copies, so nothing that isn't in this table goes in it |

**Where it goes.** To a folder the owner picks with the system's folder dialog, each time. The backup is a new folder in it, `issueyard-backup-<yyyymmdd>-<hhmmss>` in UTC, that holds `.ph` (the items above at the same paths), `backup.json` (the format version, the release that made it, the release that last opened the stores, the time, the size and the list of items) and `RESTORE.txt` (how to restore it in the app, and the steps under **Restore by hand**). It is a folder, not an archive, so a restore is a copy and needs no tool on any OS. The route refuses, with 400 `BACKUP_DESTINATION_INVALID` and the reason, a folder that isn't an absolute path to an existing folder, that the Switchboard can't write, that is inside `${userData}/.ph` (a copy there dies with the data folder and would be copied into the next backup), or whose disk has less free space than the items plus 10%. Another disk or a synced folder is the point, and the page says so. When the route accepts a folder it adds it to `issueyard/backup-places.json`, the folders the desktop has backed up into, so that About can list the backups in them.

**How the copy is consistent.** The stores are PGlite data folders. A copy of an open store is consistent only if nothing writes to it while the copy runs, and Powerhouse gives no handle that pauses the read-model store: the Switchboard opens it inside reactor-api, and several clients share it. So the copy is made with both stores closed, at the same point of a start as the pre-update copy:

1. The owner presses **Back up now**, confirms, and picks a folder. Connect sends it to `POST /api/issueyard/bootstrap/backup`, which checks it and writes the request, `${userData}/.ph/issueyard/backup-request.json`.
2. Connect asks the shell to restart the stack (`restartStack` on the bridge). The shell stops it as it does at quit, so the Switchboard closes both stores and PGlite checkpoints them, and the window shows the loading page.
3. The shell starts the stack. In `transformServerOptions`, before any store opens and before the pre-update copy, the bootstrap plugin reads the request and deletes it, so a start makes one attempt. It copies the items into `<name>.partial` in the chosen folder, checks that every copied file has its source's size, and renames the folder. It writes the outcome to `issueyard/last-backup.json` and logs `backup_made`, or on a failure records the reason and logs `backup_failed`. A failed backup never stops the start.
4. When the stack is ready, the shell opens Account settings → Backup & restore again, which shows when the last backup ran, its folder and size, or why it failed.

The backup only reads the data folder. Its writes go to the chosen folder and to the request and outcome records. While the stack restarts, sync and agents pause, and the confirmation says so. A start that is killed during the copy leaves the `.partial` folder and no outcome, and the owner backs up again.

**Restore from a backup.** The owner restores a backup from the same Backup group. `GET` and `POST /api/issueyard/bootstrap/restore` follow the backup routes' rules: they exist only where the bootstrap plugin ran, and answer only the install owner from the Connect origin, with the same 401 and 403 answers.

1. The owner picks a backup in one of two ways. The Backup group lists the backups the desktop knows, newest first, each with its time, release and size and a **Restore** button. **Restore from a folder…** opens the folder dialog for a backup elsewhere, such as one moved to another disk or copied from another computer; the owner picks the backup's folder, the one that holds `backup.json`. Either way Connect sends the folder to the route with `check: true`. The route checks it as the table below says and answers what it holds: when it was made, by which release, its size, and whether its signing key is this desktop's. It writes nothing.
2. The dialog shows the backup's time and size and says what happens: what was made since then is no longer on this computer, the current data is kept in a folder next to `.ph`, and sync and agents pause while the app restarts. For a backup with another signing key it also says that the bot's key becomes the backup's, that Issueyard must not run again on the computer the backup came from, and that each GitHub connection shows **Reconnect needed**. **Restore and restart** sends the folder again without `check`. The route checks it again and writes `${userData}/.ph/issueyard/restore-request.json`.
3. Connect asks the shell to restart the stack, as for a backup, with the window to come back through the first run, `/onboarding?next=<About>`. Connect in the window holds no copy of the documents to discard ([What the window shows](#desktop-backup)).
4. At the next start the bootstrap plugin restores when the runner loads it, before the Switchboard starts. The Switchboard reads the host keypair before any plugin hook runs, so this is the only point at which the restored key is the key the Switchboard signs with. It is also before any store opens, and before a requested backup and the pre-update copy.
5. The window comes back through the first run, which lists the account's drive and the workspace's again from the restored Switchboard, and opens About. About shows when the restore ran, which backup it put back and where the data from before went, or why it failed and that the app started on the data it had.

**The backups About lists.** `GET /api/issueyard/bootstrap/restore` answers them in `backups`. It looks in each folder of `issueyard/backup-places.json`, in the folder of the last backup that `issueyard/last-backup.json` names (a backup made before the places file existed), and in the data folder, which holds the pre-restore folders. A backup is any folder directly inside one of these that holds a `backup.json` from Issueyard, whatever its name, and not a `.partial` copy. A place that no longer exists, such as a disk that isn't plugged in, lists nothing and stays in the file. A backup that is moved or renamed to another folder drops out of the list, and **Restore from a folder…** finds it. For each backup the route reads `backup.json` and runs the checks of the table below that don't read the whole copy: the format, the required items, the release and the owner. A backup that fails one shows the reason and no **Restore** button. The size count and the free space are checked when the owner presses **Restore**, as for a folder they pick. A pre-restore folder shows as the data from before the restore at its time.

**What a restore checks.** The route checks the folder before it writes the request, and the start checks it again, because the folder can change in between. Both checks give the same answer. Each refusal is a 400 with its code and a sentence:

| Code | When |
|---|---|
| `BACKUP_NOT_FOUND` | The path is not an absolute path to a folder, or the folder has no readable `backup.json` from Issueyard |
| `BACKUP_FORMAT_UNKNOWN` | `backup.json`'s `format` is not one this release reads (1) |
| `BACKUP_INCOMPLETE` | Its `.ph` lacks the reactor store, the read-model store, the host keypair or the install record, or an item `backup.json` lists, or its files don't add up to the count and size `backup.json` records, as in a synced folder that hasn't finished downloading |
| `BACKUP_TOO_NEW` | Its `storesVersion`, else its `version`, is newer than the running release, which can't open stores a newer release migrated. That release or a newer one restores it |
| `BACKUP_OTHER_OWNER` | Its install record names another address than this install's owner |
| `RESTORE_NO_SPACE` | The data folder's disk has less free space than the backup plus 10% |

**How the swap keeps the data.** A restore deletes and overwrites nothing of the live data. Each item it replaces moves, by a rename, into `issueyard-before-restore-<yyyymmdd>-<hhmmss>` (UTC) in the data folder, next to `.ph`. A rename is atomic only on one disk, so the plugin first copies the backup's items into `issueyard-restore-<time>.partial` in the data folder, checks every file's size against the backup, and drops `.partial` with a rename. Then it writes a journal, `issueyard/restore-journal.json`, that names the two folders and the items `.ph` holds, and moves the items in two phases. It records each phase in the journal when the phase is done:

1. Aside: each item of the backup list, and the pre-update copy `issueyard/previous`, moves from `.ph` into the pre-restore folder.
2. In: each item of the copy moves into `.ph`.

The journal's own writes are renames too. A start repeats only the renames that haven't happened, so when a start is killed at any point, the next start finishes the restore before any store opens. When a step fails (the disk is gone, the system refuses a rename), the journal turns to undo: the restored items move back into the copy, each item moves back from the pre-restore folder, and the start goes on with the data it had. The plugin records the outcome in `issueyard/last-restore.json`, logs `restore_made` or `restore_failed` with the reason, and deletes the journal, the request and the copy. When the undo fails too, the start stops and logs `RESTORE_INCOMPLETE` rather than open the stores on a mix, and the next start tries the undo again.

The pre-restore folder holds the replaced items at their `.ph` paths, with a `backup.json` and a `RESTORE.txt`, so it is a backup: About lists it, and the owner undoes a restore by restoring it. The rest of `.ph` stays where it is: logs, run records, the backup and restore records and `secrets.json`. The pre-update copy moves with the stores it copies, so the restored stores start without one, and [Upgrades and version skew](#upgrades-and-version-skew) makes a new one when the backup comes from an older release. The app never deletes a pre-restore folder; the owner deletes it once the restored app works.

**Another computer, folder or owner.** A backup holds the install record, the host keypair and its credential, and not the keychain items. The restore follows from that:

- **The owner stays.** A backup whose install record names another address is refused. Restored, that record would make its address the desktop's only admin: the person who restored it would lose the admin role on the desktop they use, and with it the way to undo the restore in the app. Moving a desktop to another person is rare, and it stays a restore by hand, done by that person.
- **The key is the backup's.** The documents in a backup name its key as their Switchboard's (`appKey`), so the restore puts the backup's keypair and credential in place, also when they differ from this desktop's, as with a backup of the same owner from another computer or another data folder. The dialog warns before the restart, because two desktops with one key sign as one bot.
- **The keychain items stay this folder's.** They belong to the data folder's path, so a restore never changes them. A backup this desktop made reads its GitHub tokens with them. A backup from another computer or folder holds tokens encrypted with another key, and each GitHub connection shows **Reconnect needed** until it is connected again ([08](08-github-sync.md#authentication)).

**What the window shows.** Connect in the window keeps no copy of the documents: it reads and writes through the local Switchboard ([02](02-architecture.md#read-path)). Nothing in the window can send what was made after the backup back to the restored Switchboard, so the restore stands, and the window shows what the restored Switchboard holds once the first run lists the drives again. What was made after the backup is in the pre-restore folder. A Connect that keeps its own copy in a browser reactor would send that copy back within seconds and undo the restore; such a window deletes its stores (its PGlite databases, not the Renown keys) once the shell takes the restart, as its own **Clear storage** does.

**Restore by hand.** The fallback, for a desktop that doesn't start or a backup of another person's desktop:

1. Quit Issueyard from the tray menu. Closing the window keeps it running.
2. In the data folder that About shows, rename `.ph` to `.ph-before-restore`. Keep it until the restored app works.
3. Copy the backup's `.ph` folder into the data folder. It is hidden on macOS and Linux, so use a terminal: `cp -Rp "<backup>/.ph" "<data folder>/"`. On Windows: `robocopy "<backup>\.ph" "<data folder>\.ph" /E`.
4. Start the release that `backup.json` names, or a newer one. A newer release migrates the stores and keeps the pre-update copy, as [Upgrades and version skew](#upgrades-and-version-skew) says.
5. On the same computer and in the same folder, the start finds the keychain items and GitHub keeps working. Anywhere else it makes new secrets: connect each GitHub connection again in the workspace's GitHub settings.
6. Connects and replicas that hold newer operations send them, as after a hosted restore.

The same steps move a desktop to another computer, and the bot's key moves with it. Start only one desktop from one backup: two would sign as one bot.

## Upgrades and version skew

- **One fleet, one version.** The hosted Switchboard, its Connect build and the desktop app are released together; a release's minimum compatible client version is `MIN_CLIENT_VERSION` in `packages/agent-client/src/version.ts`. It is raised by hand, only in a release that breaks older clients ([release](../operations/release.md#the-minimum-client-version)), so a release that doesn't raise it refuses no one; `ISSUEYARD_MIN_CLIENT_VERSION` overrides it. The owner's index subgraph exposes `serverInfo { version, minimumClientVersion }`; Connect and the bridge compare on start and show "Update required" when below it.
- **The owner refuses old clients itself.** A client that skips the check still can't write through our API. Connect, the bridge and `@issueyard/agent-client` send their version in the `X-Issueyard-Client-Version` header. The index subgraph compares it with the server's minimum (`MIN_CLIENT_VERSION`, or `ISSUEYARD_MIN_CLIENT_VERSION` when set) and refuses every mutation from an older or unlabelled client with `CLIENT_TOO_OLD`; queries still answer, so the client can show "Update required" with real data behind it ([18](18-index-api.md#errors)). The GitHub and pairing routes apply the same check. The MCP route applies it to the clients that send the header, which are ours; a third-party MCP client reads the tool schemas from the server it calls, so it has no version to fall behind. The reactor's own sync endpoint is not ours to gate, which is why the next rule exists.
- **Document models.** A model change ships as an `upgrades/` transition ([02](02-architecture.md#versioning)). The owner upgrades a workspace's documents of a model to the model's latest version in `MODEL_RELEASES` (`subgraphs/issueyard/upgrade-gate.ts`), which names the first client release that reads each version, only when every device of the workspace's members that is not revoked in the owner's `devices` table ([03](03-domain-model.md#switchboard-private-tables)) reports a `client_version` at or above that release. It runs a pass over every workspace it owns at its start, and again after each `registerDevice`, `revokeDevice` and roster change, so the upgrade applies as soon as the last lagging device starts on the new version, is signed out, or leaves with its member. A pass reads each workspace once for every model, after any pass in flight for it. It logs a document it can't upgrade and goes on, and stops before the next document once the workspace is being moved. Work it couldn't finish (a failed document, a workspace being moved, a list of workspaces it couldn't read) is tried again after 30 seconds, then at doubling waits of up to five minutes, until none is left; a model that waits for a device isn't, because the events above start its pass. Once a workspace has no document below its latest version and no member's device that could write one, later passes skip it without reading it, until a device registers below the newest release or its rosters change. Before M8 a desktop has no other device, so the condition holds and the upgrade runs at the first start of the new version. Each device reports its version at every start through `registerDevice` ([04](04-identity-and-access.md#devices)). A device that lags is named in Settings → Workspace → General, with its member and the version it reported, and an admin can force the upgrade with **Upgrade anyway** ([18](18-index-api.md#administrative-mutations) `forceUpgrade`), which leaves that device refusing the documents until it updates. Documents that wait with no lagging device, such as ones whose upgrade failed, show there too, with **Upgrade now**. Forcing is refused while the workspace is being moved. New documents are created at the latest version even before the upgrade runs: the release that ships a new version raises `MIN_CLIENT_VERSION` to the first release that reads it (Issue v2 and 1.0.12), so a client that couldn't read a new document can't write through our API, and every client that can write reads both versions. Writers keep accepting the old version for documents that wait, such as an issue an admin hasn't forced. Issue v2 is the first model version that ships with this job (15-10, M9). A client that lacks a model's upgrade transition fails loudly rather than diverging: a Switchboard dead-letters the upgrade operation ("Missing upgrade transition for <type>: v1 to v2"), and a reactor over a store that holds the new version reads the snapshot but rejects writes with `JobFailedError`. `unsupportedStoredDocuments` stays `refuse` on desktops, but it governs documents of a newer protocol version, not model versions. A browser-only Connect is not a device: it loads the Connect build that ships with the owner.
- **Powerhouse upgrades.** Moving off `6.3.0-dev.17` is its own release: run the suites that encode the spike findings ([16 "Spikes"](16-testing-and-verification.md#spikes)), then update every host together ([13](13-open-questions.md#powerhouse-behavior-to-verify)).
- **Processor changes.** A processor with a new table shape bumps its namespace version; the old tables are dropped after the rebuild completes ([02](02-architecture.md#side-effects)).
- **Desktop updates.** The Tauri updater checks the release feed 20 s after start and then every 5 minutes. The round update button at the end of the sidebar's Settings row, and **Check for updates** on Account → About, check it at once and say when the feed can't be reached. While nothing newer is known, both say "You have the latest version." only after a check reached the feed and found nothing newer; before the first check, or after one that failed, they ask the person to check instead. They never describe the schedule. A newer version shows on that button as a download icon with a dot; hovering or focusing it shows the version and its release notes, the feed's `notes`. Nothing downloads until the person clicks the button or **Update and restart**. The button then shows the download's progress as a ring, and the app installs the update and restarts. Updates are signed ([14 §12](14-security.md#12-supply-chain-and-release)). The window runs no service worker: Connect's offline worker is off in the `desktop` host, because the window loads Connect from the stack on the same computer, and a worker would serve its cached build after an update. The Switchboard inside the app migrates its stores on first start of a new version and keeps a copy of the previous stores until the next successful start. The bootstrap plugin does the copy before any store opens: when `${userData}/.ph/issueyard/version.json` has no `version` on a store that holds data, or a `version` other than the running release, it copies `${userData}/.ph/reactor-storage` and `read-storage` to `${userData}/.ph/issueyard/previous/<fromVersion>/`, through a `.partial` folder renamed when complete, and records `pendingUpgrade`. An empty store folder counts as no data, so a fresh install copies nothing. At `onDrivesReady` it sets `version` and `lastGoodVersion` to the running release. At the next start after a successful one on that release it deletes the copy. If an older release starts again before the new one reached ready, the copy and `pendingUpgrade` stay, and the start logs `upgrade_abandoned`. A copy finished by an earlier start isn't made again, and attachments aren't copied: they are content-addressed and never migrated. The release feed is this repository's latest GitHub release, which `updates.github` in `app.json` names: the app asks for `releases/latest/download/latest-<os>-<arch>.json` ([Releasing the desktop app](#releasing-the-desktop-app)). The OS signing certificates are deferred until publish ([13](13-open-questions.md#prerequisites)).

### Releasing the desktop app

The steps and the GitHub secrets are in [release](../operations/release.md). The design:

1. A person runs `.github/workflows/desktop-release.yml` on the default branch with `publish` on. The workflow refuses any other branch then. Without `publish` it builds any branch, uploads the installers as run artifacts, and skips step 4.
2. The version is the patch after the highest published `vX.Y.Z` release, or the root `package.json` version when that is higher; the first release is `1.0.0`. Raising that version with `node scripts/stamp-version.ts <version>`, which writes the root `package.json` and `CLIENT_VERSION` together, is how a minor or major release is cut.
3. Each build job writes that version with `scripts/stamp-version.ts` into the root `package.json`, which the installers, the feed, `serverInfo.version` and the bootstrap plugin's `version.json` all read, and into `CLIENT_VERSION`, which Connect and the agent bridge send in `X-Issueyard-Client-Version` ([Upgrades and version skew](#upgrades-and-version-skew)), and runs the three builds of [Installables](#installables) with the updater key. The desktop runner signs each installer for the updater and writes `bundle/release/`: the installers and `latest-<os>-<arch>.json`, whose addresses point at `https://github.com/<repository>/releases/download/v<version>/`.
4. After the three builds pass, the publish job writes the release notes into each feed's `notes`: the titles of the pull requests merged since the previous release, as GitHub generates them for the release itself, one `- <title>` line each. It then creates the release `v<version>`, not a draft, tagged at the built commit, with every file of the three `bundle/release/` folders. A failed build publishes nothing and claims no version.
5. Installed apps find it at their next check, 20 s after start or every 5 minutes.

## Monitoring

| Signal | Source | Alert |
|---|---|---|
| Liveness and readiness | `/health`, `/ready` | Ready not `200` for 2 minutes |
| Processor state | The inspection API; each processor's last error in its own table | Any processor errored, or `issue-index` more than 60 s behind the newest operation |
| Sync | Dead letters per remote; documents in `ERROR` | A dead letter older than 1 hour ([14 §10](14-security.md#10-sync-safety)) |
| GitHub | `project.syncStatus`, rate-limit pauses, token refresh failures | A repository in error for 30 minutes; any `Reconnect needed` |
| Agents | `agent_calls` rate and error rate per key | Denied rate above 20% for a key |
| Bot credential | The expiry in `/data/.ph/.renown.json`, reported as a metric | 14 days before expiry; again at 3 days |
| Bot key | `serverInfo.appKey` against the workspaces this Switchboard holds | A workspace whose `switchboard.appKey` is not this key and that has no `workspace_moves` row |
| Clients | `CLIENT_TOO_OLD` answers; devices below the minimum in `devices` | A device below the minimum for 14 days |
| Sync volume | Operations each signer syncs, per workspace ([14 §10](14-security.md#10-sync-safety)) | A signer over 600 a minute or 20,000 a day |
| Resources | Database size, attachment storage, index query latency p95 (`index_query_latency`) | Index query p95 above the [06](06-views-and-navigation.md#performance-budgets) budget for 10 minutes |

As built, `deploy/monitoring/check.sh` evaluates these rules every 30 s and posts each alert to `ALERT_WEBHOOK_URL` ([`deploy/monitoring/README.md`](../../deploy/monitoring/README.md)). The "processor behind" alert covers every processor, not only `issue-index`. The device alert approximates a device's age by its registration time. The product keeps no per-signer sync counter, so the script derives the sync volume itself. The index subgraph times each `listIssues`, `issueGroups` and `searchIssues` call and writes, once a minute, each query's p95 for every finished minute into `index_query_latency` (read model, kept 24 hours); the alert fires when at least 10 of the last 11 finished minutes had calls of a query and its p95 was over the 06 budget in every one (100 ms, `searchIssues` 50 ms, degraded search 300 ms).

Logs are structured JSON with the fields in [17](17-engineering-conventions.md#logging); they never contain tokens, operation inputs or Markdown. The desktop writes logs under `${userData}/.ph/logs/`, 7 days, and Settings → About has "Export diagnostics", which strips identifiers.

## Operator procedures

- **Rotate** the GitHub App private key or the webhook secret: set the new value, restart, then revoke the old one at GitHub. A new `ISSUEYARD_TOKEN_KEY` makes every stored GitHub token unreadable, so every connection is connected again; change it only after a suspected leak.
- **Renew the bot's credential**, or replace a lost key: [Bot identity](#bot-identity).
- **Retry an errored processor** and **rebuild the index**: through the inspection admin API, for callers in `ADMINS`. On a desktop that is the local user, so the UI's Retry and Rebuild index work; on a hosted Switchboard it is the operators.
- **Clear a dead letter**: the `clearDeadLetter` mutation ([14 §10](14-security.md#10-sync-safety)).
- **Admit a person**: add their address to `ISSUEYARD_ALLOWED_ACCOUNTS` and restart. Removing an address stops new accounts and workspaces for it and removes nothing that exists.
- **Erase**: the privacy plugin's access and erasure requests; attachment bytes referenced only by the purged documents go with them.
- **Decommission a device**: Sign out device on the home ([04](04-identity-and-access.md#devices)).
- **Receive a workspace from a desktop**: the next section.

## Move a workspace to a cloud home

The user-facing flow is in [04](04-identity-and-access.md#moving-a-workspace-to-a-cloud-home), and what each Switchboard does is in [02](02-architecture.md#moving-a-workspace-to-a-cloud-home). This is what the operator of the cloud home does and checks. The move is one way (P35), and it arrives in M8.

Before the move:

1. The cloud home runs the same release as the desktop. `serverInfo.version` on both is equal.
2. The owner's address is in `ISSUEYARD_ALLOWED_ACCOUNTS`, and the account's home is this Switchboard ([04](04-identity-and-access.md#changing-home)).
3. The workspace's slug is free on this Switchboard. A taken slug is changed on the desktop first (`setWorkspaceSlug`).
4. The databases and the bucket have room for the workspace: the desktop's Settings → About shows its size.
5. The team's GitHub App is configured if the workspace has synced repositories, so they can be connected again right after.

During the move, which the owner starts from the desktop:

6. Connect calls `moveWorkspace` with phase `PREPARE` on the **cloud home**. The cloud Switchboard reserves the slug and returns its identity (app key, address, URL).
7. Connect calls `moveWorkspace` with phase `FREEZE` on the **desktop**. The desktop's bot stops its authoritative jobs for the workspace.
8. The drives replicate to the cloud, the move job copies the attachment bytes and the tables that can't be rebuilt, and the operator sees the progress in the logs (`component: move`) and in `MoveStatus.pendingOperations`. The desktop's Switchboard carries the drives: it pushes each one to this Switchboard with the bearer token of the account it is signed in as, the owner's. Before this step the operator admits the owner's address with WRITE on each drive's id in the cloud's permission tables and protects those ids. The desktop's bind address never changes.
9. The owner signs `SET_SWITCHBOARD` on the workspace document, naming the cloud Switchboard, and the desktop's bot adds the cloud's address to the bots roster and to each roster's own policy. No other document changes.
10. Connect calls `moveWorkspace` with phase `FINALIZE` on the **cloud home**. The cloud Switchboard rebuilds its private tables from the documents and takes ownership. The operator checks that the document and operation counts in the log equal the desktop's, and that the next issue gets the next number.

After the move:

11. The owner connects GitHub again and pairs agents again. Repositories show "Needs a connection" until then.
12. The operator confirms the workspace is in the next hourly backup.
13. The desktop keeps a replica. Its old stores are no longer the only copy.

If something fails before step 9, the owner cancels in the dialog, or the operator calls `moveWorkspace` with phase `CANCEL` on the cloud home: the cloud deletes its copy and releases the slug, and the desktop resumes its jobs. After step 9 the cloud owns the workspace: `CANCEL` answers `MOVE_FINAL`, and step 10 is retried until it succeeds.

## Acceptance criteria

1. [M8][staging] The hosted Switchboard image starts with exactly the hosted column of the [environment table](#environment-per-shape) set, serves `/ready` within 60 s, and `ph run switchboard --explain drives` matches the drives the host file declares. With one required variable removed, the start fails and names it.
2. [M0] A fresh desktop install binds only `127.0.0.1` on the pinned port, creates its stores under the user data dir, and creates its two secrets: in the keychain, or in the fallback file on a machine with none, which is what a Linux CI runner tests. From M3, when github-sync adds the token store, that store is unreadable without the token-store key.
3. [M0] After the first sign-in, the install record names the signed-in address, that address is the Switchboard's only admin, and a claim with another address answers `INSTALL_CLAIMED`. A second start sets the same admin without a claim.
4. [M0] With the pinned port taken by another program, the desktop Switchboard doesn't start on another port, and the start fails with an error that names the port. The installed app's loading page shows the same message; the release checklist checks that by hand from M7.
5. [M8] The Connect image started with `PH_CONNECT_CONFIG_JSON` and `ISSUEYARD_HOME_URL` serves a built config that carries the merged values and a `home.json` with that URL. The desktop build contains no `home.json`.
6. [M8][staging] A hosted Switchboard whose `ISSUEYARD_ALLOWED_ACCOUNTS` lists one address refuses `createAccount` and `createWorkspace` from another, and still lets that other address accept an invite.
7. [M8][staging] Replacing the Switchboard container keeps its `serverInfo.appKey`, because the identity files are in the volume.
8. [M9][staging] Restoring the owner's two databases and its identity files from an hourly backup, then reconnecting a Connect that holds 50 newer operations, ends with those operations applied and the index rebuilt. The same restore with a new keypair leaves every workspace without numbers until an owner confirms the new key, and then assigns them.
9. [M7] A request without the version header, or with a version below the server's minimum (`MIN_CLIENT_VERSION`, or `ISSUEYARD_MIN_CLIENT_VERSION` when set), gets `CLIENT_TOO_OLD` on every mutation and on the GitHub and pairing routes. A Connect below `minimumClientVersion` shows "Update required" and makes no writes.
10. [M9] At its start, an owner upgrades a workspace's v1 issues to v2 when every registered device reads v2. While one registered device reports an older `client_version` in the owner's `devices` table, the upgrade waits and `pendingUpgrades` names the device; after the device starts on the new version, it applies without restarting the owner. An admin's `forceUpgrade` applies it past the device; a member's is refused.
11. [M9][staging] Each alert in the Monitoring table fires in a staging run that provokes its condition.
12. [M8][staging] The operator procedure of [Move a workspace to a cloud home](#move-a-workspace-to-a-cloud-home) moves a seeded workspace: counts match, the next issue is numbered by the cloud, and `CANCEL` before `SET_SWITCHBOARD` leaves the desktop as owner with every job running.
13. [M9][manual] A person who follows [Run your own home](#run-your-own-home) from a clean machine, with no help, reaches a workspace they can open from a second device.
14. [M7] Installing a release over the previous one, on a desktop that holds a seeded workspace, keeps every issue, comment and attachment, migrates the stores at the first start, and keeps a copy of the previous stores until the next successful start.
15. [M7][manual] A person installs the release on a clean Windows machine and on a clean macOS machine, signs in with a wallet, creates a workspace and an issue, and connects an agent through `issueyard-mcp`, with no help and no hosted Switchboard.
16. [M0] After the first sign-in and the claim, the desktop Switchboard's key is delegated to the signed-in address from the first-run page, with no terminal step and no restart. A document the Switchboard then writes as the bot reaches the signed-in Connect, signed by that address and the Switchboard's key. A document Connect creates reaches the Switchboard. A later first run with a valid credential starts no approval, and the delegation survives a restart.
17. [M7] A desktop install that kept its secrets in `secrets.json` keeps both secret values at its first start with a keychain: they move into the keychain and the file is deleted. A crash at any step of the move, followed by a restart, ends with the same values in the keychain, and a restart after the move reads them from there. When the keychain and the file hold different values for an item, the keychain's value is used, the conflict is logged with the item's name, and the file keeps that item. A fresh install creates its secrets in the keychain, a start with no keychain keeps using the file, and no log line holds a secret value.
18. [M7] The backup routes exist only on a desktop Switchboard and answer only the install owner from the Connect origin: no token gets `UNAUTHENTICATED`, another address `NOT_OWNER`, another origin `ORIGIN_NOT_ALLOWED`. A destination that is missing, relative, inside `${userData}/.ph`, or on a disk without room gets `BACKUP_DESTINATION_INVALID`, and no request is written.
19. [M7] Account settings → Backup & restore shows **Back up now**, the data folder and the last backup only in the desktop app and only to an owner of the open workspace. A browser Connect, a hosted Connect, an admin and a member see none of it.
20. [M7] A backup requested on a desktop data folder, then made at the next start, holds both stores, the attachments, the host keypair, its credential and the install record, and no secrets file or pre-update copy. Its stores open in PGlite with the rows of the live stores, and the files it read in the data folder are unchanged.
21. [M7] A backup that fails, because the folder was removed or its disk is full, records the reason, logs `backup_failed`, leaves no finished backup folder, and the start goes on.
22. [M7] A data folder restored from a backup by the steps of [Desktop backup](#desktop-backup) starts with the bot's key (`serverInfo.appKey`) and every document of the backup, and a GitHub connection whose token the old key encrypted shows **Reconnect needed**.
23. [M7][manual] In the installed app on macOS and on Windows, **Back up now** opens the folder dialog, restarts the stack, comes back to About, and shows the new backup; the restore steps bring the workspace back on the same machine.
24. [M7] The restore routes exist only on a desktop Switchboard and answer only the install owner from the Connect origin: no token gets `UNAUTHENTICATED`, another address `NOT_OWNER`, another origin `ORIGIN_NOT_ALLOWED`. A folder without a readable `backup.json`, with another `format`, missing an item or with files that don't match `backup.json`, with a `storesVersion` newer than the running release, of another owner's install, or too big for the data folder's disk gets `BACKUP_NOT_FOUND`, `BACKUP_FORMAT_UNKNOWN`, `BACKUP_INCOMPLETE`, `BACKUP_TOO_NEW`, `BACKUP_OTHER_OWNER` or `RESTORE_NO_SPACE`, and no request is written. A check writes no request. The route's check and the start's check refuse the same folders with the same codes.
25. [M7] Account settings → Backup & restore offers **Restore from a folder…** and the listed backups' **Restore** only where it offers **Back up now** (15-19). Before it restarts, the dialog shows the backup's time and size and says that the current data is kept; for a backup with another signing key it also says that the key changes and that GitHub is connected again. A refused folder shows the reason and restarts nothing. After a restore About shows the backup it put back and the path of the pre-restore folder, or the reason it failed.
26. [M7] A restore requested on a desktop data folder, then made at the next start, puts the backup's items in `.ph`, moves every item it replaced into the pre-restore folder unchanged, leaves the logs, run records and backup records in place, and leaves no copy or journal. The stores open with the backup's rows, and the pre-restore folder passes the restore's own check.
27. [M7] A start killed after any rename of a restore, then started again, ends with every backup item in `.ph` and every replaced item in the pre-restore folder. A restore whose step fails puts every item back where it was, records the reason, logs `restore_failed`, and the start goes on; a start killed during that undo, then started again, ends the same way.
28. [M7] A desktop restored in the app from its own backup, picked in the list of backups, with the app's window open, starts with the bot's key (`serverInfo.appKey`) and the documents of the backup, without an issue made after the backup, which is in the pre-restore folder's stores. The window comes back on About, and neither shows nor sends back that issue. An issue created after the restore takes the number after the backup's last.
29. [M7][manual] In the installed app on macOS and on Windows, **Restore from a folder…** opens the folder dialog, and **Restore** on a listed backup and on the picked folder warns, restarts the stack, and comes back to About with the restored workspace.
30. [M7] The restore status lists, newest first, every folder holding a `backup.json` from Issueyard directly inside a folder the backup route accepted, the last backup's folder or the data folder, the pre-restore folders among them, and no `.partial` copy or other folder. A listed backup of another owner, of another format, missing a required item or from a newer release shows the refusal code and reason. A place that is gone lists nothing. A backup listed in About restores through the same check and request as a folder the owner picks.

## Later

- Multi-region hosted Switchboards and read replicas.
- Zero-downtime deploys with two Switchboard processes behind one database (today: one process per workspace database).
- Automated desktop backups of owned workspaces to the account's home.
- A first-party hosted home.
- Renewing a hosted bot's credential without a browser.
