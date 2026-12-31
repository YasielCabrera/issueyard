# Q27: processors on a replica, and an app-key check for authoritative work

**Result on 6.3.0-dev.17: passes on a host-built replica, with two findings.** On the replica from [Q26](../q26/README.md), the processors receive the replicated drive's operations as they do on the owner. When the two sides' documents converge, the index's rows equal the owner's, except the local `head_index`. The app-key check kept the replica's authoritative processor from dispatching anything, while the owner's dispatched for every trigger. The two findings: under the settings of 14 §3, one document that a Connect creates through the replica is refused, and the refusal takes the other documents' pushes in the same batch with it. And a claim by operation id alone loses the operations that a merge re-delivers at a new index. A stock Switchboard can't replicate (Q26), so it has no replicated drive to index. Run on 2026-12-01.

## Question

[13](../../specs/13-open-questions.md) Q27, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#third-the-spikes-that-gate-their-own-milestone): on a replica, count the operations `issue-index` receives for a replicated drive and compare its rows with the owner's. Run the authoritative processors there with the app-key check. Passes when the replica's index equals the owner's and the replica dispatches no bot operation. The brief adds: include documents created on the owner, documents created by the replica's Connect, and operations that a merge re-orders.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q27), where they still live.

```sh
pnpm spike:q27
```

It takes about a minute and a half, runs two configurations in turn, prints the report and writes it to [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q27/last-run.json). Every Switchboard, peer and data directory it starts is stopped and removed before it exits.

## Setup

- **The owner**: an in-process Switchboard ([harness](../../../tests/harness/switchboard/)) with the four flags on, the hosted `auth` settings of [14 §3](../../specs/14-security.md#3-settings-per-shape) and one operator in `admins`, signed in as `q27-owner-bot`. Renown is the [Renown double](../../../tests/harness/renown/).
- **The replica**: the host-built replica of [Q26](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q26/replica.ts) (`connect` channel scheme, JWT handler), its key delegated to Alice's address as a device, with Alice in `admins`. It adds a remote for the owner's drive. Alice's Connect (a client peer built as Connect builds its reactor) attaches to the replica. The operator grants Alice WRITE on the drive in the owner's tables.
- **[`processor.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q27/processor.ts)**, loaded on both Switchboards. The factory reads `module.host.key` and keys everything it reports by it, because both Switchboards run in one process.
  - **The index** (`Q27Index`), built as [Q31](../q31/README.md) describes: a `RelationalDbProcessor` whose `getNamespace` returns one name for every drive, `startFrom: "beginning"`. Each operation is claimed in `index_claims` in the same transaction that writes its row. A row per document holds the drive (from the `document-indexer` read model), the counter, the items, the text and `head_index`. It is written from the operation's `resultingState` only when the operation's index is above the row's `head_index`, as `issue-index` keeps `head_operation_index`. The claim key is the operation id **and** its index; see "Claim by id" below.
  - **The authoritative processor** (`Q27Bot`): on an `ADD_ITEM` whose label starts with `q27-trigger:`, it compares `module.host.key` with the key stored in the document's `text` field. That field stands in for `workspace.switchboard.appKey`, and every document stores the owner's key there. Only on a match does it dispatch `RENAME_ITEM` to "answered by the bot" with `module.dispatch`.
- **Documents**:
  - **owner-created**: the owner's bot creates it in the drive, with a policy granting read and execute to Alice and the bot, the owner's key in `text`, an `INCREMENT`, and trigger item `a1`.
  - **client-created**: Alice's Connect creates it through the replica, with the same policy, the owner's key in `text`, an `INCREMENT` and trigger item `b1`.
  - **A merge**: the replica is cut off from the owner (the script fails `fetch` to the owner's origin). Alice's Connect runs `INCREMENT` by 10 and adds trigger `a2` on the owner-created document. Then the owner's bot runs `INCREMENT` by 100. Then Alice runs `INCREMENT` by 1000. On reconnection each side receives operations older than some of its own, so both reshuffle.
- **Two configurations**, each on fresh Switchboards: the settings of 14 §3, and a labelled variant with `defaultProtection: false` on both Switchboards. Q3 already offers that setting as the way members create documents through sync.

## Observed

### Settings of 14 §3

| Measure                                       | Owner                         | Replica                                        |
| --------------------------------------------- | ----------------------------- | ---------------------------------------------- |
| Index instances                               | 1                             | 1                                              |
| Operations the index received, owner-created  | 5                             | 7                                              |
| Operations the index received, client-created | none (the owner never got it) | 3                                              |
| Owner-created document, counter               | 101                           | 1011                                           |
| Bot decisions                                 | 1 trigger (`a1`), dispatched  | 3 triggers (`a1`, `b1`, `a2`), none dispatched |
| Index rows match the side's own documents     | Yes                           | Yes                                            |
| Rows equal across the two sides               | No                            |                                                |

The replica's pushes failed. The client-created document's `CREATE_DOCUMENT` was refused (`Forbidden: insufficient permissions to execute operation "CREATE_DOCUMENT" on this document`), as [Q3](../q03/README.md) found for a member under `defaultProtection`. The same refusal went to the replica's dead letters for the owner-created document's and the drive's operations, which were pushed in the same batch. Alice's increments on the owner-created document never reached the owner, and her trigger `a2` was never answered. The owner's answer to `a1` did reach the replica. Each index is faithful to its own Switchboard's documents. The documents themselves diverged.

### Variant: `defaultProtection` off

| Measure                                                     | Owner                    | Replica                  |
| ----------------------------------------------------------- | ------------------------ | ------------------------ |
| Operations the index received, owner-created (distinct ids) | 11 (9)                   | 12 (9)                   |
| Operations the index received, client-created               | 4                        | 4                        |
| Delivered again with a known id at a new index              | 2                        | 3                        |
| Global operations with `skip` > 0, owner-created            | 2                        | 1                        |
| Counter, owner-created / client-created                     | 1111 / 2                 | 1111 / 2                 |
| Bot decisions                                               | 3 triggers, 3 dispatched | 3 triggers, 0 dispatched |
| Index rows match the side's own documents                   | Yes                      | Yes                      |
| Rows equal across the sides, ignoring `head_index`          | Yes                      |                          |
| `head_index` of the owner-created row                       | 10                       | 11                       |

Both documents converged, every trigger was answered once by the owner's bot, and both indexes hold the same two rows: same drive, counter, items (`a1`, `a2` and `b1` each "answered by the bot") and text. `head_index` differs because a reshuffle stores a different number of operations on each side (11 and 12 global operations here). An operation's index is a local fact, not a shared one.

### Claim by id

In the first runs the claim key was the operation id alone, as [02 "Processor instances"](../../specs/02-architecture.md#processor-instances) prescribes. A reshuffle delivers an operation again with the same id, a new index and a new `resultingState`. The claim skipped it, so the owner's row kept a state the document no longer had (trigger `a2` unanswered while the document showed it answered). In that run the owner's index received 11 operations with 9 distinct ids and skipped 2. With the claim keyed by id and index, every row matched its document in every run since.

## Decision

- **Q27 passes for the processors** on the host-built replica of Q26. The replica's processors receive the replicated drive's operations as the owner's do: one instance, every operation, re-deliveries after a reshuffle included. The index equals the owner's once the documents do. The app-key check (`module.host.key` against the stored owner key) kept every bot operation on the owner: 0 dispatches on the replica in both configurations, 4 on the owners. On a stock Switchboard there is nothing to index, because Q26 found that it can't replicate.
- **Under 14 §3, a document created by a Connect behind a replica breaks that replica's sync for other documents.** The refused `CREATE_DOCUMENT` is dead-lettered together with the other documents' operations in the push. Those documents then hold back further operations until the dead letters are cleared. With replicas, creation must go through an owner mutation, or `DEFAULT_PROTECTION` is off (Q3's finding 2). Whether a Connect attached directly to the owner hits the same batch failure wasn't checked here.
- **The index can't claim by operation id alone.** It must treat a re-delivery at a new index as new work (claim by id and index, or compare against `head_operation_index` without a claim). `head_operation_index` is per Switchboard and must never be compared across Switchboards. For side-effect work, the claim by id stays right: answering a trigger twice is the failure there. This changes rule 2 of [02 "Processor instances"](../../specs/02-architecture.md#processor-instances) for `issue-index`; this spike doesn't edit it.
- If the product owner ships the minimum topology, these results matter only for the owner's own index (the claim finding). The decision is the product owner's at M0 exit.

## Notes

- Bot dispatch statuses are `PENDING` when `dispatch.execute` returns; the answers were later read from the documents on both sides.
- The settings-of-14-§3 run never reaches its settle condition (the documents diverge), so it waits its full 30 seconds.
