---
name: verify-allocator
description: Model-check Issueyard's issue-number allocator (processors/allocator, the issue and project reducers' number actions) with TLA+ and TLC, so an issue key such as IY-7 keeps naming one issue through crashes, redelivery, the sweep, moves, deletions and table rebuilds. Use before and after any change to the files in its coverage table, and when a bug report involves a duplicated, reused, skipped or missing issue number.
---

# Verify the allocator

**Promise.** An issue key (project, number) names one issue forever: two issues of a project never show the same number at once, and a number any issue ever showed there, deleted issues included, is never given to another issue.

**Harm when it breaks.** Links, agent references, GitHub mirrors and people's notes that say `IY-7` silently point at a different issue, and nothing in the product can tell which one was meant.

The model is `model/Allocator.tla`: the allocator's tables, the issue and project documents, the processor host's delivery (at least once, in order per document, live with the resulting state, replayed with the latest state), crashes, table loss with the rebuild at start, and the 60-second sweep. TLC checks every order of those steps within the bounds of each run in `model/runs.txt`.

## Does my change touch it?

```bash
.claude/skills/verify-allocator/scripts/drift.sh          # covered code changed since the sync commit
.claude/skills/verify-allocator/scripts/drift.sh --spec   # also spec 02 and 03
```

Exit 0: nothing covered changed. Exit 1: it lists the files and changed hunks. Look each function up in the coverage table below. A change to a covered function means the model may no longer describe the code, even when `check.sh` still passes.

## Run it

```bash
.claude/skills/verify-allocator/scripts/check.sh            # default: 14 small runs + 4 known findings, ~15 s
.claude/skills/verify-allocator/scripts/check.sh --mutants  # each broken guard must fail, ~4 s
.claude/skills/verify-allocator/scripts/check.sh --deep     # wider bounds, ~3.5 min; before merging an allocator change
```

Needs Java 11+ and `curl`. The first run downloads TLC v1.7.4 (`tla2tools.jar`, SHA-256 pinned in `check.sh`) into `~/.cache/issueyard-tla/`. Each run's config and TLC output go to a new temp folder (or `--out DIR`), never into the repo. Other flags: `--only NAME` (repeatable), `--list`, `-j N` (runs at once, default 4), `--all`.

Exit codes: `0` every run did what `runs.txt` expects and no finding is listed; `2` nothing new, only the known findings below broke (today's normal result); `1` a new violation, a mutant that no longer fails, or TLC could not run; `3` a known finding no longer breaks (update `runs.txt` and this file).

The default set is sized so that each guard below breaks at least one of its runs: removing it turns `check.sh` to exit 1 in about 10 s. `--deep` repeats the same scenarios at wider bounds (more issues, moves, log length, crashes together with deletions) and takes minutes. Run it when a change touches the allocator, not on every edit.

## Read a result

Read every TLC result, a violation or a pass, with the ymode `/statechart` skill: give it the run's `Allocator.tla` and `Allocator.cfg` (the paths `check.sh` prints) and `model/view.mjs`, which names each step and state in the code's words. It shows a violation as its shortest path and a pass as a chart of how the allocator moves between states.

Tell a real bug from a modeling error by replaying the counterexample in the code:

1. Find each step of the path in the coverage table, and read the code at that function.
2. If the code can take that step in that order, it's a real bug. Reproduce it with a vitest test against `tests/harness/operations/allocator-world.ts`, as `findings/replay-in-code.test.ts.txt` does for the known findings, and report it. Don't weaken an invariant or a bound to make it pass, and don't change product code unless the user asks.
3. If the code can't take the step (the model splits what the code does in one transaction, allows a delivery the host never makes, or misses a guard), fix the model, then rerun `--mutants` to show the fix didn't blind it.

## Update the model for an intended change

1. Run `drift.sh` and map each changed function to its model action (table below).
2. Edit that action in `model/Allocator.tla` to match the new code: one SQL transaction, one reducer application or one dispatch stays one action. Cite the file and function in the comment above it.
3. A new guard gets a constant (TRUE is the code as written) and a `mutant-*` line in `runs.txt` that must fail with it set to FALSE. A guard you removed loses its constant and its mutant line.
4. Run `check.sh`, `check.sh --mutants` and `check.sh --deep`.
5. Only after you've confirmed the model describes the code at the new commit, set the sync commit below to `git rev-parse HEAD`.

To test whether a change you're about to make breaks the promise, set the matching guard constant to FALSE in `model/Allocator.cfg` (or edit the action) and run `check.sh`.

## Known findings

The current code breaks the promise in four orders. `check.sh` reports them as `FINDING` (exit 2). They're reproduced in the real code by `findings/replay-in-code.test.ts.txt`: copy it to `processors/allocator/`, run `pnpm exec vitest run <that file>`, then delete the copy. Each test passes while its finding is still in the code. When one is fixed, `check.sh` exits 3: move its run from `finding` to `check` in `runs.txt` and remove it here.

| Run                                       | What happens, in the code's words                                                                                                                                                                                                                                                                                      | Harm                                                                                                                                          |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `finding-1-deleted-number-given-again`    | Issue b shows A-2 and is deleted. Before the allocator handles the `DELETE_DOCUMENT`, its tables are lost. `rebuild` reads only live documents, and `numberFloor` is still 1, so `next_number` becomes 2. The deletion then arrives, `markDeleted` finds no row of b and raises no floor, and the next issue gets A-2. | A deleted issue's key now names a different issue.                                                                                            |
| `finding-2-waiting-issue-never-numbered`  | `takeNumber` commits A-1 for x, and the process stops before `dispatchNumber`. After the restart the `INIT_ISSUE` arrives again, finds its claim and does nothing. The tables are lost before the sweep's 60 s are up, and the rebuild sees no number on x. Nothing ever dispatches one.                               | The issue keeps its provisional key forever.                                                                                                  |
| `finding-3-first-number-comes-back`       | `ASSIGN_NUMBER {1, A}` is stored on t but not yet handled. t moves to B, then back to A. The sweep (or **Retry** on the project banner) re-sends the row's `ASSIGN_NUMBER {1, A}`, and the reducer accepts it because t is in A with no number. t shows A-1 again, while A-1 is also in its `formerNumbers`.           | Spec 02 says a return trip gets a third number. The key still names the same issue, so the promise holds, but the spec and the code disagree. |
| `finding-4-returned-issue-never-numbered` | t moves A→B→A while the allocator is down. The catch-up delivers both moves with the latest state (in A). The first is handled as a move into A, which keeps A-1's row `ACTIVE` and takes nothing, and the issue's number stays null.                                                                                  | The issue never gets a number back.                                                                                                           |

## Bounds, assumptions and what isn't covered

- One owner Switchboard. Two Switchboards both acting as owner (a restore from an older backup while devices hold newer numbers) and the `RENUMBER` duplicate repair are not modeled; `NoDuplicateToRepair` only checks that one owner never needs the repair.
- Default bounds: at most 3 issues, 2 projects, 2 processor instances, 2 moves, 1 deletion, 1 crash, 1 table loss, 1 replay, 1 sweep pass, numbers up to 5, and 4–6 stored operations per issue. These are per run and smaller than `--deep`. A pass covers those bounds only.
- `QuietLoss = TRUE` runs lose the tables only while the allocator owes nothing. Losing them at any moment (`loss-anytime`) is checked for the no-duplicates invariant. The broader cases are findings 1 and 2.
- Liveness (`EveryIssueGetsItsNumber`) is checked under weak fairness of the allocator's steps, with `PoliteSweep = TRUE` (the sweep waits until every stored operation is handled, standing in for its 60 s grace).
- Plan numbers, key and slug reservations, github-sync's `reserveNumbers`, `lookupNumber`, the index's `issue_keys` rows and timestamps are not modeled.
- `TakeClaimsOperation = FALSE` breaks no invariant: without the claim, a redelivery skips a number, which the promise allows.

## Coverage

Sync commit: `2a143e207b33982d3c42993ae29c8eb9b9c5d83a` (2026-12-11; the model was written against this code and its `--deep` runs passed except for the known findings).

| Model action                                           | File                                                                               | Function                                                                       |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `Create`                                               | `document-models/issue/v1/modules/core.ts`                                         | `initIssue`                                                                    |
| `Move`                                                 | `document-models/issue/v1/modules/core.ts`                                         | `moveToProject` (`formerNumbers.push`)                                         |
| `Delete`                                               | the `deleteWorkspaceDocument` mutation                                             | `DELETE_DOCUMENT` / `PURGE_DOCUMENT`                                           |
| `AssignNumber`, `SendNum`, `SweepSendNumber`           | `processors/allocator/service.ts` → `document-models/issue/v1/modules/system.ts`   | `dispatchNumber` → `assignNumber` (`ProjectMismatch`, `NumberAlreadyAssigned`) |
| `RaiseNumberFloor`, `SendFloors`, `SweepFloor`         | `processors/allocator/service.ts` → `document-models/project/v1/modules/system.ts` | `dispatchFloor` → `raiseNumberFloor`; `store.ts` `pendingFloors`               |
| `Live`, `Deliver`, `Ready`, `Seen`, `Finish`, `Ignore` | `processors/allocator/service.ts`, `processor.ts`                                  | `onOperations`, `handle`, `onCreateOrMove`, `onNumber`                         |
| `TakeTx`, `TakeOnCreate`, `TakeOnMove`                 | `processors/allocator/store.ts`, `service.ts`                                      | `takeNumber` (`claimIn`, `takeIn`, `activeRow`), `onCreateOrMove`              |
| `MoveOut`                                              | `processors/allocator/store.ts`                                                    | `markMovedOut`                                                                 |
| `Supersede`, `RaiseFloor`                              | `processors/allocator/store.ts`                                                    | `markSuperseded`, `raiseFloorFor`                                              |
| `MarkDeleted`, `FloorAfter`                            | `processors/allocator/store.ts`                                                    | `markDeleted`, `raiseFloorIn`                                                  |
| `ObserveFloor`                                         | `processors/allocator/store.ts`                                                    | `observeFloor`                                                                 |
| `SweepRead`                                            | `processors/allocator/store.ts`, `service.ts`                                      | `pendingNumbers`, `sweep`                                                      |
| `Crash`                                                | `processors/allocator/factory.ts`                                                  | restart; `recoverIfLost` says the tables aren't lost                           |
| `LoseTables`, `RecoverRead`, `RecoverRebuild`          | `processors/allocator/recovery.ts`, `store.ts`, `factory.ts`                       | `readSnapshot`, `rebuild`, `recoverIfLost`                                     |
| `Replay`                                               | the processor host                                                                 | cursor reset, replay with the latest state                                     |
| `TableConstraints`                                     | `processors/allocator/migrations.ts`, `schema.ts`                                  | `issue_numbers` unique keys, `issue_numbers_active_idx`                        |

Guards and the runs that catch their removal (`check.sh --mutants` checks the same with one run each):

| Constant                                          | Code                                                                 | Caught by (default set)                             |
| ------------------------------------------------- | -------------------------------------------------------------------- | --------------------------------------------------- |
| `AssignChecksProject`                             | `system.ts` `assignNumber`: `ProjectMismatch`                        | `core`, `replay`, `loss-quiet`, `there-and-back`, … |
| `DeleteRaisesFloor`                               | `store.ts` `markDeleted`: `raiseFloorIn`                             | `loss-after-delete`                                 |
| `RebuildReadsNumberFloor`                         | `store.ts` `rebuild`: `numberFloor`                                  | `loss-quiet-two-issues`, `loss-after-delete`        |
| `RebuildReadsFormerNumbers`                       | `recovery.ts` `readSnapshot` / `store.ts` `rebuild`: `formerNumbers` | `loss-after-move-back`                              |
| `MoveKeepsFormerNumber`                           | `core.ts` `moveToProject`: `formerNumbers.push`                      | `loss-after-move-back`                              |
| `TakeLooksUpActiveRow` + `ActiveRowIndexIsUnique` | `store.ts` `takeIn` `activeRow`; `migrations.ts` index               | `replay`, `crash-delete`, `there-and-back`, …       |
| `SweepRepeatsNumbers`                             | `service.ts` `sweep`: `pendingNumbers` loop                          | `live-crash`                                        |
| `MoveMarksMovedOut`                               | `service.ts` `onCreateOrMove`: `markMovedOut`                        | `live-there-and-back`                               |

## Files

| Path                                  | What                                                                                             |
| ------------------------------------- | ------------------------------------------------------------------------------------------------ |
| `model/Allocator.tla`                 | The model, with a code citation above each action                                                |
| `model/Allocator.cfg`                 | Base configuration; every run is this file plus its overrides                                    |
| `model/runs.txt`                      | The runs: name, group (`check`, `deep`, `finding`, `mutant`), expected result, checks, overrides |
| `model/view.mjs`                      | Plain-words labels for `/statechart`                                                             |
| `scripts/check.sh`                    | Fetches the pinned TLC and runs the runs in parallel                                             |
| `scripts/drift.sh`                    | Covered code changed since the sync commit                                                       |
| `findings/replay-in-code.test.ts.txt` | The known findings, replayed against the real code                                               |
