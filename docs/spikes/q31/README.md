# Q31: one shared namespace, a lock row and a claim by operation id

**Result on 6.3.0-dev.17: partial.** The claim by operation id alone does each piece of work exactly once on a Switchboard with three drives, including when a drive and its processor instance go away. The single-flight lock loses work: when the drive of the instance that holds it is deleted, the operations that arrive before the lock expires are skipped by every other instance and are never done. A processor reads the drive that holds a document through the `document-indexer` read model and through `module.read`, for a `powerhouse/document-drive` and a `powerhouse/reactor-drive`. Run on 2026-12-01.

## Question

[13](../../specs/13-open-questions.md) Q31, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#first-the-spikes-that-gate-m1): start a Switchboard with three drives and one relational processor that uses a shared namespace, the lock row and a claim by operation id. Create one document in each drive and count `onOperations` calls and rows. Remove the drive of the lock holder and repeat. Read a document's drive from inside the processor. Passes when each operation produces one row, none is lost when the holder changes, and the processor reads the drive that holds the document.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q31), where they still live.

```sh
pnpm spike:q31
```

It takes about a minute, prints the report and writes it to [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q31/last-run.json). Document and drive ids are fresh on every run; the counts are the same.

## Setup

- An in-process Switchboard ([harness](../../../tests/harness/switchboard/)) with PGlite, `auth.enabled` false, the four flags on, signed in as `q31-bot`. It loads the throwaway model of [`tests/harness/spike-model/`](../../../tests/harness/spike-model/) and [`processor.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q31/processor.ts). No drive is declared, and the Switchboard had no other drive, so it ran exactly three processor instances.
- Three drives created at runtime: two `powerhouse/document-drive` (`write.drives.create`) and one `powerhouse/reactor-drive` (`newDocument` and `write.create`, as [Q29](../q29/README.md) found).
- [`processor.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q31/processor.ts): one factory, one record per drive, filter `issueyard/spike` on `main`, `startFrom: "beginning"`. Every instance writes to one namespace, `Q31Work` (`getNamespace` override), with three tables:
  - `processor_locks` (name, holder, heartbeat): the lock row of [02 "Processor instances"](../../specs/02-architecture.md#processor-instances). An instance takes it when the row is free, already its own, or older than the 2-second TTL, in one `INSERT … ON CONFLICT DO UPDATE … WHERE`. It refreshes the heartbeat on each `onOperations` call it holds the lock for.
  - `claims` (operation id primary key, holder): the claim by operation id.
  - `work`: the work itself, one row per claimed operation. It has no unique constraint, so a duplicate would show.
  - Each operation is claimed and its work row written in one transaction. The row records the drive the instance looked up for the document.
- Two modes, each on a fresh Switchboard:
  - **lock+claim**: an instance that doesn't hold the lock returns from `onOperations` at once.
  - **claim**: every instance tries every operation, and the claim alone decides.
- Steps in each mode:
  1. One spike document in each drive (`addFile`), then one `INCREMENT` on each.
  2. Delete the lock holder's drive (`write.deleteDocument`). Then, at once and inside the TTL, one document and one `INCREMENT` in each remaining drive.
  3. Three seconds later, after the TTL, the same again.
- Counts: `onOperations` calls and operations per instance (kept in a process-wide object, as in Q6), and work rows per stored operation of the documents of each step (from `getOperations` on the `document` and `global` scopes).
- Drive lookups, run in `onOperations` for each operation:
  - `module.getReadModel("document-indexer").getIncoming(documentId, ["child", "drive/child"])`;
  - `module.read.getIncomingRelationshipEdges(documentId)`, keeping the edge of type `child` or `drive/child`.

## Observed

Each document has three stored operations that match the filter: `CREATE_DOCUMENT` and `UPGRADE_DOCUMENT` (scope `document`) and `INCREMENT` (scope `global`).

| Step                                          | lock+claim: rows per operation    | claim alone: rows per operation |
| --------------------------------------------- | --------------------------------- | ------------------------------- |
| 1. One document per drive (9 operations)      | 9 with one row                    | 9 with one row                  |
| 2. Holder's drive deleted, inside the TTL (6) | **6 with no row**                 | 6 with one row                  |
| 3. After the TTL (6)                          | 6 with one row, by the new holder | 6 with one row                  |

Per instance, lock+claim (drive1 held the lock and was deleted):

| Instance                | Calls | Operations | Skipped, not holder | Claimed | `onDisconnect` |
| ----------------------- | ----- | ---------- | ------------------- | ------- | -------------- |
| drive1 (document-drive) | 7     | 10         | 0                   | 9       | yes            |
| drive2 (document-drive) | 14    | 21         | 15                  | 6       | no             |
| drive3 (reactor-drive)  | 14    | 21         | 21                  | 0       | no             |

Per instance, claim alone:

| Instance                | Calls | Operations | Claimed | Already claimed |
| ----------------------- | ----- | ---------- | ------- | --------------- |
| drive1 (document-drive) | 7     | 10         | 9       | 0               |
| drive2 (document-drive) | 14    | 21         | 12      | 9               |
| drive3 (reactor-drive)  | 14    | 21         | 0       | 21              |

- Every instance received every operation of every drive, as the docs say, and one `onOperations` call carried one write's operations.
- The deleted drive's instance received one more call (the drive's own `DELETE_DOCUMENT`, which a drive's processors receive whatever their filter), then `onDisconnect`.
- **The lock loses work.** After the holder's instance stopped, its row stayed fresh for up to 2 seconds. The other two instances received the 6 operations of step 2, found the lock held, returned, and their cursors moved past them. Nothing delivers those operations again, so the work is lost. A longer TTL widens the window. A heartbeat timer wouldn't help either, because a stopped instance's row still looks fresh until it expires.
- **The claim alone is exact.** No operation got two rows, and none got none. The instance that ran first claimed each operation (drive1 while it lived, then drive2), and the others found the claim taken.
- **The cost of the claim alone:** each operation costs one claim attempt per instance. On this Switchboard that was three transactions per operation, two of them a no-op insert.
- **Drive lookups.** Both lookups returned the drive that holds the document for all 21 claimed operations, for both drive types, `CREATE_DOCUMENT` included. Processors run after `READ_READY`, and `addFile` writes the document's `child` relationship before that. A `powerhouse/reactor-drive` links its files with the type `drive/child`, a `powerhouse/document-drive` with `child` (source: `DRIVE_CHILD_RELATIONSHIP_TYPE` in `@powerhousedao/reactor-drive`).
- Not shown: a document moved between drives, and a document whose drive was deleted before the processor read it.

## Decision

- **The lock is dropped from `onOperations`. The claim table alone decides, as the fallback in [02 "Processor instances"](../../specs/02-architecture.md#processor-instances) says.** 02 is rewritten to it. `issue-index` keeps `head_operation_index`, which is a claim of the same kind.
- **The lock row stays only as a guard for timers that a factory starts** (GitHub poller, sweeps), where a missed tick is caught up by the next one. That use is Q19's to check. [03 "Switchboard-private tables"](../../specs/03-domain-model.md#switchboard-private-tables) is changed to match.
- **A processor can resolve document → drive** through the `document-indexer` read model. Step 2 of "From a document to its workspace" stands, and initiatives, views and dashboards don't need a `workspaceId` field. The conditional item in [03 "Schema evolution"](../../specs/03-domain-model.md#schema-evolution-and-document-growth) doesn't apply and is left as written.
