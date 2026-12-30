# Q7: a route submits an action signed by the agent's key

**Result on 6.3.0-dev.17: passes.** A route on `module.http` prepares an action, a client signs it with a delegated agent key, and the route submits it through `module.dispatch` into a `v2-required` document. The operation is stored with the agent's address and key as the signer, under the four flags alone and under the hosted settings of [14 §3](../../specs/14-security.md#3-settings-per-shape). It is also accepted when two operations landed on the document between prepare and submit, with one finding: the signed timestamp places the agent's operation before them, and the reactor re-applies them after it. Run on 2026-12-02.

## Question

[13](../../specs/13-open-questions.md) Q7, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#third-the-spikes-that-gate-their-own-milestone): a route prepares an action, a client signs it with a delegated key, and the route submits it under `createSignaturePolicy: v2-required`. Repeat after another operation landed on the document between prepare and submit. Passes when both are stored with the delegated key as the signer.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q07), where they still live.

```sh
pnpm spike:q07
```

It takes about 20 seconds, prints the report and writes it to [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q07/last-run.json). Ids, keys and timestamps are fresh on every run; the outcomes are the same.

## Setup

- An in-process Switchboard ([harness](../../../tests/harness/switchboard/)) with PGlite and the four flags on, signed in as `q07-bot`, with Renown replaced by the [double](../../../tests/harness/renown/). `createSignaturePolicy` is the default; the run reads the document's header and finds `protocolVersions.signature: 2`, which is `v2-required`.
- [`processor.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q07/processor.ts): a factory whose outer function registers two routes on `module.http`, as the MCP route of [10](../../specs/10-agent-api.md#transport) would be:
  - `q07/prepare {by}` returns an unsigned `INCREMENT` action of the throwaway model ([`tests/harness/spike-model/`](../../../tests/harness/spike-model/)) with its id and timestamp.
  - `q07/submit {documentId, action}` passes the action, as the client sent it, to `module.dispatch.execute`.
- The client signs with the agent identity's `RenownCryptoSigner`, as Connect's signer does: `signer.signAction(action, actionSigningTarget(action, documentId, "main"))`, and `context.signer` set to `actionSignerIdentity(signer)` with that signature (both from `@powerhousedao/shared/document-model`). The agent key has a Renown credential that binds it to the agent's address.
- Two variants, each on a fresh Switchboard:
  - **flags only**: `auth.enabled` false.
  - **hosted**: `AUTH_ENABLED`, `RESOLVE_CALLER_IDENTITY`, `DOCUMENT_PERMISSIONS_ENABLED`, `DEFAULT_PROTECTION` off, `REQUIRE_AUTHENTICATED_CALLER`, one operator in `ADMINS`, and the project's `reactor-writes` plugin. The routes are called with the agent's bearer token.
- Five cases on one spike document the bot created in a drive:
  1. Agent-signed, nothing between prepare and submit.
  2. Agent-signed, with two bot `INCREMENT`s landed between prepare and signing.
  3. Control: agent-signed, then the input changed.
  4. Control: signed by a key Renown has no credential for.
  5. Control: unsigned, so the Switchboard signs.

## Observed

The same in both variants:

| Case                           | Job          | Stored signer                               | Error                                                                  |
| ------------------------------ | ------------ | ------------------------------------------- | ---------------------------------------------------------------------- |
| 1. Agent-signed                | `READ_READY` | agent address and key, `v2:`                | none                                                                   |
| 2. Agent-signed, 2 ops between | `READ_READY` | agent address and key, `v2:`                | none                                                                   |
| 3. Input changed after signing | `FAILED`     | not stored                                  | `Invalid signature … [HASH_MISMATCH]`                                  |
| 4. Key without a credential    | `FAILED`     | not stored                                  | `Invalid signature … [SIGNER_UNAUTHORIZED]: key … may not sign as 0x…` |
| 5. Unsigned                    | `READ_READY` | the bot's address and the Switchboard's key | none                                                                   |

- The final counter was 215 in both variants: 5 + 5 + 100 + 100 + 5. Every accepted operation applied once.
- **Case 2 reorders.** The prepared action carries the prepare time. After submit the global log was: index 1 and 2, the two bot operations; index 3, the agent's operation with `skip: 2`; index 4 and 5, the two bot operations again, with the same operation ids and action ids. The agent's operation sorts by its timestamp before operations that landed after prepare, and the reactor re-runs their reducers after it, as [Q17](../q17/README.md) found for sync.
- The route got no error from `dispatch.execute`; it returns a job (`PENDING`), and a refused signature shows only in the job's final status.

## Why

From the installed source:

- `signAction` in `@powerhousedao/reactor` returns "an action already signed under a key … unchanged", so the dispatch path signs only unsigned actions and keeps the agent's signature.
- The job verifies every signature (`verifyActionSignature`): the v2 hash, then the trust policy's binding of key to address, which asks Renown. That is what refuses cases 3 and 4.
- The v2 preimage (`actionPreimageV2` in `@powerhousedao/shared`) covers the document id, branch, scope, type, action id, timestamp, input and signer. It has no previous state hash, so operations landing in between don't invalidate the signature. It does cover the timestamp, so the route can't restamp a prepared action at submit.

## Decision

- **Passes. The signed design of [10 "Signing writes"](../../specs/10-agent-api.md#signing-writes) is built, and its "If agents can't sign their writes" variant is not.** 10, 02, 03, 08 and 14 are changed to say so.
- **A batch is refused when its documents changed since prepare.** Because an agent's operation keeps its prepare time, a commit up to 60 seconds late would place it before a member's edit made in that window, and the member's edit would re-run against the agent's change (a description edit then fails with `StaleRevision`). The route therefore records each document's head at prepare, and `iy_commit` refuses the batch with `prepare_expired` when a head moved; the bridge retries the original call once, as it does for an expired batch. 10 is changed to say so.
