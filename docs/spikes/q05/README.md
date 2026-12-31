# Q5: operation ids across a merge that reorders

**Result on 6.3.0-dev.17: passes.** Two peers each added two operations to one document offline, with interleaved timestamps, then synced. The merge reordered the log on the Switchboard and on both peers, and every operation kept one id everywhere, before and after. The id is derived from the document, scope, branch and action id, never from the position. One finding for consumers: a reordered log lists an operation again, with the same id, at a new index. Run on 2026-12-02.

## Question

[13](../../specs/13-open-questions.md) Q5, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#third-the-spikes-that-gate-their-own-milestone): two peers each add an operation to one document offline, then sync. Compare each operation's id before and after the merge. Passes when the ids are unchanged.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q05), where they still live.

```sh
pnpm spike:q05
```

It takes about 20 seconds, prints the report and writes it to [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q05/last-run.json). Ids are fresh on every run; the layout of the logs and the outcome are the same.

## Setup

- The [two-reactor harness](../../../tests/harness/two-reactors/) as [Q17](../q17/README.md) starts it (`startQ17`): a Switchboard signed in as a bot and two client peers built as Connect builds its reactor, `alice` and `bob`, each signed by its own Renown identity from the [double](../../../tests/harness/renown/), with the four flags on. Both peers attach one drive.
- Alice creates a spike document of the [throwaway model](../../../tests/harness/spike-model/) in the drive and adds one `INCREMENT` (`base`), and everything settles.
- Both peers go offline. They add `INCREMENT`s in this order, 5 ms apart: `b1` (Bob), `a1` (Alice), `b2` (Bob), `a2` (Alice).
- Alice comes online and settles, then Bob. So the Switchboard and Alice each receive operations stamped earlier than ones they already hold.
- Each side's global log is read with `getOperations` before and after: operation id, action id, index and `skip`.

## Observed

Before the merge, each peer held `base` and its own two operations at indexes 1 and 2. After it:

| Index | Switchboard and Alice | Bob             |
| ----- | --------------------- | --------------- |
| 0     | `base`                | `base`          |
| 1     | `a1`                  | `b1`            |
| 2     | `a2`                  | `b2`            |
| 3     | `b1`, `skip: 2`       | `a1`, `skip: 1` |
| 4     | `a1`                  | `b2`            |
| 5     | `b2`                  | `a2`            |
| 6     | `a2`                  |                 |

- Each of the five actions had exactly one operation id across the two logs before and the three logs after, and each id equals `deriveOperationId(documentId, "global", "main", actionId)`.
- The counter is 41 on all three sides: every operation applied once in the final state.
- **An operation appears twice in a reordered log, with the same id.** On the Switchboard `a1` is at index 1 and again at index 4, after `b1` undid the two operations above it with `skip: 2`. The same operation also sits at different indexes on different sides: `a1` is at 4 on the Switchboard and at 3 on Bob's peer. [Q7](../q07/README.md) saw the same within one Switchboard when an agent's late operation sorted before two others.

## Why

`deriveOperationId` in `@powerhousedao/shared` hashes `${documentId}:${scope}:${branch}:${actionId}` and keeps 32 hex characters. The index is not an input, so a reorder can't change an id. A reorder writes an operation with `skip` over the ones it displaces and appends those again after it, carrying their original actions, so they carry their original ids.

## Decision

- **Passes. The fallback of 13 doesn't apply**: the notifier keeps the operation id as `source_operation_id` ([11 "How the notifier works"](../../specs/11-notifications-and-dashboards.md#how-the-notifier-works)).
- 11 now says why the id is stable and that a merge delivers an operation again under the same id at a new index, which the unique `(address, source_operation_id)` key turns into nothing. Keys that must follow a document's state, such as the index rows of [02 "Processor instances"](../../specs/02-architecture.md#processor-instances), keep the index in the key, as [Q27](../q27/README.md) found.
