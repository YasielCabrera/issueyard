# Q33: desktop bootstrap, the parts without a signed-in user

Checked on 2026-12-01 against Powerhouse `6.3.0-dev.17`, on the `desktop` host in CI mode (`tests/desktop/stack.ts`), with headless Chromium from `chrome-headless-shell` 1248.

Q33 stays open in [13](../../docs/specs/13-open-questions.md). This README records the parts that need no signed-in user. The parts still open are listed at the end.

## Scripts

| Script                                             | Shows                                                                                                                                                                                                                  |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node spikes/q33/hook-experiment.ts [port]`        | What `transformServerOptions` may change. It writes a throwaway host, `hosts/q33-probe/host.js`, which is the desktop Switchboard member plus `observe-plugin.js`. It starts the host twice and removes the host file. |
| `node spikes/q33/browser-probe.ts <url> [seconds]` | What a signed-out browser sees: console lines, exceptions, failed requests, workers, and the page text.                                                                                                                |
| `pnpm test:desktop`                                | The stack tests in `tests/desktop/stack.test.ts`, which start the stack the same way.                                                                                                                                  |

## Results

### The headless stack runs a plugin file under `hosts/`: shown

`hosts/desktop/plugins/bootstrap.js`, listed as `./hosts/desktop/plugins/bootstrap.js` in the Switchboard member's `runner.plugins`, runs at every `ph run desktop` start:

```text
[switchboard:plugins] composition: 3 plugin(s) in order — ticket-landia-bootstrap, switchboard-attachments, switchboard-privacy
[switchboard:plugins]   • ticket-landia-bootstrap [dependency] (./hosts/desktop/plugins/bootstrap.js) config: {connectPort}
[switchboard:plugins] hook transformServerOptions → ticket-landia-bootstrap, switchboard-privacy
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

The two ways that work are the host file's `runner.port`, which is a build constant, and an argument after the verb. `ph run desktop --switchboard-port <port> --connect-port <port>` maps those arguments onto the members' `--port` (`memberOptions` in `@powerhousedao/ph-run`). The CI helper uses them. `TICKET_LANDIA_SWITCHBOARD_PORT` and `port` in the install record can only reach the Switchboard through whatever starts the stack. On a desktop, that is the shell, which chunk 5 checks. Until then the plugin compares the requested port with the one the Switchboard starts on, and logs `PORT_OVERRIDE_NOT_APPLIED` at `warn` when they differ.

### Restarting the Switchboard member after the claim: no API; not needed

The compound runner (`runCompound` in `@powerhousedao/host-core`) starts its members once, in one Node process, and stops them together. It has no verb or hook that restarts one member. `ph run desktop --stop` stops the whole stack, and nothing in the headless stack starts it again.

The restart isn't needed for the admin. The auth service and the authorization service hold the same admin array (`sameAdminArray: true` above), and both read it on every request. Powerhouse's own `auth.ownerClaim` adds its owner to that array at runtime and calls it effective "at once" (`OwnerClaim` in `@powerhousedao/reactor-api`). The claim route does the same: after it writes the install record, it adds the address to `this.authorizationService.config.admins` and answers `{ restart: false }`. It answers `{ restart: true }` only if that list is missing. At the next start, the plugin sets the admin from the record. The token-carrying test that sees the admin take effect belongs to the second agent.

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

So code in Connect can read the Switchboard origin from `connect.drives.defaultDrives[0].url` in the runtime config, which follows `--switchboard-port`. A build constant can't. The origin is `http://localhost:<port>`, because `@powerhousedao/ph-run`'s switchboard runner writes `origin` as `http://localhost:${port}`. [14 §2](../../docs/specs/14-security.md#origin) says every desktop URL uses `127.0.0.1`. The page itself is served from `http://127.0.0.1:<Connect port>`, so the `Origin` the Switchboard sees is still `127.0.0.1`. Only the URL Connect calls says `localhost`. Which hook gives a route or the index client this config is for the second agent.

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
- `/onboarding` shows Connect's "Page not found". The first-run page is the UI lane's.
- The processor factory is skipped: `processors are not supported on the worker reactor path yet`.

### `ctx.user` on a package route: typed, not observed

`RouteUser` in `@powerhousedao/shared` types `ctx.user` as `{ address, chainId, networkId, appKey }`. Observing it needs a real token.

## Other findings on the way

- `.keypair.json` and `.renown.json` are created with the process umask (`0664` here), not `0600` as [15](../../docs/specs/15-deployment-and-operations.md#per-install-secrets) assumed. The bootstrap plugin sets both to `0600` at every start, and the stack test checks it.
- The log line `The readable-documents read model could not start; index subgraphs serve only admins until it does: Error: No search criteria provided` is a Powerhouse bug, and it appears whether or not documents exist. `ReadableDocumentsProjection.rebuild` lists every document with `read.find({})`, and the reactor's `find` throws on an empty search. `start()` runs once and isn't retried. Until a fix, under `DOCUMENT_PERMISSIONS`, `filterFor` returns no rows for every caller who isn't an admin: `readableFilter` and `indexAccess` filter such callers to nothing. On a desktop, the only user is the admin, so M0 is unaffected. It matters for M1's index queries from non-admin callers, and for M8.
- Switchboard refuses a subgraph without entries: `PH-SG-ENTRY-INVALID at entries: A subgraph must declare at least one entry`. A description of `Query` without a query field fails `ph model check`. The `ticket-landia` subgraph therefore declares one object type that no field reaches, `TicketLandiaPlaceholder`, and still serves no GraphQL field.
- The `@napi-rs/keyring` Linux binding falls back silently to the kernel keyring when no Secret Service runs, and the kernel keyring forgets everything at reboot. The plugin pins the Secret Service, so a machine without one gets the fallback file.

## Still open

For the second agent, in the browser, with the Renown double:

1. Sign in from a signed-out Connect under `REQUIRE_AUTHENTICATED_CALLER` through the redirect, and read the bearer token from the UI.
2. The claim with a real token from the Connect origin. The admin should take effect without a restart, a second address should get `INSTALL_CLAIMED`, and a request from another origin should get `ORIGIN_NOT_ALLOWED`. The `it.todo` entries in `tests/desktop/stack.test.ts` mark the place.
3. Whether `ctx.user` on the route carries `appKey` at runtime.
4. How Connect code reads the runtime config's `defaultDrives` URL, and whether the index client calls `localhost` or rewrites it to `127.0.0.1`.

For chunk 5, with the Tauri window:

1. The redirect sign-in returns into the window, and the origin of the window's page.
2. The staged desktop build carries `hosts/desktop/plugins/bootstrap.js` and the packages it imports, including the `@napi-rs/keyring` binary for each platform.
3. Whether the shell can start the stack with `--switchboard-port` from `TICKET_LANDIA_SWITCHBOARD_PORT` or the install record's `port`.
4. The OS keychain on Windows and macOS, and on Linux with a Secret Service.
