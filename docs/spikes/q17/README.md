# Q17: which sync model holds when two peers edit one document offline?

**Result on 6.3.0-dev.17: fails on two of four conditions.** Conflicting edits follow the timestamp model: operations are reordered by timestamp, reducers re-run, and the losing operation is stored with its error. But a 10,000-operation document didn't sync into a new peer: its operations went to the dead letter and the document stayed in `ERROR`. Run on 2026-12-01.

**Re-run of fixture 4 on a quiet machine ([below](#re-run-of-fixture-4-on-a-quiet-machine)): the failure is a limit, not the machine, and the first run's harness overstated it.** It failed the same way with nothing else building or testing. But the harness peer's job timeout is 30 s, while Connect's reactor gets 270 s from its storage. With Connect's storage, a 5,000-entry document merged and a 10,000-entry one raised no dead letter, but it was still loading after 29 minutes. What decides it is the time one load job takes, which grows with the size of the document's state.

## Question

[13](../../specs/13-open-questions.md) Q17, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#first-the-spikes-that-gate-m1): run two offline edits of one document (one must fail after the merge), a 500-autosave session, a 1,000-comment import, and an offline edit of a document that holds 10,000 registry operations, on two reactors. Record each peer's operations, errors, dead letters and sync status. Passes when reducers re-run in timestamp order, the losing operation is stored with an error, no document ends in `ERROR`, and the 10,000-operation document merges.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q17), where they still live.

```sh
pnpm spike:q17                 # about 6 minutes; writes last-run.json
Q17_SIZES=small pnpm spike:q17 # 50 autosaves, 100 comments, 1,000 registry operations
Q17_ONLY=4 pnpm spike:q17      # one fixture; writes last-run-fixture-4.json
```

The fixtures live in [`tests/sync/q17-fixtures.ts`](../../../tests/sync/q17-fixtures.ts); the permanent suite [`tests/sync/q17.test.ts`](../../../tests/sync/q17.test.ts) (`// AC 16-5`) runs them in `pnpm test`, with a 1,000-operation registry document unless `ISSUEYARD_SYNC_FULL=1`.

## Setup

- A Switchboard (the owner) and two client peers, Alice and Bob, each built as Connect builds its reactor and signing as its own Renown-double identity. The four enforcement flags are on everywhere. They sync through the `gql` channel; a peer goes offline when its link drops every request ([two-reactor harness](../../../tests/harness/two-reactors/README.md)).
- The throwaway model from [`tests/harness/spike-model/`](../../../tests/harness/spike-model/). `SET_TEXT` takes the revision it was based on and throws `StaleRevision` on a mismatch, as issue descriptions will.
- Inputs come from the seed generator (`q17Inputs(17)`, `registryBatches(17, n)`).

| Fixture                      | Steps                                                                                                                                                                            |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Two offline edits         | Text at revision `base` on every peer. Both go offline. Alice sets the text from `base`, then Bob does (a later timestamp). Bob reconnects and syncs, then Alice.                |
| 2. 500-autosave session      | Alice, offline, saves the text 500 times, each from the previous revision. After the 251st save, Bob (online) increments the counter. Alice reconnects.                          |
| 3. 1,000-comment import      | Alice, offline, edits the text once. Bob (online) then imports 1,000 comments (items) in batches of 100. Alice reconnects.                                                       |
| 4. 10,000-operation document | The Switchboard creates a document and adds 10,000 registry entries in batches of 250. Both peers sync it. Alice, offline, edits the text; Bob adds one entry. Alice reconnects. |

## Observed

From [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q17/last-run.json). "skips" lists each stored operation that re-applied earlier ones, by how many it replaced.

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
- **Fixture 4** never merged. Each peer's first page of the document failed to load: `Failed to apply operations: The operation was aborted due to timeout`, the reactor's job timeout (`DEFAULT_JOB_TIMEOUT_MS`, 30 s, which Connect's reactor also uses). Each peer has two dead letters for it (`errorSource: inbox`, `errorType: UNCLASSIFIED`), the document went to `ERROR` on both peers, the offline edits stayed on their peers, and the Switchboard kept its operations waiting (`OUTGOING`). A second run of fixture 4 alone, with less else running on the machine, gave the same result ([`last-run-fixture-4.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q17/last-run-fixture-4.json)). With 1,000 registry operations it merged (`Q17_SIZES=small`). The machine is a 7.6 GB laptop shared with other jobs, not the reference runner of 16.
- Time per fixture: 5 s, 21 s, 39 s and 298 s.

## Decision

- The conflict model is the timestamp model: reducers re-run in timestamp order and the loser is stored with its error. 05's reducer-error path, 07's "earlier edit wins" and the `StaleRevision` UX stand.
- The dead-letter model also holds, for operations a peer can't apply. Per the fallback, [02 "Concurrency"](../../specs/02-architecture.md#concurrency) is rewritten to both mechanisms, the dead-letter paragraph of [05 "Changes that didn't apply"](../../specs/05-issues.md#changes-that-didnt-apply) applies alongside the reducer-error one, [07 "Edits that lose after sync"](../../specs/07-plans.md#edits-that-lose-after-sync) records the confirmed ordering, and [03](../../specs/03-domain-model.md#schema-evolution-and-document-growth) notes that budgets count re-applied operations.
- A document can get stuck in `ERROR`. The docs' `requeueDeadLetter` and `clearDeadLetter` are the levers; the spike didn't call them.
- The project document, which carries one registry operation per issue (P14, P32), reaches the size that failed here. That goes back to the product owner with this result before M1.

## Re-run of fixture 4 on a quiet machine

Run on 2026-12-01 and 2026-12-02 by one agent, one run at a time, with no other build, test or agent running. Script [`rerun.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q17/rerun.ts); records in [`last-run-rerun.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q17/last-run-rerun.json), each with the machine's state when its batch started.

```sh
pnpm spike:q17-rerun                                      # the matrix below: about 5 hours
Q17R_PLAN=baseline:2500x3,connect-storage:5000 pnpm spike:q17-rerun
Q17R_APPEND=1 Q17R_PLAN=baseline:1000x3 pnpm spike:q17-rerun   # add records to the file
```

Each run starts a fresh process with a Switchboard and two peers (alice, bob), as fixture 4 does: the Switchboard writes N registry entries in jobs of 250 while both peers are attached, alice edits offline, bob adds one entry, alice reconnects. Then a third peer (carol) attaches the drive after everything is written: the cold join of a new device. Last, every dead letter left on alice and bob is requeued with `requeueDeadLetter`. Every wait is capped (10 minutes for a sync, 30 minutes for a run), and a run stopped at a cap keeps what it reached. The script gained that partway through: the first baseline and the first Connect-storage run at 10,000 record only the step they reached, and the first batch waited longer before giving up.

### Machine

| Fact                  | Value                                                                                                                                                          |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CPU                   | Intel Core 7 150U, 10 cores, 12 threads                                                                                                                        |
| RAM                   | 7.6 GB; 2.7 to 4.4 GB available when a batch started                                                                                                           |
| Swap in use           | 6.7 to 7.9 GB of 16 GB, from before the runs                                                                                                                   |
| Load average at start | 0.7 to 1.6                                                                                                                                                     |
| Node                  | v26.13.1; heap limit 2,144 MB                                                                                                                                  |
| Store                 | PGlite: the Switchboard on disk, the peers in memory                                                                                                           |
| Also running          | Desktop apps (RustDesk at about 12% of one core, a ChatGPT desktop app, Vetra Code, Chromium) and the user's idle `ph-cli mcp`. No build, test or other agent. |

Everything runs in one Node process: the Switchboard and two or three peers share one event loop and one heap. On real devices each Connect and the Switchboard run in their own process, so the absolute times here are pessimistic. The trend with document size holds whatever the absolute speed, and it is the basis of the conclusions. This is not the reference runner of [16](../../specs/16-testing-and-verification.md#reference-machine), and no calibration exists yet.

### What the source says

- **Sync page.** A poll returns at most 100 operations, in envelopes of 25 (`pollSyncEnvelopes` in `@powerhousedao/reactor-api`), and the peer turns one poll's operations for a document into one load job (`consolidateSyncOperations`). The numbers are constants. No host file, environment variable or builder option changes them.
- **Job timeout.** `jobTimeoutMs` in `ReactorBuilder.withExecutorConfig`, 30 s by default (`DEFAULT_JOB_TIMEOUT_MS`). `withGroupCommitPGlite` raises it to the durability wait plus 30 s, by default 120 s + 120 s + 30 s = 270 s. Connect builds its reactor with `withGroupCommitPGlite` in both backends (`createBrowserReactor` and `reactor.worker.js`), so **Connect's job timeout is 270 s**, not 30 s as the first run said. The harness peer uses the builder's default storage, so it gets 30 s. The Switchboard sets only `maxSkipThreshold` and the feature flags on its executor (`applySwitchboardReactorDefaults`), so its timeout is 30 s and no host setting changes it.
- **Keyframes.** Keyframes are local to each reactor. Sync sends operations only, so a keyframe can't let a new peer skip replaying a document. Connect doesn't call `withKeyframes`; the Switchboard reads `reactor.keyframes` or `PH_KEYFRAMES`.
- **Dead letters.** `requeueDeadLetter(remote, id)` retries one; the document's held-back operations follow once none is left.

### Observed

Times are wall-clock seconds. "Live sync" is from the document's creation until both peers hold every entry. "Longest job" is the longest load job on alice and bob. The cold join is carol's.

| Entries                           | Variant                                     | Runs | Live sync                                                                                                         | Longest job        | Fixture merged                                            | Cold join                           | Cold join's longest job |
| --------------------------------- | ------------------------------------------- | ---- | ----------------------------------------------------------------------------------------------------------------- | ------------------ | --------------------------------------------------------- | ----------------------------------- | ----------------------- |
| 1,000                             | harness peer (30 s)                         | 3    | 32, 34, 35 s                                                                                                      | 3.1, 4.0, 5.3 s    | 3 of 3                                                    | 13.6, 14.3, 15.4 s                  | 1.5, 1.5, 1.5 s         |
| 2,500                             | harness peer (30 s)                         | 3    | 160, 172, 177 s                                                                                                   | 12.1, 15.2, 15.6 s | 3 of 3                                                    | 71, 78, 80 s                        | 4.1, 4.5, 4.5 s         |
| 5,000                             | harness peer (30 s)                         | 3    | over 600 s                                                                                                        | 30.0, 30.2, 30.2 s | 0 of 3: 1 or 2 dead letters, `ERROR`                      | 370, 372, 373 s                     | 16.2, 17.2, 17.9 s      |
| 5,000                             | job timeout 270 s                           | 1    | over 600 s                                                                                                        | 49.3 s             | yes                                                       | 353 s                               | 15.9 s                  |
| 5,000                             | Connect's storage (`withGroupCommitPGlite`) | 1    | over 600 s                                                                                                        | 41.0 s             | yes                                                       | 354 s                               | 16.2 s                  |
| 5,000                             | keyframe every 1,000 revisions              | 1    | over 600 s                                                                                                        | 30.1 s             | no: 1 dead letter                                         | 361 s                               | 17.1 s                  |
| 7,500                             | harness peer (30 s)                         | 1    | over 600 s                                                                                                        | 30.5 s             | no: 2 dead letters                                        | not done after 600 s: 4,474 entries | 23.1 s                  |
| 10,000                            | harness peer (30 s)                         | 2    | dead letter at about 3 minutes, both runs                                                                         | —                  | no; the process ran out of heap (2 GB) during the requeue | not reached                         | —                       |
| 10,000                            | Connect's storage                           | 2    | still loading when stopped at 30 minutes; the run that kept its progress had 6,396 and 7,045 entries on the peers | 65.2 s (p95 48 s)  | not finished; no dead letter                              | not reached                         | —                       |
| 10,000 `INCREMENT`s (small state) | harness peer (30 s)                         | 1    | over 600 s                                                                                                        | 10.9 s             | yes                                                       | not done after 600 s: 9,465         | 5.3 s                   |

Requeue, after the load had finished: 7 requeue attempts on stuck documents (5,000: 4, 7,500: 1, 10,000: 2). One merged (5,000), five left the document in `ERROR`, and the 10,000 one ran the process out of heap.

### What decides it

- **The size of the document's state, through the time of one load job.** A load job carries at most 100 operations, and its time grows with the state the reducer copies and the read model stores: the longest job was 4 s at 2,500 entries (cold join), 16 to 18 s at 5,000, 23 s at 7,500, and 41 to 65 s at 10,000. The same 10,000 operations on a counter, whose state doesn't grow, never took more than 11 s. A job that passes the timeout fails and goes to the dead letter.
- **Contention.** A live sync is slower than a cold join of the same size (longest job 30 s against 17 s at 5,000), because the Switchboard is still writing and two peers load at once. Here they also share one process.
- **Throughput.** Even when nothing fails it is slow: about 15 operations a second on this machine for the small state, 30 for 2,500 entries in a cold join, and 14 for 5,000.

### Was the first failure the machine?

No. On a quiet machine 10,000 entries failed the same way twice, and 5,000 failed in all four runs with the 30 s timeout. The first run's machine load wasn't the cause. Its stated cause was too broad, though: 30 s is the harness peer's timeout and the Switchboard's, not Connect's. Under Connect's 270 s the job times stay under the limit up to at least 10,000 entries here (65 s at most), so Connect doesn't dead-letter. It takes too long instead: a new device needs about 6 minutes for a 5,000-entry document and more than half an hour for 10,000. Where the 30 s timeout still applies, it fails: on a Switchboard that pulls a drive (a replica, Q26 and Q27), and on any peer under heavier load.

### Levers

| Lever                              | Effect here                                                                                            | Can the product set it?                                                                                                                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Longer job timeout                 | 5,000 merged with 270 s (and with Connect's storage, which gives 270 s). Doesn't make the load faster. | Connect: already 270 s; no setting. Switchboard: no; it needs a Powerhouse change (a host or builder option the runner passes through). A host-built reactor (Q26) could set `withExecutorConfig({ jobTimeoutMs })`. |
| Smaller sync page                  | Not testable without patching. It would shorten each job, not the total.                               | No; constants in `reactor-api`. Needs a Powerhouse change.                                                                                                                                                           |
| Keyframe on the long document      | No change: still a dead letter at 5,000. Sync doesn't carry keyframes.                                 | Switchboard: `reactor.keyframes`. Connect: no. Neither helps a new peer.                                                                                                                                             |
| `requeueDeadLetter` after the load | Merged 1 of 7 stuck documents; at 10,000 the retry ran out of heap.                                    | Yes: Connect's `useSync()` and a subgraph's `syncManager` expose it. A retry, not a fix.                                                                                                                             |

## What this means for the project document

The project document carries one `REGISTER_ISSUE_NUMBER` per issue, and the registry is part of its state (README D9, [13](../../specs/13-open-questions.md#product-questions) P14 and P32). Fixture 4's registry document is the same shape: one entry per operation, all of them in state. On this machine:

- A new device receives a project document with 1,000 issues in about 15 s, and one with 2,500 in about 75 s, past the 60 s first-sync budget of P19, and about 6 minutes at 5,000.
- With Connect's 270 s job timeout it doesn't stop syncing up to 10,000 issues, but at 10,000 it hadn't finished after 30 minutes.
- Where the 30 s timeout applies (a Switchboard replica pulling the workspace, Q26 and Q27, or a peer under load), the project document goes to the dead letter between 2,500 and 5,000 issues, and the requeue rarely recovers it.

So on this machine the project document fits the P19 budget up to roughly 2,000 issues, and stops syncing into a Switchboard replica between 2,500 and 5,000.

The alternatives the evidence supports, each with its cost. The product owner chooses; D9 stands until then.

1. **Keep the registry on the project document and state the ceiling.** Cost: a project's issue count is capped near the numbers above, new devices wait minutes for large projects, and replicas need a Powerhouse change for the timeout.
2. **Keep the registry only in the allocator's private table and on each issue (`ASSIGN_NUMBER`).** The project document keeps tombstones at most (`MOVED_OUT`, `DELETED`, P32's alternative), so its state no longer grows with issues. Cost: the second guard against duplicate numbers (the project reducer) goes away and the SQL unique constraint is the only one; resolving `IY-42` reads the index, so a device offline from the index resolves only the issues it holds.
3. **Move the registry to its own documents, one per block of numbers (for example 1,000).** Cost: more documents per project, and the allocator must route each number to its block document; each block stays small.
4. **Wait for Powerhouse to sync a long document faster or by snapshot.** Cost: a dependency on an upstream change, with no date.

**Decided on 2026-12-02.** The product owner asked for no limit on issues and correct numbering per project. Alternative 2 was taken without its tombstones: the allocator's table and each issue's own `number` and `formerNumbers` hold the registry, and the project document keeps one `numberFloor` (README D9, [02 "Identifiers and the allocator"](../../specs/02-architecture.md#identifiers-and-the-allocator)). Fixture 4 stays as the record of the platform limit.
