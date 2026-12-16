# Q8: how long Renown credentials last

**Result on 6.3.0-dev.17: read from the source; the run is open.** It needs the real Renown and a browser wallet, which the agent that wrote this doesn't have. The run is step 1 of the [wallet checklist](../wallet-checklist.md), and [`inspect.ts`](../../../scripts/renown/inspect.ts) prints what it needs recorded. Read on 2026-12-01.

## Question

[13](../../specs/13-open-questions.md) Q8, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#second-the-spikes-that-gate-the-m0-shell-and-sign-in): sign in through Renown as Connect, as a Switchboard delegation and as an agent delegation, and read each credential's expiry. Ask for an agent delegation of 90 days. Record the Renown URL and parameters Connect opens to delegate a key that isn't its own. Passes when the three lifetimes are recorded and a 90-day agent delegation is issued.

## Run it

```sh
node scripts/renown/inspect.ts --address 0x… --did did:key:…        # a key Renown holds a credential for
node scripts/renown/inspect.ts --renown-json .ph/.renown.json        # the credential `ph login` stored
```

Each run prints the credential's app name, issue and expiry dates, lifetime in days and whether Renown still answers for it, and appends the result to `docs/spikes/q08/observations.jsonl`. `--renown <url>` asks another Renown than `https://www.renown.id`.

## Read from the installed source

| Credential or token                           | Who sets the lifetime                                                                                                                                                             | Value in the source                                                                                                                                  |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Connect's credential, redirect sign-in        | Renown's page. Connect opens `<renown>/?app=<did>&connect=<did>&network=eip155&chain=1&returnUrl=<page>` (`openRenown`, `@powerhousedao/reactor-browser`) and passes no lifetime. | Not in the source                                                                                                                                    |
| Connect's credential, in-page sign-in (Later) | Connect: `buildAndSignCredential({ expiresInDays })`, `@renown/sdk`                                                                                                               | 7 days unless the caller passes `expiresInDays`; Connect's `signIn` passes none                                                                      |
| A Switchboard's or the CLI's key (`ph login`) | Renown's console page. `consoleLogin` opens `<renown>/console?session=<uuid>&connect=<did>&app=<did>` and polls `/api/console/session/<uuid>`; no lifetime parameter.             | Not in the source                                                                                                                                    |
| An agent key                                  | Renown, through either page above with the agent's `did:key`. Neither URL carries a lifetime, so a 90-day request has no parameter to ride on.                                    | Not in the source                                                                                                                                    |
| Bearer tokens Connect sends                   | `ambientRenownTokenProvider`, `@powerhousedao/reactor-browser`                                                                                                                    | 600 seconds, no `aud` claim                                                                                                                          |
| `ph access-token`                             | `generateAccessToken`, `@renown/sdk/node`; `--expiry 7d`, `24h` or seconds                                                                                                        | The installed docs give 7 days as the default                                                                                                        |
| Delegation statements (`createDelegation`)    | The issuing session key                                                                                                                                                           | 30 days (`DEFAULT_LIFETIME_SECONDS`); scope limited to `PUBLISH_WORKFLOW` (`DELEGABLE_OPERATIONS`), so not a way to delegate an agent's issue writes |

## A key that isn't Connect's own

Connect's code delegates only its own key: `openRenown()` and `consoleLogin()` both put `renown.did` in `app` and `connect`. The installed source has no call that names another key. The two URL shapes above take any `did:key`, so delegating the desktop Switchboard's key (Q26) or an agent's key (10, pairing) would be one of:

1. `<renown>/?app=<other did>&connect=<other did>&network=eip155&chain=1&returnUrl=<a Connect page>`, the redirect Connect uses for itself. Renown would then return to `returnUrl` with `?user=<did:pkh>`, and Connect's `login()` would try to adopt a credential for its own key and fail, so the return page must not be one where Connect reads `?user=`.
2. `<renown>/console?session=<uuid>&connect=<other did>&app=<other did>`, the console flow, followed by polling `/api/console/session/<uuid>` until it answers `ready`. Nothing on the Connect side reads the result.

Whether Renown accepts either for a key that isn't the page's caller is what the checklist's step 4 records.

## Read from the deployed Renown on 2026-12-16

Both pages at `https://www.renown.id`, `/console` and `/?app&connect`, read `expiresInDays`: whole days, at most 365, 7 when absent. Both ask for a signature only when the key holds no valid credential. With one, the page finishes with it and signs nothing, so a sign-in before the expiry renews nothing. Issueyard 1.0.15 met this: signing in again a few hours before the expiry returned the same credential.

## Decision

Open until the checklist's step 1 is done. Until then the specs keep 7 days as the working lifetime (the SDK's default for in-page credentials), and [04](../../specs/04-identity-and-access.md#sign-in) renews a day before expiry.
