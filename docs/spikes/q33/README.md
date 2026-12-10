# Q33: desktop bootstrap

Checked on 2026-12-01 against Powerhouse `6.3.0-dev.17`, on the `desktop` host in CI mode (`tests/desktop/stack.ts`), with headless Chromium from `chrome-headless-shell` 1248 and Playwright's Chromium.

**Browser part: passed with the Renown double.** A signed-out Connect signs in through the redirect under `requireAuthenticatedCaller`, the claim with a real token makes the address the admin without a restart, and `ctx.user` on a route carries the app key. The same sign-in against the real Renown is step 1 of the [wallet checklist](../wallet-checklist.md). **Window part, 2026-12-05: mixed.** Sign-in into the Tauri window passes with the double. The installed app did not start its stack (fixed in this repository on 2026-12-08 by a vendored shell, [below](#the-installed-app-never-starts-its-stack-fails)), the staged stack lacks the OS keychain binding, and the shell can't move the Switchboard's port ([Window part](#window-part-results-of-2026-12-05)). The real-Renown run stays open ([Still open](#still-open)), so Q33 stays open in [13](../../specs/13-open-questions.md).

## Scripts

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q33), where they still live.

| Script                                                                             | Shows                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node spikes/q33/hook-experiment.ts [port]`                                        | What `transformServerOptions` may change. It writes a throwaway host, `hosts/q33-probe/host.js`, which is the desktop Switchboard member plus `observe-plugin.js`. It starts the host twice and removes the host file.                                    |
| `node spikes/q33/browser-probe.ts <url> [seconds]`                                 | What a signed-out browser sees: console lines, exceptions, failed requests, workers, and the page text.                                                                                                                                                   |
| `pnpm test:desktop`                                                                | The stack tests in `tests/desktop/stack.test.ts`, which start the stack the same way, now with the Renown double: the claim with a real token.                                                                                                            |
| `pnpm exec playwright test -c tests/e2e --project=desktop`                         | The first run in a browser: redirect sign-in through the double, the claim, the signed-in shell, a second account, the offline first run and the offline start (`tests/e2e/desktop/`).                                                                    |
| `pnpm spike:q33-route-user`                                                        | What `ctx.user` holds on a package route with `auth: "renown"`: an in-process Switchboard with auth on and a throwaway subgraph, [`route-user-subgraph.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q33/route-user-subgraph.ts).                                                                      |
| `pnpm spike:q33-second-tab`                                                        | Two Connect tabs in one browser context on the desktop stack: each tab's Web Locks, banner and the worker targets.                                                                                                                                        |
| `node spikes/q33/window-staged.ts`                                                 | Window part, item 2: what the staged stack (`hosts/desktop/tauri-shell/dist-stack/`) carries: the bootstrap plugin and the `@napi-rs/keyring` binaries.                                                                                                   |
| `node spikes/q33/window-installed.ts [--reuse-install]`                            | Window part, installed app (Windows): installs the NSIS build per user, launches the installed exe, then starts the staged stack on its own with the shell's data folder, and cleans up (uninstall, data folders, both credentials). Dev identifier only. |
| `node --import ./tests/harness/register-native-ts.mjs spikes/q33/window-signin.ts` | Window part, items 1 and 4: `ph run desktop dev` with `RENOWN_URL` at the double, WebView2 driven over its DevTools port: sign-in, claim, host-key approval, the window's origin, the keychain.                                                           |
| `node --import ./tests/harness/register-native-ts.mjs spikes/q33/window-port.ts`   | Window part, item 3: the Switchboard's port from `ISSUEYARD_SWITCHBOARD_PORT` and from `port` in `install.json`, under the shell.                                                                                                                         |
| `spikes/q33/window-lib.ts`, `window-dev.ts`                                        | Shared: the shell's per-user paths and cleanup, and the dev-window launcher with the DevTools port.                                                                                                                                                       |

## Results

### The headless stack runs a plugin file under `hosts/`: shown

`hosts/desktop/plugins/bootstrap.js`, listed as `./hosts/desktop/plugins/bootstrap.js` in the Switchboard member's `runner.plugins`, runs at every `ph run desktop` start:

```text
[switchboard:plugins] composition: 3 plugin(s) in order — issueyard-bootstrap, switchboard-attachments, switchboard-privacy
[switchboard:plugins]   • issueyard-bootstrap [dependency] (./hosts/desktop/plugins/bootstrap.js) config: {connectPort}
[switchboard:plugins] hook transformServerOptions → issueyard-bootstrap, switchboard-privacy
```

The staged desktop build is a separate question for chunk 5. `ph run desktop build` copies the stack into the shell, and the plugin imports `@napi-rs/keyring` and `zod`, which the staged `node_modules` must contain.

### `transformServerOptions` may set the admins: shown, but not through its return value

The hook returns the server options. That view holds neither the admins, the port nor the attachment signing secret. Switchboard parses its config from the environment before any plugin runs (`startSwitchboard` in `@powerhousedao/switchboard/dist/server-*.mjs`). A variable that the hook sets in `process.env` therefore never reaches the Switchboard. The hook's `ctx.config` is the parsed config object, and the server reads `ctx.config.auth` and `ctx.config.attachments` only after the hook. The bootstrap plugin writes the admins and the signing secret there. It runs with `enforce: "pre"`, so `ctx.options` is the object it is handed, and the attachment service URL goes there.

`hook-experiment.ts` reads the result back in `onHttpMounting`:

```text
## unclaimed
Q33-OBSERVE {"serverPort":17879,"authServiceAdmins":[],"authorizationAdmins":[],"sameAdminArray":true,"attachmentServiceUrl":"http://127.0.0.1:17879","signingSecretSet":true}
## claimed (a hand-written install.json)
Q33-OBSERVE {"serverPort":17879,"authServiceAdmins":["0x00000000000000000000000000000000000000aa"],"authorizationAdmins":["0x00000000000000000000000000000000000000aa"],"sameAdminArray":true,"attachmentServiceUrl":"http://127.0.0.1:17879","signingSecretSet":true}
```

The `PH_ATTACHMENT_URL_SIGNING_SECRET is not set` warning is gone from the start log.

### `transformServerOptions` may set the port: not shown

The experiment's plugin asked for port `17880` in two ways: through the options it returns, and by setting `ctx.config.server.port`. The server bound `17879` both times, and `/health` on `17880` was refused. `startSwitchboard` resolves the port before it creates the plugin host and hands `initServer` the resolved number. Neither the returned options nor `ctx.config` is read for the port afterwards.

The two ways that work are the host file's `runner.port`, which is a build constant, and an argument after the verb. `ph run desktop --switchboard-port <port> --connect-port <port>` maps those arguments onto the members' `--port` (`memberOptions` in `@powerhousedao/ph-run`). The CI helper uses them. `ISSUEYARD_SWITCHBOARD_PORT` and `port` in the install record can only reach the Switchboard through whatever starts the stack. On a desktop, that is the shell, which chunk 5 checks. Until then the plugin compares the requested port with the one the Switchboard starts on, and logs `PORT_OVERRIDE_NOT_APPLIED` at `warn` when they differ.

### Restarting the Switchboard member after the claim: no API; not needed

The compound runner (`runCompound` in `@powerhousedao/host-core`) starts its members once, in one Node process, and stops them together. It has no verb or hook that restarts one member. `ph run desktop --stop` stops the whole stack, and nothing in the headless stack starts it again.

The restart isn't needed for the admin. The auth service and the authorization service hold the same admin array (`sameAdminArray: true` above), and both read it on every request. Powerhouse's own `auth.ownerClaim` adds its owner to that array at runtime and calls it effective "at once" (`OwnerClaim` in `@powerhousedao/reactor-api`). The claim route does the same: after it writes the install record, it adds the address to `this.authorizationService.config.admins` and answers `{ restart: false }`. It answers `{ restart: true }` only if that list is missing. At the next start, the plugin sets the admin from the record. [The claim with a real token](#the-claim-with-a-real-token-shown-without-a-restart) shows the admin taking effect.

### How Connect learns the local Switchboard URL: the `$output` path, with `localhost`

The desktop Connect member's drives come from a `$map` over the Switchboard's outputs. The Connect host serves them in its runtime config at `/powerhouse.config.json`:

```json
{
  "connect": {
    "drives": {
      "defaultDrives": [
        { "url": "http://localhost:17879/d/system", "icon": null }
      ]
    }
  }
}
```

So code in Connect can read the Switchboard origin from `connect.drives.defaultDrives[0].url` in the runtime config, which follows `--switchboard-port`. A build constant can't. The origin is `http://localhost:<port>`, because `@powerhousedao/ph-run`'s switchboard runner writes `origin` as `http://localhost:${port}`. [14 §2](../../specs/14-security.md#origin) says every desktop URL uses `127.0.0.1`. The page itself is served from `http://127.0.0.1:<Connect port>`, so the `Origin` the Switchboard sees is still `127.0.0.1`. Only the URL Connect calls says `localhost`. [Below](#how-connect-code-learns-the-local-switchboard-the-runtime-config-rewritten-to-127001): the first-run page reads it with `useDefaultDrivesUrl()` and rewrites the host.

### `auth.ownerClaim` and `auth.offlineCredentials`: read from the source, not run

- `auth.ownerClaim` (default `false`): the first caller whose token verifies becomes the admin of a host that has no admins. It records the address in `${userData}/.ph/.owner.json` and reads it back at the next start. It is inert while any admin is configured, and refuses to start unless `server.host` is `127.0.0.1`, `::1` or `localhost`. It is the same idea as the bootstrap's claim, with three differences. It claims on any verified request to any path. It checks no `Origin`. It keeps its own record, not the install record. Source: `OwnerClaim`, `assertOwnerClaimBind` and `claimOwner` in `@powerhousedao/reactor-api/dist/index.mjs`.
- `auth.offlineCredentials` (default `false`): keeps each verified Renown credential in `${userData}/.ph/.credentials.json`, and uses those kept credentials while Renown can't be reached (`FileCredentialKeep`). `auth.renown.source: "kept"` verifies against the kept file only, and refuses to start without `offlineCredentials`. This is the Switchboard side of Q23. Connect's side, an enforcing Connect starting offline, is unchanged.

### What a signed-out browser shows on the desktop stack

On this build, Connect boots in under 4 seconds and stays booted. The spinner that the previous agent saw didn't reproduce at 4, 9, 20 or 30 seconds, from `http://127.0.0.1:<port>/` or `http://localhost:<port>/`. Its cause isn't known. The Connect build may have changed since, or the page may have been read during the first seconds.

What `browser-probe.ts` records at `/`:

- Connect constructs its reactor in a SharedWorker (`[reactor-worker] constructing SharedWorker ph-reactor:reactor`), and it runs in headless mode.
- The reactor starts with all four enforcement flags.
- `GET http://localhost:17879/d/system` answers `404` three times (`Drive not found` for a caller who may not read the drive), and Connect logs `Failed to add default drive … HTTP 404`.
- The page shows core's drive index: "Index of / … No drives yet." Connect core's sign-in gate, which 13 records for a Switchboard that refuses the caller, didn't appear. The desktop's Connect runs its own reactor (`worker` backend), so the Switchboard's refusal only stops the drive from attaching. Where the gate does appear wasn't checked.
- `/onboarding` showed Connect's "Page not found" in that build. It now shows our first-run page ([below](#what-a-signed-out-connect-renders-at-onboarding-our-page)).
- The processor factory is skipped: `processors are not supported on the worker reactor path yet`.

### `ctx.user` on a package route: typed

`RouteUser` in `@powerhousedao/shared` types `ctx.user` as `{ address, chainId, networkId, appKey }`. [Observed below](#ctxuser-on-a-package-route-carries-the-app-key-shown).

## Other findings on the way

- `.keypair.json` and `.renown.json` are created with the process umask (`0664` here), not `0600` as [15](../../specs/15-deployment-and-operations.md#per-install-secrets) assumed. The bootstrap plugin sets both to `0600` at every start, and the stack test checks it.
- The log line `The readable-documents read model could not start; index subgraphs serve only admins until it does: Error: No search criteria provided` is a Powerhouse bug, and it appears whether or not documents exist. `ReadableDocumentsProjection.rebuild` lists every document with `read.find({})`, and the reactor's `find` throws on an empty search. `start()` runs once and isn't retried. Until a fix, under `DOCUMENT_PERMISSIONS`, `filterFor` returns no rows for every caller who isn't an admin: `readableFilter` and `indexAccess` filter such callers to nothing. On a desktop, the only user is the admin, so M0 is unaffected. It matters for M1's index queries from non-admin callers, and for M8.
- Switchboard refuses a subgraph without entries: `PH-SG-ENTRY-INVALID at entries: A subgraph must declare at least one entry`. A description of `Query` without a query field fails `ph model check`. The `issueyard` subgraph therefore declares one object type that no field reaches, `IssueyardPlaceholder`, and still serves no GraphQL field.
- The `@napi-rs/keyring` Linux binding falls back silently to the kernel keyring when no Secret Service runs, and the kernel keyring forgets everything at reboot. The plugin pins the Secret Service, so a machine without one gets the fallback file.

## Results with a signed-in user

### Sign-in from a signed-out Connect under `requireAuthenticatedCaller`: shown

`/onboarding` renders our first-run page for a signed-out user. **Sign in with Renown** calls `useRenownAuth().login()`, which, with no wallet adapter configured, runs `openRenown()`: the page navigates to `<renown>/?app=<Connect's did>&connect=<same>&network=eip155&chain=1&returnUrl=<the page>`. The double's page returns to `returnUrl` with `?user=did:pkh:eip155:1:<address>`. Connect reads the parameter, fetches the credential from Renown's `/api/auth/credential` (from the browser, so Renown must allow its origin), verifies it, and removes `user` from the URL. The Switchboard plays no part in this, so `requireAuthenticatedCaller` doesn't stand in the way. Test: `tests/e2e/desktop/first-run.e2e.ts`.

Both members read the double from `RENOWN_URL`. Connect's runner writes it into the served `connect.renown.url`, and the Switchboard logs `Renown credentials will be verified against <url>`. A production start sets no variable and keeps `https://www.renown.id`.

### The claim with a real token: shown, without a restart

`tests/desktop/stack.test.ts` claims with a double identity's bearer token and reads the admin through `GET /d/system`, which answers `404` to a caller who may not read the drive:

| Request                                            | Answer                                                   |
| -------------------------------------------------- | -------------------------------------------------------- |
| `/d/system` as the owner, before the claim         | 404                                                      |
| Claim with `Origin: http://evil.example`           | 403 `ORIGIN_NOT_ALLOWED`                                 |
| Claim from the Connect origin                      | 200 `{ "restart": false }`; the record names the address |
| `/d/system` as the owner, right after              | 200: the admin took effect in the running process        |
| `/d/system` as another address                     | 404                                                      |
| Claim as another address                           | 403 `INSTALL_CLAIMED`, with `owner`                      |
| Second start on the same data dir, owner, no claim | 200; log `admin_from_install_record`                     |

The browser does the same claim after sign-in (`first-run.e2e.ts`). The fallback of 15 (the address known before the stack starts) isn't needed.

### `ctx.user` on a package route carries the app key: shown

`route-user.ts` with a double identity's token:

```json
{
  "withoutToken": 401,
  "withToken": 200,
  "ctxUser": {
    "address": "0xbbef…0d7f",
    "chainId": 1,
    "networkId": "eip155",
    "appKey": "did:key:zDnaeqt8…"
  },
  "appKeyMatches": true
}
```

### What a signed-out Connect renders at `/onboarding`: our page

Core's sign-in gate (`BackendAuthGate` in `@powerhousedao/connect-core`) renders only when the app's own backend refused the caller (`useBackendAuthGate`). The desktop's backend is Connect's worker reactor, which never records such a refusal: the Switchboard's 404 for `/d/system` only keeps the default drive from attaching. So the desktop's sign-in gate is our first-run page, in our tokens, and the dark-mode check of 12 criterion 5 tests that page.

### How Connect code learns the local Switchboard: the runtime config, rewritten to `127.0.0.1`

`useDefaultDrivesUrl()` (`@powerhousedao/reactor-browser`) returns the first remote default drive of the runtime config, `http://localhost:<port>/d/system`, which follows `--switchboard-port`. The first-run page takes its origin and rewrites `localhost` to `127.0.0.1` (`ui/lib/first-run.ts`), because 14 §2 has every desktop URL on `127.0.0.1` and the Switchboard binds only that address. A build constant would miss `--switchboard-port`. A default drive that isn't on loopback means the Connect isn't a desktop, and the page skips the claim. The bearer token comes from `ambientRenownTokenProvider()`, the provider Connect's own clients use: 600 seconds, no `aud` claim.

### Also observed on the way

- **The default drive never attaches.** Connect tries `/d/system` three times at boot, gets 404 while signed out, and doesn't try again after the sign-in or after a reload as the admin (`ph.drives` stays empty). M1 attaches the workspace drives itself, so nothing waits on it.
- **The Switchboard's own writes are refused by Connect** until its key is delegated (bootstrap step 8, Q26): a drive the desktop Switchboard creates is signed by its key with no user, and a Connect-shaped reactor refuses it on load (`SIGNER_UNAUTHORIZED … may not sign as ""`). See [Q23](../q23/README.md#also-observed). Step 8 now does this: the first-run page asks the local Switchboard to start Renown's console session for its own key, and once the user approves it the Switchboard's writes carry the user's address ([15 "Desktop bootstrap"](../../specs/15-deployment-and-operations.md#desktop-bootstrap), step 8).
- **The page remembers the claim.** The first-run page stores the claimed address per browser and doesn't claim again. A claim needs the Switchboard to verify a token, and after an offline restart it can't ([Q23](../q23/README.md)).

## The second tab never boots: a Connect bug, no setting changes it

`second-tab.ts` on the desktop stack, one browser context:

```text
tab 1 alone:        held ph-connect:pglite:reactor (exclusive, client AC2EEAB0); pending: none
after tab 2 opens:  held ph-connect:pglite:reactor (AC2EEAB0); pending ph-connect:pglite:reactor (AC2EEAB0)
                    tab 2: "Waiting for another Connect tab"; one shared_worker ph-reactor:reactor
after closing tab 1: tab 2 still waiting, same held and pending
all tabs closed, a new tab: boots; held by a new client; pending: none
```

**Cause.** Both tabs connect to the same SharedWorker. When the second tab connects, the worker asks again for the exclusive store lock that it already holds: the held lock and the pending request carry the same client id, the worker's. The worker waits on itself, and the second tab's startup (`startupOwningStores` in `@powerhousedao/connect`) shows "storage-held" while any request for its store's lock is pending. The first tab keeps working because its reactor already runs. Closing the first tab doesn't help, because the second keeps the worker alive. Only closing every tab ends the worker.

**Settings.** None in our hosts changes it. The [Q1 spike](../q01/README.md#also-observed-a-second-tab-never-boots) saw the same wait with `?reactorWorker=false`, where each tab opens the store itself and waits by design for the other tab's lock. A `switchboard` backend has no local store, and so no offline work, which the desktop needs.

**A normal browser.** Not checked here: only headless Chromium runs on this machine. Step 1e of the [wallet checklist](../wallet-checklist.md) checks it.

**For users.** One Connect tab per browser profile. A second tab shows "Waiting for another Connect tab" until every tab is closed, so the hint to close or reload "the other Connect tabs" doesn't work as written. The desktop window holds one page and is unaffected. Report it to Powerhouse with `second-tab.ts`.

## Window part: results of 2026-12-05

This part was planned for chunk 5, once the Tauri window exists. It ran on Windows 11 with Powerhouse `6.3.0-dev.17`, `@tauri-apps/cli` 2.13.0, `tauri` 2.13.0, `ph-desktop-shell` 0.1.2 and WebView2 158, with the scaffold's dev identifier `inc.powerhouse.desktop.issueyard`. The probes drive the real window: `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222` lets Playwright attach to the window's WebView2, so a script evaluates and clicks inside the Tauri window itself. The probe outputs are in the chunk 5 lane notes, `t1-*.json`.

| Item                                                                         | Result                                                                                                                                                        |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Sign-in returns into the window, and the page's origin                    | **Passes with the double** in `ph run desktop dev`                                                                                                            |
| 2. The staged stack carries `bootstrap.js` and the `@napi-rs/keyring` binary | **Fails**: the plugin is staged, the keychain binding is not                                                                                                  |
| 3. The installed app starts the stack                                        | **Failed**: the installed app never started it (not in the plan's list; found while running item 2). Passes on macOS since 2026-12-08 with the vendored shell |
| 4. `--switchboard-port` from `ISSUEYARD_SWITCHBOARD_PORT` or `install.json`  | **Fails**: neither moves the Switchboard                                                                                                                      |
| 5. The OS keychain on Windows                                                | **Passes in the dev window** (both Credential Manager items); the staged stack falls back to the file                                                         |

### Sign-in into the window: passes with the double, origin `http://127.0.0.1:6879`

`window-signin.ts` starts `ph run desktop dev` with `RENOWN_URL` at the Renown double and opens `/onboarding` in the window. The shell offers `window.phDesktop` (`openExternal`, `switchIdentity`, `update`), so the first-run page's "Sign in with Renown" calls `phDesktop.openExternal` with the double's console URL (`/console?session=…&connect=…&app=…`), which the shell hands to the default browser. The probe approves that session through the double's HTTP API, as a person would on the page. Then, with no manual step:

```text
install.json: { address: 0xaaae…2c74 (the double's "owner"), claimedAt: … }
the first-run page moves on to the host-key step; its link also goes through openExternal
the second console session approved; the Switchboard logs host_key_delegated for that address
window page after both: http://127.0.0.1:6879/onboarding (no popup, no second window)
Origin header on the window's 7 requests to the Switchboard: http://127.0.0.1:6879
```

So the redirect never leaves the window: with the shell's `openExternal` the sign-in is Renown's console session, the polling page stays where it is, and the claim and the host-key approval land. The page's origin is Connect's pinned loopback origin, which the claim route and `origin-check` accept. The decision rule holds: the bootstrap stays and the `signIn` fallback is not taken. The probe ran three times: it passed twice and timed out once at 60 s waiting for the sign-in button on the first-run page; the cause wasn't found, and a re-run passed.

### The staged stack lacks `@napi-rs/keyring`: fails

`window-staged.ts`: `dist-stack/hosts/desktop/plugins/bootstrap.js` is present. `dist-stack/node_modules/@napi-rs/keyring` and every `@napi-rs/keyring-<platform>` binary are absent (511 packages staged). The staged `package.json` lists three dependencies, `host-core`, `ph-run` and `switchboard`. `keychainSecretStore` then returns null and the bootstrap uses `secrets.json` in the install folder, as on a machine without a keychain.

**Cause, from `bundleStack` and `pieceDependencies` in `@powerhousedao/desktop`.** The runner writes the staged dependencies from three sources only: `ph-run` and `host-core`, the plugin entries of the host files that are package names (`pluginPackagesOf` skips every `./` path, so the bootstrap plugin adds nothing), and `pieceDependencies`. The last one keeps a name from the project's own `dependencies` only when it appears in the manifests or the code under `dist/node/pieces/` of the staged stack. This project has no `dependencies` (everything is a `devDependency`) and no pieces, so the list stays empty. Moving `@napi-rs/keyring` to `dependencies` doesn't change that: nothing under `dist/node/pieces/` names it, and `bootstrap.js` is copied as a host file, which the runner never scans.

**No supported setting in the product.** `runner.vendorStack`, `phCliVersion`, `phCliSpec` and `bundleBackend` don't take extra packages (`phCliSpec` is one quoted `npm install` argument), and `app.json` has no field for it. The ways around it are all outside what the runner supports: a dummy piece that names the package, a published plugin package that depends on the keyring (a registry install brings the `optionalDependencies` of the build host), or committing the binding under `hosts/`. None is taken here.

**What each platform gets.** The staging is an `npm install --omit=dev` on the build machine, so even with the package named only that machine's binary package (`@napi-rs/keyring-win32-x64-msvc` on this one) lands in the stack. That fits the runner's model, because the installers (`tauriBundlesForHost`) and the node sidecar are per build host too: the Windows build ships the Windows binding, and the macOS and Linux builds ship theirs.

The smallest upstream fix: let `pieceDependencies` also keep a `dependencies` entry that the staged `hosts/` files name, the same quoted-name test it runs on the pieces. Until then the desktop uses `secrets.json` (mode `0600`) next to the install record, the fallback of [15](../../specs/15-deployment-and-operations.md#per-install-secrets), and an installed app never reaches the OS keychain.

### The installed app never starts its stack: fails

`window-installed.ts` installs the 74 MB NSIS build per user (`/S`, 126 to 163 s, 484 MB under `%LOCALAPPDATA%\issueyard`) and launches the installed exe. `http://127.0.0.1:7879/health` never answers (90 s), no `node` sidecar starts, and the shell log stops after `root : %APPDATA%\inc.powerhouse.desktop.issueyard`. The window is on `http://127.0.0.1:6879/`, but that is the shell's own sign-in server, and `/sign-in.html` and `/` return the same loading page.

The cause is in `ph-desktop-shell` 0.1.2 `lib.rs:490`: with a bundled stack, it checks `app.asset_resolver().get("sign-in.html").is_some()` to decide whether the app has a sign-in page, and if so it opens the gate and starts nothing until someone has signed in. `AssetResolver::get` calls `get_asset` (`tauri-2.13.0/src/manager/mod.rs`), which tries `<path>`, `<path>.html`, `<path>/index.html` and then falls back to `index.html` (line 434). The runner always embeds `ui/index.html` (the loading page), so in a packaged build the lookup for `sign-in.html` always succeeds, and the generated app (no `signIn` in `app.json`, so no `sign-in.html` and no script) waits on a gate that nothing can finish. `ph run desktop dev` doesn't embed the assets (`get_for_scheme` reads `frontendDist` from disk under `devUrl`), so the same shell starts the stack there.

**No fix without forking the shell (checked 2026-12-05).**

- **Pin an earlier `tauri`.** The `index.html` fallback is in `get_asset` of tauri 2.0.0, 2.4.0, 2.8.0 and 2.13.0 (read from the crate sources), and `ph-desktop-shell` asks for `tauri = "2"`, so no 2.x release lacks it.
- **A runner or `app.json` setting.** `projectShell` (`shell-*.mjs`) writes `build.frontendDist: "./ui"` and `ui/index.html` unconditionally, and deletes a stale `ui/sign-in.html` when `signIn` is off. `app.json` has no field that changes either, and the shell reads no setting for the check. The only other way to skip it is `PH_RUN_PROJECT` and `PH_RUN_CLI` in the environment (`supervised_mode`), which an installed app doesn't have. `runner.shell.project` selects a hand-maintained shell, which is a fork.
- **A newer shell.** `ph-desktop-shell` 0.1.3-dev.21 (crates.io, 2026-12-05) has the same line at `lib.rs:490`. `@powerhousedao/desktop` 6.3.0-dev.18 carries the same `shell-*.mjs` (same crate floor 0.1.2, same file hash), so moving the Powerhouse line doesn't change it.

The smallest upstream fix: have the shell test for the sign-in page without the fallback, for example by reading the embedded asset list (`asset_resolver().iter()` and a key of `sign-in.html`), or by reading `signIn` from `tauri.conf.json`, which the runner can write. Until then the published crate can't start an installed app (the 15-15 install). Another way out is `signIn: true` in `app.json`, which makes the gate real: the gate decides the folder and the admin before the stack starts. That is a product decision, not taken here.

**Fixed in this repository on 2026-12-08: a vendored shell.** `hosts/desktop/shell/` is the 0.1.2 crate with one change: the gate opens only when `sign-in.html` resolves to an asset other than `index.html` ([PATCHES.md](../../../hosts/desktop/shell/PATCHES.md)). `app.json` selects it with `"shell": { "path": "../shell" }`, which the runner writes into the generated `Cargo.toml`. On macOS (Apple silicon), `ph run desktop build` with the unpatched copy gives an app that never answers `/health` in 90 s and serves the loading page at both `/` and `/sign-in.html` of port 6879, as on Windows. With the change, the same build answers `/health` and serves Connect on 6879. Windows wasn't rebuilt. The upstream defect stays open (T-331), and the fork goes when a release fixes the check.

The staged stack alone is fine. Started as the shell does (the installed `node.exe`, `ph-run run desktop`, `PH_USER_DATA_DIR` at the shell's data folder), it answers `/health` 200, `POST /api/issueyard/bootstrap/claim` without a token answers 401 (the plugin ran and the route exists), and `${userData}/.ph/issueyard/` is created under `%APPDATA%\inc.powerhouse.desktop.issueyard`. The secrets are in `secrets.json`, with no Credential Manager item. The probe uninstalls, deletes the data folders and both credentials afterwards, and checks that nothing is left.

### The port: fails

`window-port.ts` asks for 17979, once through `ISSUEYARD_SWITCHBOARD_PORT` and once through `port` in `install.json`. Both starts bind 7879 and log `port_override_not_applied` (`requested: 17979, bound: 7879`). The shell passes no `--switchboard-port` to `ph run desktop`, and `app.json` has no field for one, so the Switchboard stays on its pinned port (`strictPort`: a busy port fails the start instead of moving it), so on an installed app the port changes only with a build that carries another `reactor.port` ([15](../../specs/15-deployment-and-operations.md#the-pinned-port)), and the env variable and the install record's `port` do nothing.

### The keychain on Windows

In the dev window the bootstrap logs `secrets_ready … "store":"keychain"` and Credential Manager holds `install-<hash of %APPDATA%\<identifier>\.ph\issueyard>.issueyard/token-key` and `…/attachment-signing`. In the staged stack the same code logs `"store":"file"`, for the reason above. macOS and Linux (Secret Service) were not run; the staging gap is the same on every platform.

### What follows

- [The start](#the-installed-app-never-starts-its-stack-fails) is fixed by forking the shell (2026-12-08, above); the upstream fix stays open as T-331. [The keychain](#the-staged-stack-lacks-napi-rskeyring-fails) still needs an upstream change: no pin, setting or product file fixes it without leaving the supported runner surface. The lead decides whether the desktop accepts the file store until the runner stages the keychain binding.
- Not run: the real-Renown sign-in in the window (B7, below), and macOS and Linux.

## Still open

For the real service, in a browser with a wallet: the same redirect sign-in and claim, step 1 of the [wallet checklist](../wallet-checklist.md). The same step in the installed window is part of it.

The window part above ran in chunk 5; what remains of it is the keychain staging and the port (the installed app's start is fixed by the vendored shell), which the product changes in "What follows" settle.
