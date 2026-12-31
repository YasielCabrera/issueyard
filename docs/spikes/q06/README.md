# Q6: does a processor receive operations stored with a reducer error or a denied verdict?

**Result on 6.3.0-dev.17: passes for every stored operation.** A processor's `onOperations` receives an operation whose reducer threw, with the message in `operation.error`. It also receives an operation a grant denied, with the verdict in `operation.deniedReason`. One case is outside the question as posed: a write that the receiving reactor denies at dispatch is never stored, so no processor sees it. Run on 2026-12-01.

## Question

[13](../../specs/13-open-questions.md) Q6, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#first-the-spikes-that-gate-m1): dispatch one operation whose reducer throws and one that a grant denies, and log what a processor receives for each. Passes when the processor receives both, with the error or the verdict.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q06), where they still live.

```sh
pnpm spike:q06
```

It takes about a minute, prints the report and writes it to [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q06/last-run.json).

## Setup

- **Switchboard**: the same settings as [Q2](../q02/README.md#setup), with the four flags on, signed in as `q06-bot`. It loads the throwaway model of [`tests/harness/spike-model/`](../../../tests/harness/spike-model/) and [`processor.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q06/processor.ts) as a package.
- **Processor**:
  - Filter: `issueyard/spike`, every scope, branch `main`; `startFrom: "beginning"`, `replayState: "exact"`.
  - For each operation it logs the `onOperations` call number, every key of `operation` and of `context`, `operation.error`, `operation.deniedReason`, the signer, and the counter in `context.resultingState`.
- **Documents** in one drive, both created by the bot:
  - "open": no policy.
  - "guarded": a policy that lets Alice execute on `global`, anyone read, and the bot execute on `auth` only.
- **Peers**, each built as Connect builds its reactor and granted `WRITE` in the permission tables:
  - Alice, with the flags on.
  - "raw", with the four flags off, so its own reactor applies what it writes and the Switchboard decides on load.

## Observed

| Write                                                                               | Stored on the Switchboard                                                                                                          | `onOperations`                                                                             |
| ----------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| The bot `ADD_ITEM a` twice, on "open"                                               | the second with `error: "Item a exists."`                                                                                          | called; `error: "Item a exists."`, `deniedReason: null`                                    |
| Alice `ADD_ITEM a`, synced up (her copy lacked item `a`, so her reactor applied it) | `error: "Item a exists."`                                                                                                          | called; the same fields                                                                    |
| Alice `INCREMENT 10`, on "guarded"                                                  | applied                                                                                                                            | called; `error: null`, `deniedReason: null`, counter 10                                    |
| raw `INCREMENT 100`, synced up, on "guarded"                                        | `deniedReason: "no grant permits this operation"`                                                                                  | called; `error: null`, `deniedReason: "no grant permits this operation"`, counter still 10 |
| The bot `INCREMENT 1`, on "guarded" (no grant)                                      | not stored; the write handle rejected with `JobFailedError: Authorization denied: … may not execute INCREMENT in scope "global" …` | not called                                                                                 |

- A delivered operation has the keys `action`, `deniedReason`, `error`, `hash`, `id`, `index`, `skip` and `timestampUtcMs`. Its context has `branch`, `documentId`, `documentType`, `ordinal`, `resultingState` and `scope`.
- `deniedReason` is one of the reactor's reasons: "no grant permits this operation", "denied by grant", "auth policy version unsupported" or "document deleted" (`refusalReason` in `@powerhousedao/reactor`).
- A denied operation's `resultingState` is the state before it, because the denial changed nothing.
- Each write arrived in its own `onOperations` call.
- The processor also received the `document` scope's `CREATE_DOCUMENT` and `UPGRADE_DOCUMENT`. The bot's `CREATE_DOCUMENT` carries `signing.publicKey: {}`: a document the Switchboard creates has no creator ([Q2](../q02/README.md#4-a-drive-policy-and-new-documents)).
- The first attempt at this run gave "guarded" a policy without an `auth`-scope grant. That `INITIALIZE_AUTH` was stored with the error "Initial grants include no reachable grant permitting execute on the auth scope", and the processor received it with that `error`.
- The source agrees with the run: processor delivery filters by `documentType`, `scope`, `branch` and `documentId` only (`matchesFilter`), never by `error` or `deniedReason`.
- Not explained: the "open" document never reached the peers' copies. The Switchboard reported it `OUTGOING` and the peers `SYNCED`. That is why Alice's duplicate `ADD_ITEM` applied on her reactor. Q2 saw the same; it is recorded there.

## Decision

- **`edit_not_applied` can come from the owner's processor.** A `StaleRevision` from a merge is stored with `error` and reaches the notifier, as [11 "How the notifier works"](../../specs/11-notifications-and-dashboards.md#how-the-notifier-works) assumes. A verdict after sync reaches it as `deniedReason`, so a notifier can also tell a member that a change was reverted because their access changed. The fallback in 13's "If no" column (only the client's journal) is not needed.
- **A notifier must read both fields.** Skip-rules such as "operations that carry an error are skipped" must also skip operations whose `deniedReason` is set. Otherwise a denied operation counts as applied.
- **A denial at dispatch is invisible to processors.** It isn't stored: a member's own enforcing reactor refuses the write, or the bot's does. [05 "Changes that didn't apply"](../../specs/05-issues.md#changes-that-didnt-apply) still needs the client's journal for those, through the error the write or dispatch call returns.
