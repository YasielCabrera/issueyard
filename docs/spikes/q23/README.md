# Q23: does the desktop start offline after one online sign-in?

**Result on 6.3.0-dev.17: passed on 2026-12-02, with the desktop host reading credentials from its own Renown read model; failed on the stock stack on 2026-12-01.** Both runs use the Renown double. With `auth.renown.source: "self"` and the project's `renown-read-model` subgraph, which keeps the credentials it verified online, the stack restarts with Renown unreachable, an edit made in the real Connect with no online edit before it is kept across a reload and reaches the local Switchboard, and once Renown is back the two converge with no dead letter. A key the Switchboard never verified online is refused. Since the second run of 2026-12-02, Connect reads credentials from the same read model, so a write the local Switchboard signs as the bot while Renown is unreachable is applied in Connect while still offline. The stock stack accepted no edit after an offline restart, with `auth.offlineCredentials` on or off.

The real-service variant is step 3 of the [wallet checklist](../wallet-checklist.md).

## Question

[13](../../specs/13-open-questions.md) Q23, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#second-the-spikes-that-gate-the-m0-shell-and-sign-in): sign in on the desktop host with the flags on, quit, cut the network, start again, and repeat with `auth.offlineCredentials` on and off. Passes when Connect starts, opens a workspace and accepts an edit.

The product owner, on 2026-12-02: "the Powerhouse stack is local first, so we should be able to create or edit documents locally, and then when we go online, we synchronize those changes." The fallback of the first run, "works offline only if the app started online in this session", is rejected.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q23), where they still live.

```sh
pnpm e2e --project=desktop offline-start      # the result, on the real Connect
pnpm e2e --project=desktop offline-bot-write  # the bot's write, on the real Connect
pnpm spike:q23                             # the Node-peer runs, about ten minutes
```

`ISSUEYARD_TEST_SWITCHBOARD_PORT`, `ISSUEYARD_TEST_CONNECT_PORT` and, for `pnpm e2e`, `ISSUEYARD_TEST_STANDALONE_PORT` move the stack off 17879, 16879 and 6879. The spike prints its report and writes it to [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q23/last-run.json).

## Setup

- The `desktop` host in CI mode ([`tests/desktop/stack.ts`](../../../tests/desktop/stack.ts)), both members pointed at the [Renown double](../../../tests/harness/renown/). "No network" is the double not listening on its URL (`goOffline()`); everything else stays on loopback.
- [`offline-start.e2e.ts`](../../../tests/e2e/desktop/offline-start.e2e.ts) drives the real Connect. Chromium signs in as `owner` through the double's sign-in page and finishes the first run. Connect's own reactor (`window.ph`) creates a drive and adds a remote for it on the local Switchboard, as `addRemoteDrive` does. The test waits until Connect's sync status for the drive is `SYNCED`, stops the stack, takes the double offline and starts the stack again. After a reload, Connect adds a folder: the first edit of the session, made offline. The test reads the Switchboard's copy through `/graphql/r` with a key of the owner's that the Switchboard verified online. It reloads again, brings the double back, adds a second folder, and checks both sides and every dead letter.
- The spike's runs use a client peer built as Connect builds its reactor ([two-reactor harness](../../../tests/harness/two-reactors/)), signed as the same address with its own app key, which creates a drive, adds a folder online, then another offline. The `on` runs set `auth.offlineCredentials` through a throwaway host, `hosts/q23-probe/host.js`, which the script writes and removes. Each value runs with the stack restarted while the double is down and with the double going down under a running stack.

## How the result was reached

1. The first run (2026-12-01, the table under "The stock stack") failed, and the source showed why: both of the Switchboard's checks, the bearer token and the operation's signer, ask Renown, and only the token check can fall back to kept credentials.
2. The real Connect, on the stock stack with this test: after the offline restart and the reload, Connect is signed in and keeps its own edit, because its trust policy accepts its own key without a lookup. Its sync remote for the drive is gone, though: the Switchboard refused its token as Connect started, and Connect removed the remote. The edit stays in Connect, there is no dead letter on either side, and in the minute after the double came back nothing reached the Switchboard. Without the `source: "self"` line in `hosts/desktop/host.js`, the e2e test fails at the Switchboard read.
3. The fix: a Switchboard reads credentials from its own Renown read model when `auth.renown.source` is `self`. Both checks then query the `renown-read-model` subgraph in process (`executeSubgraphQuery`), and that subgraph can be the project's own. Ours asks Renown, keeps what it verified, and answers from what it kept when Renown gives no answer.
4. With it, the e2e test passes: the offline edit reaches the Switchboard from the kept credential, survives a reload, and converges with no dead letter, and a key the Switchboard never met online gets a 401.
5. A write the Switchboard signs as the bot still failed in Connect offline ([`offline-bot-write.e2e.ts`](../../../tests/e2e/desktop/offline-bot-write.e2e.ts) on the code before the change): Connect's worker logged `Dead letter (… ChannelError[inbox]: Failed to apply operations: Failed to fetch)` and kept the old drive name. Connect's trust policy asks `connect.renown.switchboardUrl` when it is set, else Renown. The desktop host now sets it to the read model, and the Switchboard serves that path without a token, because Connect sends none. The host key's delegation is kept when the owner approves it. With both, the test passes: the bot's offline write is applied in Connect in a few seconds, with no dead letter on either side.

## Observed

### With the read model, on the real Connect (2026-12-02)

| Step                                                              | Seen                                                                                                                                                             |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Restart with the double offline, reload                           | Connect signed in, "No workspace yet", no offline notice                                                                                                         |
| First edit of the session, offline                                | In Connect, and still there after a reload; on the Switchboard, signed by Connect's key as the owner. The Switchboard logs `renown_unreachable_kept_credentials` |
| Double back, one more edit                                        | Both folders on both sides; Connect's remote has empty inbox, outbox and dead letters; no `Dead letter` line in the Switchboard's log                            |
| A key of the owner's that the Switchboard never verified, offline | `401` on `/graphql/r`; the read model returns no credential for it                                                                                               |

### The bot's write, on the real Connect (2026-12-02)

[`offline-bot-write.e2e.ts`](../../../tests/e2e/desktop/offline-bot-write.e2e.ts): sign in, claim, approve the host key; Connect creates a drive and syncs it; the double goes offline and the stack restarts; the Switchboard renames the drive as the bot (`SET_DRIVE_NAME`, signed by the host key as the owner).

| Setup                                                              | Seen in Connect, offline                                                                                                                      |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Connect asks Renown (before the change)                            | Old name after 30 s; `Dead letter (… ChannelError[inbox]: Failed to apply operations: Failed to fetch)` in the worker                         |
| Connect asks the read model, host key's delegation not kept        | Old name after 30 s, no dead letter: the read model has no credential for the host key, so Connect refuses the operation and drops it on load |
| Connect asks the read model, host key's delegation kept (the code) | New name in a few seconds; empty inbox, outbox and dead letters; after the double returns, one more edit reaches both sides                   |

### With the read model, the spike's Node peer (2026-12-02)

`pnpm spike:q23`, [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q23/last-run.json). In each run the peer made one edit online first. `auth.offlineCredentials` changed nothing: with the read model the Switchboard doesn't use the token keep it controls.

| Run                         | Start offline | Connect after reload          | Owner's token offline | Offline edit                                                                   | After the network returns     |
| --------------------------- | ------------- | ----------------------------- | --------------------- | ------------------------------------------------------------------------------ | ----------------------------- |
| Restart, credentials off    | 3.5 s         | Signed in, "No workspace yet" | 200                   | On the Switchboard while offline; `renown_unreachable_kept_credentials` logged | No dead letter on either side |
| Restart, credentials on     | 3.4 s         | Signed in, "No workspace yet" | 200                   | The same                                                                       | No dead letter on either side |
| No restart, credentials off | (running)     | Signed in                     | 200                   | On the Switchboard while offline                                               | No dead letter on either side |
| No restart, credentials on  | (running)     | Signed in                     | 200                   | On the Switchboard while offline                                               | No dead letter on either side |

### The stock stack (2026-12-01)

| Run                         | Start offline | Connect after reload          | Owner's token offline | Offline edit                                                                                                                                             | After the network returns (60 s)            |
| --------------------------- | ------------- | ----------------------------- | --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| Restart, credentials off    | 3.4–4 s       | Signed in, "No workspace yet" | 401                   | Dead letter on the peer: `ChannelError[outbox]: GraphQL request failed: 401 Unauthorized`                                                                | Still a dead letter; not on the Switchboard |
| Restart, credentials on     | 3.4–4 s       | Signed in, "No workspace yet" | 200                   | The Switchboard took the push, then `Job … failed with fetch failed` and `Dead letter (… ChannelError[inbox]: Failed to apply operations: fetch failed)` | Not on the Switchboard; peer OUTGOING       |
| No restart, credentials off | (running)     | Signed in                     | 200                   | On the Switchboard while offline                                                                                                                         | —                                           |
| No restart, credentials on  | (running)     | Signed in                     | 200                   | On the Switchboard while offline                                                                                                                         | —                                           |

- The first run's e2e test saw an offline edit refused when no online edit came before it. That was Connect losing its remote, not the trust policy: a remote added in Connect is gone after a reload made before Connect's sync status for the drive reaches `SYNCED`. One online edit, or ten seconds of waiting, got it there. The test now waits for `SYNCED`.

## Why, from the installed source

- **Tokens.** `createRenownCredentialVerifier` (`@powerhousedao/reactor-api`) asks Renown for the credential behind a bearer token. With `auth.offlineCredentials`, a `keepingVerifier` keeps each verified credential in `${userData}/.ph/.credentials.json` and falls back to it when Renown gives no answer, "whatever its date". Without it, no answer means no credential and a 401.
- **Operations.** The Switchboard verifies each operation's signer through its reactor's trust policy, `createRenownTrustPolicy` (`@renown/sdk`), built by `getRenownTrustPolicyConfig` (`@powerhousedao/switchboard`). For the `remote` and `kept` sources that policy asks Renown and never reads the kept credentials, and its verdicts live in memory until the process ends. After a restart the lookup throws (`fetch failed`) and the job fails.
- **The `self` source.** With `auth.renown.source: "self"`, `getRenownTrustPolicyConfig` builds the trust policy on a `SwitchboardClient` whose transport is `executeSubgraphQuery("renown-read-model", …)`, and the token check is `createLocalCredentialVerifier` on the same transport. Boot fails unless a loaded package serves that subgraph. The trust policy sends `renownCredentials(input: { driveId, ethAddress, did, includeRevoked: true })` and verifies the binding and the EIP-712 proof of each row itself. The token check sends the same query with `includeRevoked: false` and drops expired rows.
- **No retry.** A job that fails on a lookup becomes a dead letter on the receiver's inbox, and nothing requeues it. `ISyncManager.requeueDeadLetter` exists, for inbox dead letters only.

## Options considered

- **Our read model behind `auth.renown.source: "self"` (chosen).** It covers both of the Switchboard's checks with one store, through a seam the Switchboard documents in its own error message, and needs no Powerhouse change. Sign-in stays the redirect to Renown: the store fills from the checks the Switchboard makes anyway.
- **`connect.renown.switchboardUrl` at the local Switchboard (chosen for the bot's writes).** Connect sends three queries there, all without a token: the trust policy's `renownCredentials` with `includeRevoked: true`, the Renown client's `renownCredentials` with `includeRevoked: false` after a redirect sign-in and on revalidation, and `renownUsers` for the profile. The read model answers the first two from Renown or the kept rows and passes the third through to Renown's `/api/profile`. `upsertUserProfile` and `issueCredential` come only with in-page sign-in, which Connect turns on only when `connect.renown.adapters` names an adapter: with none, `useRenownAuth().login` finds no wallet activator and opens the redirect, so sign-in is unchanged (`first-run.e2e.ts`, `host-key.e2e.ts`). The path `/graphql/renown-read-model` joins the exempt list, because Connect sends no token.
- **Our own trust policy from `hosts/desktop/`.** A plugin can't replace it: `transformServerOptions` returns the options view, and `initServer` builds the trust policy from `auth.renown` after the hooks. The `self` source is the supported way in.
- **`auth.offlineCredentials`.** Keeps tokens valid offline, not operations (the stock table).
- **Requeueing dead letters on reconnect.** With the read model, the edit never becomes a dead letter on the Switchboard. On the stock stack it wouldn't help either: Connect removed its remote, so nothing was dead-lettered. For the bot's writes it would give "late, not lost" at best, and Connect asking the read model makes it unnecessary.
- **A delegation statement carried in the bot's operations.** `@renown/sdk` verifies a signer that carries a `ph-delegation+jwt` statement from the statement alone, offline. In this version a statement may name only `PUBLISH_WORKFLOW` (`DELEGABLE_OPERATIONS`), so it can't carry `SET_DRIVE_NAME` or `ASSIGN_NUMBER`.
- **A Powerhouse change.** Not needed for the user's edits. The issues found are in the report of this run.

## The rule offline

- A member accepts a signer offline only with a credential it verified online and kept, for the same address and app key. The read model keeps a row only when it isn't revoked, names that key and that address, and carries a proof that address signed; the trust policy checks the proof again on every lookup.
- Renown's answer decides while it gives one: a credential it returns is kept, and an answer of none removes what was kept. No answer, the kept rows answer. The read model never returns a revoked row.
- A kept credential past its expiry still verifies its key's operations, since the operation check reads no date, but the token check drops it, so Connect can't sync with the local Switchboard after the expiry until the user signs in again. [04](../../specs/04-identity-and-access.md#offline-and-credential-expiry) keeps "Sign in again to keep working offline" and the block after expiry for that reason.

## Decision

- **Q23 passes** with the read model. README D13 holds without the fallback, and [04](../../specs/04-identity-and-access.md#offline-and-credential-expiry) states the offline behavior.
- **Writes the Switchboard signs: closed.** Connect reads credentials from the read model through `connect.renown.switchboardUrl`, and the Switchboard keeps the host key's delegation at approval, so the bot's writes made offline are applied in Connect while offline ([04](../../specs/04-identity-and-access.md#offline-and-credential-expiry), AC 04-21). Before, the lookup failed in Connect, `Dead letter (… ChannelError[inbox]: Failed to apply operations: Failed to fetch)` in its worker, and forty seconds after the double came back Connect still showed the old name.
- **A key the read model has no credential for is dropped silently in Connect.** Connect refuses the operation on load, with no dead letter and no error, as 02 records for a refused signer. Only a key the Switchboard verified online or kept at approval passes offline; a key that is neither, offline, loses its operations in Connect.

## Also observed

- **Connect removes a sync remote the Switchboard refuses at start.** On the stock stack, after the offline restart, Connect's remote for the drive was gone after the reload and didn't come back when the double did. A device whose token the local Switchboard refuses, as after an expiry offline, loses its remotes the same way.

- **The desktop Switchboard's own writes are refused by Connect.** A drive created on the Switchboard (its `system` drive, or one made through `createEmptyDocument`) carries operations signed by the Switchboard's key with no user. A Connect-shaped peer refuses them on load: `Signature refused … SIGNER_UNAUTHORIZED … key did:key:… may not sign as ""`. Until the host key is delegated (bootstrap step 8, Q26), nothing the desktop Switchboard writes as the bot reaches Connect. This is why the spike's drive is created on the peer.
- **Base-reducer mismatch.** A peer built with the project's flags creates base-reducer 3 documents (`undoV3` is unset, which means on), and holds them back from the desktop Switchboard: `Holding <id> from <remote>: it runs base-reducer 3, the peer supports 1, 2`. The spike's peer runs `undoV3: false`. Whether the real Connect and the desktop Switchboard disagree the same way needs a check before M1; setting `undoV3` explicitly in `connect.reactor.featureFlags`, which both members read, would settle it.
  - **Checked on the real desktop stack on 2026-12-01: no mismatch, no configuration change.** The real Connect and the desktop Switchboard both create base-reducer 3 documents with `undoV3` unset. The Switchboard's peer manifest, as Connect's sync manager stores it, lists `"base-reducer": [1, 2, 3]`. A drive Connect created reached the Switchboard, and a drive the Switchboard created as the bot reached Connect, both at base-reducer 3; Connect's worker logged no `Holding` line ([`host-key.e2e.ts`](../../../tests/e2e/desktop/host-key.e2e.ts)). The Node peer of the two-reactor harness, on the project's flags, still logs `Holding … the peer supports 1, 2` once at its first push, and the drive reaches the Switchboard anyway, so the hold doesn't last. Why that peer first counts the Switchboard as 1 and 2 wasn't checked. [`offline-start.e2e.ts`](../../../tests/e2e/desktop/offline-start.e2e.ts) now runs its peer on the project's flags.
- `connect.reactor.featureFlags` has no `undoV3` key, so the harness's `FeatureFlags` type doesn't accept it; the script passes it untyped.
