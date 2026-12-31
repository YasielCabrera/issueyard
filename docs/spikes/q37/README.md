# Q37: an offline write synced after its credential expired

**Result on 6.3.0-dev.17: depends on one answer of the real Renown, not yet known.** The reactor checks no date. A receiver accepts an operation when Renown, asked at sync time, returns a credential that binds the signing key to the address, whatever that credential's expiry. With a Renown that still returns an expired credential, both offline writes are accepted, for all three signers. With one that answers 404 once the credential expired, both are refused, the write made before the expiry too, until the key gets a new credential. Run on 2026-12-01 with the Renown double.

What the real `https://www.renown.id` answers for an expired credential is step 1d of the [wallet checklist](../wallet-checklist.md).

## Question

[13](../../specs/13-open-questions.md) Q37, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#second-the-spikes-that-gate-the-m0-shell-and-sign-in): with the clock seam, one write before the credential expires and one after, both offline, synced after the expiry. Repeat with the device credential and the bot credential. Passes when the owner accepts both writes, for all three credentials.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q37), where they still live.

```sh
pnpm spike:q37          # all signers, about six minutes
pnpm spike:q37 bot      # one signer: user, device or bot
```

It prints one line per run and writes [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q37/last-run.json).

## Setup

- The [two-reactor harness](../../../tests/harness/two-reactors/): an in-process Switchboard with the four enforcement flags, signed in as the bot `q37-bot`, and a client peer built as Connect builds its reactor. The throwaway model of [`docs/spikes/q18`](../q18/).
- The [Renown double](../../../tests/harness/renown/) issues 7-day credentials, the SDK's default lifetime.
- **Time.** Powerhouse and the Renown SDK read `Date.now()` directly, so the clock seam (`TestClock`) drives a shim that shifts the process's `Date` by the clock's offset. Timers keep real time, and nothing sleeps for days.
- Per run: day 0, online, the bot creates a drive and a document and the peer pulls them. The peer goes offline. Day 1, the signer writes A (`INCREMENT by 1`). Day 8, after the expiry, it writes B (`by 100`). The peer comes back online and both sides settle.
- Signers. **user**: the peer's own key. **device**: a second key delegated to the same address (identity kind `device`), standing in for a device Switchboard that signs. **bot**: the Switchboard's key; its writes are read by a Connect that starts after the expiry, because the first peer cached the bot key's verdict on day 0.
- The double's answer for an expired credential. **hide**: 404, which is what the SDK's own Switchboard-backed credential source does (`getCredential` drops expired rows). **serve**: it returns the credential. **renewed**: hide, but the key got a new credential before the sync, as a sign-in after coming back online gives it.
- Switchboard auth: off, and on with `requireAuthenticatedCaller` and `auth.offlineCredentials`, as a desktop that turns that setting on would run.

## Observed

| Signer | hide                                                                                                  | serve            | renewed          |
| ------ | ----------------------------------------------------------------------------------------------------- | ---------------- | ---------------- |
| user   | A and B refused on load by the Switchboard: `SIGNER_UNAUTHORIZED … key did:key:… may not sign as 0x…` | A and B accepted | A and B accepted |
| device | Same as user                                                                                          | A and B accepted | A and B accepted |
| bot    | A and B refused by the Connect started after the expiry, the same error                               | A and B accepted | A and B accepted |

The auth setting changed nothing in any cell: the outcome is decided by the operation's signer check, not by the token.

## Why, from the installed source

`createRenownTrustPolicy` in `@renown/sdk` decides whether a key may sign as an address. It fetches the credentials issued for that key (`/api/auth/credential` over REST, or `getIssuedCredentials` from a Switchboard source), checks that one binds the key to the address and that its EIP-712 proof verifies, and remembers the verdict for the life of the process. It reads neither the credential's `expirationDate` nor the operation's time. So the answer depends only on what the credential source returns at the moment of the check:

- The REST helpers that verify bearer tokens (`fetchDelegationCredentialRest`) drop an expired credential on the client side. The trust policy's own REST fetch doesn't.
- The Switchboard-backed source's `getCredential` filters expired rows, but `getIssuedCredentials`, which the trust policy calls, includes them.
- `verifyDelegation` (statements carried in the operation, used by the agent delegations of [10](../../specs/10-agent-api.md)) is the one place that compares the signing time with a validity window, and it does so offline.

A consequence beyond Q37's question: with hide, any reactor that checks the key for the first time after the expiry, such as a Connect started on a new device, refuses every operation that key ever signed, including ones made long before. A renewal for the same key makes them all verify again.

## Decision

- **Not decided by this run.** If the real Renown returns expired credentials (serve), Q37 passes and 04's main path holds. If it answers 404 (hide), Q37 fails, and 13's fallback applies: "Sign in again to keep working offline" from 3 days before expiry, edits blocked after expiry until a new sign-in. The renewed column shows that the sign-in after coming back online is enough, because Connect keeps its key: everything that key signed offline is accepted once it holds a new credential.
- Whatever the answer, a device that stays offline past the expiry and then syncs needs its user to sign in again before its writes reach a receiver that hasn't cached the key. The renewal banner of 12 §4.4 covers this case.
