# Renown double

`RenownDouble` replaces the remote Renown service and nothing else. It serves the two REST calls the installed `@renown/sdk` makes, over HTTP on `127.0.0.1` with an OS-picked port:

- `GET /api/switchboard` answers 404, so callers fall back to the REST lookup.
- `GET /api/auth/credential?address&chainId&connectId&appId` answers the credential that binds that app key to that address, or 404.
- `POST /api/profile` answers the profile of an account added with `account(name, profile)`, which Connect shows as the display name.

It also serves the page Connect opens for a redirect sign-in. `openRenown()` in `@powerhousedao/reactor-browser` navigates to `<url>/?app=<did>&connect=<did>&network=eip155&chain=1&returnUrl=<page>`, and Connect expects to come back to `returnUrl` with `?user=did:pkh:eip155:1:<address>`, after which it fetches the credential for its key. The double's page lists the accounts added with `account()`, one button each ("Sign in as alice"). Choosing one issues a credential for the `connect` key and redirects to `returnUrl` with `user` set, as the real page does after the wallet signs.

It also serves Renown's console session, which `consoleLogin` in `@renown/sdk` drives: `ph login` for the CLI's key, and the desktop first run for the Switchboard's own key (spec 15 "Desktop bootstrap", step 8). `GET /console?session&connect&app` lists the accounts, one button each ("Approve as alice"). Approving one issues a credential for the `connect` key, valid for `expiresInDays` days when the URL names it (whole days, at most 365, as Renown reads it), and completes the session. As on the real page, a key that still holds a valid credential completes the session with that one, and nothing new is signed. `GET /api/console/session/<id>` answers `{ "status": "pending" }` until then and `{ "status": "ready", "did": "did:pkh:eip155:1:<address>" }` after, which is what `consoleLogin` polls for.

Each credential is a real EIP-712 signature by a test wallet (a viem account whose key derives from its name). Connect's and Switchboard's trust policies (`createRenownTrustPolicy`) fetch it and verify it with their own code, so authorization runs unchanged.

```ts
const renown = await RenownDouble.start();
const alice = await renown.identity("alice", "user"); // also "device", "agent", "bot"
await client.write.execute(id, "main", actions); // a client built with alice.signer signs as alice
```

| Member                                             | Does                                                                                                                                                                                                                                   |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `url`                                              | Base URL for Connect's `connect.renown.url` and Switchboard's `auth.renown.url`.                                                                                                                                                       |
| `start({ lifetimeDays, expired })`                 | `lifetimeDays` (default 7, the SDK's default) is the lifetime of every credential the double issues. `expired: "hide"` (default) answers 404 for an expired credential, `"serve"` returns it; the real service's answer is open (Q37). |
| `account(name, profile)`                           | Offers `name` on the sign-in and console pages, with an optional `{ username, userImage }` profile. Returns the address.                                                                                                               |
| `signIns`                                          | Every sign-in the page completed: account, address, app key.                                                                                                                                                                           |
| `consoleApprovals`                                 | Every key the console page delegated: account, address, app key, session.                                                                                                                                                              |
| `approveConsole(approveUrl, account)`              | What a person does on the console page `approveUrl` names: approves its key as `account`, through the page's form.                                                                                                                     |
| `goOffline()`, `goOnline()`                        | Stops and resumes listening on the same URL, keeping the credentials: an unreachable Renown.                                                                                                                                           |
| `identity(name, kind, { issue })`                  | A wallet, a fresh app key (`did:key`), a `RenownCryptoSigner` for both, and `bearerToken(audience)`. Issues the credential unless `issue: false`.                                                                                      |
| `issue(wallet, appKey, appName, { lifetimeDays })` | Binds another key to a wallet, such as a Switchboard's own key. A second issue for the same key replaces the first, as a renewal does.                                                                                                 |
| `revoke(address, appKey)`                          | Forgets a credential, as a user who revokes the app. Trust policies cache verdicts, so a revoke shows on a new reactor.                                                                                                                |
| `lookups`                                          | Every credential lookup: address, app key, found, and `client` (`browser` for Connect, `node` otherwise).                                                                                                                              |
| `testWallet(name)`                                 | The wallet for a name, without an app key.                                                                                                                                                                                             |

## Where each side reads credentials

Checked in the installed source of 6.3.0-dev.17:

- **Connect** builds its trust policy from `connect.renown.url`, else `connect.renown.switchboardUrl` (`createConnectTrustPolicy` in `@powerhousedao/connect`). With `authEnforcement` on and neither set, its reactor fails to build. `ph run connect` also lets the `RENOWN_URL` and `SWITCHBOARD_URL` environment variables override them.
- **Switchboard** doesn't read `connect.renown.url`. It reads its own `auth.renown` block: `url`, `switchboardUrl` and `source` (`remote`, `self` or `kept`). The value comes from the top-level `auth.renown` of `powerhouse.config.json`, from `config.switchboard.auth.renown` in a host file, or, under `ph run switchboard`, from the `RENOWN_URL`, `SWITCHBOARD_URL` and `RENOWN_SOURCE` variables. Without one, its trust policy asks `https://www.renown.id` and its identity uses the same default.

So one setting doesn't point both sides at the double: the test sets `connect.renown.url` (or `PH_CONNECT_CONFIG_JSON`) for Connect and `auth.renown.url` for Switchboard. `RENOWN_URL` reaches both only when both run under `ph run`, which is the case for the `desktop` host: `startDesktopStack({ renownUrl })` sets it, and the served `powerhouse.config.json` shows the double. The `desktop` host's Switchboard reads credentials from its own read model (`auth.renown.source: "self"`, logged as `Renown credentials will be verified against this switchboard's own renown read model`), and that read model asks the Renown at `auth.renown.url`, so its lookups still reach the double as `node` lookups.
