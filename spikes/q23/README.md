# Q23: does the desktop start offline after one online sign-in?

**Result on 6.3.0-dev.17: failed, with the Renown double.** The stack starts with Renown unreachable, and Connect starts signed in. An edit reaches the local Switchboard offline only from a key the Switchboard verified online since it started. After a restart without a network, the Switchboard accepts no edit, with `auth.offlineCredentials` on or off, and the refused edit didn't sync in the minute after the network came back. Run on 2026-12-01.

The real-service variant is step 3 of the [wallet checklist](../wallet-checklist.md).

## Question

[13](../../docs/specs/13-open-questions.md) Q23, procedure in [16 "Spikes"](../../docs/specs/16-testing-and-verification.md#second-the-spikes-that-gate-the-m0-shell-and-sign-in): sign in on the desktop host with the flags on, quit, cut the network, start again, and repeat with `auth.offlineCredentials` on and off. Passes when Connect starts, opens a workspace and accepts an edit.

## Run it

```sh
pnpm spike:q23
```

It takes about ten minutes, prints the report and writes it to [`last-run.json`](last-run.json).

## Setup

- The `desktop` host in CI mode ([`tests/desktop/stack.ts`](../../tests/desktop/stack.ts)) on ports 17879 and 16879, both members pointed at the [Renown double](../../tests/harness/renown/). "No network" is the double not listening on its URL (`goOffline()`); everything else stays on loopback.
- `auth.offlineCredentials` has no environment variable. The `on` runs use a throwaway host, `hosts/q23-probe/host.js`, which the script writes and removes. It is the desktop host with that one key set in the Switchboard member.
- Connect: Chromium signs in as `owner` through the double's sign-in page, and the first-run page claims the install. The browser context lives across the restart.
- The edit: M0's Connect has no workspace drive. A client peer built as Connect builds its reactor ([two-reactor harness](../../tests/harness/two-reactors/)), signed as the same address with its own app key, creates a drive, pushes it to the Switchboard, and adds a folder online, then another offline. The script reads the Switchboard's copy through `/graphql/r` as the owner.
- Four runs: offline credentials off and on, each with the stack restarted while the double is down, and with the double going down under a running stack.

## Observed

| Run                         | Start offline | Connect after reload          | Owner's token offline | Offline edit                                                                                                                                             | After the network returns (60 s)            |
| --------------------------- | ------------- | ----------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Restart, credentials off    | 3.4–4 s       | Signed in, "No workspace yet" | 401                   | Dead letter on the peer: `ChannelError[outbox]: GraphQL request failed: 401 Unauthorized`                                                                | Still a dead letter; not on the Switchboard |
| Restart, credentials on     | 3.4–4 s       | Signed in, "No workspace yet" | 200                   | The Switchboard took the push, then `Job … failed with fetch failed` and `Dead letter (… ChannelError[inbox]: Failed to apply operations: fetch failed)` | Not on the Switchboard; peer OUTGOING       |
| No restart, credentials off | (running)     | Signed in                     | 200                   | On the Switchboard while offline                                                                                                                         | —                                           |
| No restart, credentials on  | (running)     | Signed in                     | 200                   | On the Switchboard while offline                                                                                                                         | —                                           |

- In the no-restart runs the peer had made one edit online first. The e2e test [`offline-start.e2e.ts`](../../tests/e2e/desktop/offline-start.e2e.ts) without that online edit saw the offline edit refused: the drive's creation reached the Switchboard online, and the first folder, made offline, didn't arrive in 30 seconds.
- Connect itself starts offline: the reload rendered the signed-in first-run page from its stored session, and the claim isn't sent again, because the page remembers a successful claim per browser.

## Why, from the installed source

- **Tokens.** `createRenownCredentialVerifier` (`@powerhousedao/reactor-api`) asks Renown for the credential behind a bearer token. With `auth.offlineCredentials`, a `keepingVerifier` keeps each verified credential in `${userData}/.ph/.credentials.json` and falls back to it when Renown gives no answer, "whatever its date". Without it, no answer means no credential and a 401. The verdicts are cached in memory, which is why a running stack still took the token.
- **Operations.** The Switchboard verifies each operation's signer through its reactor's trust policy, `createRenownTrustPolicy` (`@renown/sdk`), built by `getRenownTrustPolicyConfig` (`@powerhousedao/switchboard`). That policy asks Renown over REST and never reads the kept credentials: `auth.renown.source: "kept"` changes the token verifier only, and the trust policy for `kept` is the remote one. Its verdicts live in an in-memory `accepted` set, so a key verified online passes until the process ends. After a restart the lookup throws (`fetch failed`) and the job fails.
- **No retry.** The failed operation becomes a dead letter on the Switchboard's inbox, and the 401 one a dead letter on the peer's outbox. Neither was sent again in the minute after Renown came back.

## Decision

- **Q23 fails.** 13's fallback applies: a workspace works offline only after the stack started online once in the session, and the offline banner says so ([04](../../docs/specs/04-identity-and-access.md#offline-and-credential-expiry)). README D13 goes back to the product owner with this result at M0 exit.
- `auth.offlineCredentials` alone doesn't fix it: it keeps tokens valid, not operations. A fix needs the Switchboard's trust policy to read the kept credentials (a Powerhouse change), or a Switchboard source of credentials that works offline (Q32's territory).
- Dead letters after an outage need a recovery path in M1's sync UI ("changes that didn't apply", [05](../../docs/specs/05-tickets.md#changes-that-didnt-apply)): the platform doesn't retry them.

## Also observed

- **The desktop Switchboard's own writes are refused by Connect.** A drive created on the Switchboard (its `system` drive, or one made through `createEmptyDocument`) carries operations signed by the Switchboard's key with no user. A Connect-shaped peer refuses them on load: `Signature refused … SIGNER_UNAUTHORIZED … key did:key:… may not sign as ""`. Until the host key is delegated (bootstrap step 8, Q26), nothing the desktop Switchboard writes as the bot reaches Connect. This is why the spike's drive is created on the peer.
- **Base-reducer mismatch.** A peer built with the project's flags creates base-reducer 3 documents (`undoV3` is unset, which means on), and holds them back from the desktop Switchboard: `Holding <id> from <remote>: it runs base-reducer 3, the peer supports 1, 2`. The spike's peer runs `undoV3: false`. Whether the real Connect and the desktop Switchboard disagree the same way needs a check before M1; setting `undoV3` explicitly in `connect.reactor.featureFlags`, which both members read, would settle it.
  - **Checked on the real desktop stack on 2026-12-01: no mismatch, no configuration change.** The real Connect and the desktop Switchboard both create base-reducer 3 documents with `undoV3` unset. The Switchboard's peer manifest, as Connect's sync manager stores it, lists `"base-reducer": [1, 2, 3]`. A drive Connect created reached the Switchboard, and a drive the Switchboard created as the bot reached Connect, both at base-reducer 3; Connect's worker logged no `Holding` line ([`host-key.e2e.ts`](../../tests/e2e/desktop/host-key.e2e.ts)). The Node peer of the two-reactor harness, on the project's flags, still logs `Holding … the peer supports 1, 2` once at its first push, and the drive reaches the Switchboard anyway, so the hold doesn't last. Why that peer first counts the Switchboard as 1 and 2 wasn't checked. [`offline-start.e2e.ts`](../../tests/e2e/desktop/offline-start.e2e.ts) now runs its peer on the project's flags.
- `connect.reactor.featureFlags` has no `undoV3` key, so the harness's `FeatureFlags` type doesn't accept it; the script passes it untyped.
