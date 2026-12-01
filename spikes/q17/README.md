# Q17: which sync model holds when two peers edit one document offline?

**Result on 6.3.0-dev.17: fails on two of four conditions.** Conflicting edits follow the timestamp model: operations are reordered by timestamp, reducers re-run, and the losing operation is stored with its error. But a 10,000-operation document didn't sync into a new peer: its operations went to the dead letter and the document stayed in `ERROR`. Run on 2026-12-01.

## Question

[13](../../docs/specs/13-open-questions.md) Q17, procedure in [16 "Spikes"](../../docs/specs/16-testing-and-verification.md#first-the-spikes-that-gate-m1): run two offline edits of one document (one must fail after the merge), a 500-autosave session, a 1,000-comment import, and an offline edit of a document that holds 10,000 registry operations, on two reactors. Record each peer's operations, errors, dead letters and sync status. Passes when reducers re-run in timestamp order, the losing operation is stored with an error, no document ends in `ERROR`, and the 10,000-operation document merges.

## Run it

```sh
pnpm spike:q17                 # about 6 minutes; writes last-run.json
Q17_SIZES=small pnpm spike:q17 # 50 autosaves, 100 comments, 1,000 registry operations
Q17_ONLY=4 pnpm spike:q17      # one fixture; writes last-run-fixture-4.json
```

The fixtures live in [`tests/sync/q17-fixtures.ts`](../../tests/sync/q17-fixtures.ts); the permanent suite [`tests/sync/q17.test.ts`](../../tests/sync/q17.test.ts) (`// AC 16-5`) runs them in `pnpm test`, with a 1,000-operation registry document unless `TL_SYNC_FULL=1`.

## Setup

- A Switchboard (the owner) and two client peers, Alice and Bob, each built as Connect builds its reactor and signing as its own Renown-double identity. The four enforcement flags are on everywhere. They sync through the `gql` channel; a peer goes offline when its link drops every request ([two-reactor harness](../../tests/harness/two-reactors/README.md)).
- The throwaway model from [`spikes/q18/model/`](../q18/model/). `SET_TEXT` takes the revision it was based on and throws `StaleRevision` on a mismatch, as ticket descriptions will.
- Inputs come from the seed generator (`q17Inputs(17)`, `registryBatches(17, n)`).

| Fixture                      | Steps                                                                                                                                                                            |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Two offline edits         | Text at revision `base` on every peer. Both go offline. Alice sets the text from `base`, then Bob does (a later timestamp). Bob reconnects and syncs, then Alice.                |
| 2. 500-autosave session      | Alice, offline, saves the text 500 times, each from the previous revision. After the 251st save, Bob (online) increments the counter. Alice reconnects.                          |
| 3. 1,000-comment import      | Alice, offline, edits the text once. Bob (online) then imports 1,000 comments (items) in batches of 100. Alice reconnects.                                                       |
| 4. 10,000-operation document | The Switchboard creates a document and adds 10,000 registry entries in batches of 250. Both peers sync it. Alice, offline, edits the text; Bob adds one entry. Alice reconnects. |

## Observed

From [`last-run.json`](last-run.json). "skips" lists each stored operation that re-applied earlier ones, by how many it replaced.

| Fixture | Side        | Operations | Skips   | Errors                                             | Dead letters | Status     | End state                          |
| ------- | ----------- | ---------- | ------- | -------------------------------------------------- | ------------ | ---------- | ---------------------------------- |
| 1       | Switchboard | 4          | 1       | 1: Bob's `SET_TEXT`, "Text is at alice, not base." | 0            | `SYNCED`   | Alice's text                       |
| 1       | Alice       | 3          | none    | 1: the same                                        | 0            | `SYNCED`   | Alice's text                       |
| 1       | Bob         | 4          | 1       | 1: the same                                        | 0            | `SYNCED`   | Alice's text                       |
| 2       | Switchboard | 503        | 1       | 0                                                  | 0            | `SYNCED`   | save 500, counter 1                |
| 2       | Alice       | 751        | 249     | 0                                                  | 0            | `SYNCED`   | save 500, counter 1                |
| 2       | Bob         | 505        | 1, 1, 1 | 0                                                  | 0            | `SYNCED`   | save 500, counter 1                |
| 3       | Switchboard | 2,002      | 1,000   | 0                                                  | 0            | `SYNCED`   | Alice's text, 1,000 items          |
| 3       | Alice       | 1,002      | none    | 0                                                  | 0            | `SYNCED`   | the same                           |
| 3       | Bob         | 2,002      | 1,000   | 0                                                  | 0            | `SYNCED`   | the same                           |
| 4       | Switchboard | 10,000     | none    | 0                                                  | 0            | `OUTGOING` | 10,000 items, neither offline edit |
| 4       | Alice       | 1          | none    | 0                                                  | 2            | `ERROR`    | only her own edit                  |
| 4       | Bob         | 1          | none    | 0                                                  | 2            | `ERROR`    | only his own entry                 |

- **Fixture 1** is the timestamp model: Bob's edit reached the Switchboard first, yet Alice's older edit was put before it, Bob's was applied again and failed with `StaleRevision`, and every peer ended on Alice's text. No dead letter, no `ERROR`.
- **Fixtures 2 and 3** merged cleanly. Each re-applied operation is stored again, so the histories differ in length between peers while the states agree. In fixture 3 one merge re-applied 1,000 operations (`MAX_SKIP_THRESHOLD` is 1,000) and succeeded.
- **Fixture 4** never merged. Each peer's first page of the document failed to load: `Failed to apply operations: The operation was aborted due to timeout`, the reactor's job timeout (`DEFAULT_JOB_TIMEOUT_MS`, 30 s, which Connect's reactor also uses). Each peer has two dead letters for it (`errorSource: inbox`, `errorType: UNCLASSIFIED`), the document went to `ERROR` on both peers, the offline edits stayed on their peers, and the Switchboard kept its operations waiting (`OUTGOING`). A second run of fixture 4 alone, with less else running on the machine, gave the same result ([`last-run-fixture-4.json`](last-run-fixture-4.json)). With 1,000 registry operations it merged (`Q17_SIZES=small`). The machine is a 7.6 GB laptop shared with other jobs, not the reference runner of 16.
- Time per fixture: 5 s, 21 s, 39 s and 298 s.

## Decision

- The conflict model is the timestamp model: reducers re-run in timestamp order and the loser is stored with its error. 05's reducer-error path, 07's "earlier edit wins" and the `StaleRevision` UX stand.
- The dead-letter model also holds, for operations a peer can't apply. Per the fallback, [02 "Concurrency"](../../docs/specs/02-architecture.md#concurrency) is rewritten to both mechanisms, the dead-letter paragraph of [05 "Changes that didn't apply"](../../docs/specs/05-tickets.md#changes-that-didnt-apply) applies alongside the reducer-error one, [07 "Edits that lose after sync"](../../docs/specs/07-plans.md#edits-that-lose-after-sync) records the confirmed ordering, and [03](../../docs/specs/03-domain-model.md#schema-evolution-and-document-growth) notes that budgets count re-applied operations.
- A document can get stuck in `ERROR`. The docs' `requeueDeadLetter` and `clearDeadLetter` are the levers; the spike didn't call them.
- The project document, which carries one registry operation per ticket (P14, P32), reaches the size that failed here. That goes back to the product owner with this result before M1.
