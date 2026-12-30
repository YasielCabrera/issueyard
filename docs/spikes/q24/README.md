# Q24: how large can one workspace drive get?

**Result on 6.3.0-dev.17: fails.** Creating one more document and having a processor number it as the bot stays inside the 1 second budget at every size measured: 90 to 183 ms up to 3,000 documents. A cold sync of the drive into a fresh Connect-built reactor misses the 60 seconds of P19 from 500 documents on (42 to 90 s), and takes 2 to 4 minutes at 1,000. A drive of 10,000 documents could not be built within the 30-minute cap on either drive type: bulk creation slows as the drive grows. Both drive types grow with every file: a `powerhouse/document-drive` keeps every node in its state, and a `powerhouse/reactor-drive` keeps no node list but adds about two operations per file to its own history. On this machine the measured ceiling for the P19 budget is under 500 documents per drive. Run on 2026-12-01 and 2026-12-02.

## Question

[13](../../specs/13-open-questions.md#already-checked-on-630-dev17) Q24, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#first-the-spikes-that-gate-m1): seed one drive with 10,000 documents, time the creation of the 10,001st and a cold sync of the drive into a fresh reactor, and read how the drive stores its file list. Passes when the 10,001st document is stored and numbered within 1 second and the cold sync finishes within the 60 seconds of P19 ([06](../../specs/06-views-and-navigation.md#performance-budgets)). If it fails, [02 "Drives"](../../specs/02-architecture.md#drives) states the measured ceiling as the largest supported workspace.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q24), where they still live.

```sh
pnpm spike:q24                                         # about 95 minutes; writes last-run.json
Q24_PLAN=reactor-drive:500,document-drive:500 pnpm spike:q24
```

Each drive type and size runs in a fresh process, one at a time, and is stopped at 30 minutes. A stopped run keeps what it reached, including every checkpoint. The default plan is both drive types at 10,000, 1,000 and 500 documents.

## Setup

- An in-process Switchboard ([harness](../../../tests/harness/switchboard/)) with PGlite on disk, the four flags on, auth off, signed in as `q24-bot-24` through the [Renown double](../../../tests/harness/renown/). It loads the throwaway model of [`tests/harness/spike-model/`](../../../tests/harness/spike-model/) and [`processor.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q24/processor.ts).
- One drive per run, created at runtime:
  - `powerhouse/reactor-drive`: `read.newDocument("powerhouse/reactor-drive")` and `write.create`, as [Q29](../q29/README.md) found;
  - `powerhouse/document-drive`: `write.drives.create`.
- Seeding: `seedDocumentsInDrive` from [`scripts/seed/`](../../../scripts/seed/README.md), 8 creations in flight, deterministic ids (seed 24).
- **Creation, timed.** When the drive reaches 500, 1,000, 2,000, 3,000, 5,000 and 7,500 documents and its full size, the script creates three more documents one at a time with `write.drives.addFile` and times each:
  - "stored": until the write handle's `readable`;
  - "numbered": until the document's state shows the processor's operation. [`processor.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q24/processor.ts) is the stand-in for the allocator. When it sees a timed document's creation, it dispatches one `INCREMENT` to it with `module.dispatch`, signed as the bot.
- **Cold sync, timed.** A fresh client peer built as Connect builds its reactor ([two-reactor harness](../../../tests/harness/two-reactors/)), with Connect's storage (`withGroupCommitPGlite` on an in-memory PGlite) and the `powerhouse/reactor-drive` model registered, attaches the drive with a `gql` remote. Timed from the attach until the peer holds every document of the drive, checked by id. Three cold syncs per run at 1,000 documents or fewer, one at larger sizes; each is stopped at 10 minutes. The peers run one after another against the same Switchboard.
- Store size on disk (the Switchboard's data directory) and the process's peak resident memory, sampled every 0.5 s. The Switchboard and the peer run in the same process.

## Machine

| Fact                  | Value                                                                                                                                                          |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CPU                   | Intel Core 7 150U, 10 cores, 12 threads                                                                                                                        |
| RAM                   | 7.6 GB; 2.0 GB available when the final run started                                                                                                            |
| Swap in use           | 7.6 GB of 16 GB, from before the runs                                                                                                                          |
| Load average at start | 1.5                                                                                                                                                            |
| Node                  | v26.13.1                                                                                                                                                       |
| Store                 | PGlite: the Switchboard on disk, the peer in memory                                                                                                            |
| Also running          | Desktop apps (RustDesk at about 11% of one core, a ChatGPT desktop app, Vetra Code, Chromium) and the user's idle `ph-cli mcp`. No build, test or other agent. |

This is not the reference runner of [16](../../specs/16-testing-and-verification.md#reference-machine) (4 vCPU, 8 GB), and no calibration exists yet. The machine was under memory pressure the whole time (swap in use, 2 to 4 GB free), and the Switchboard and the syncing peer share one process and one event loop. Absolute times are therefore pessimistic. The cold sync misses its budget by more than this can explain: it takes 1 to 4 minutes for 500 to 1,000 documents, and the time grows faster than the drive. The creation times are small and stable, and the creation budget holds with a wide margin.

## Observed

From [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q24/last-run.json) (the final run) and its `earlierRuns` (two earlier runs at 500 and 1,000 of the same script, kept for the spread). Times are min to max over the runs, with the median.

### Creating one more document

| Documents in the drive | reactor-drive: stored | reactor-drive: numbered | document-drive: stored | document-drive: numbered |
| ---------------------- | --------------------- | ----------------------- | ---------------------- | ------------------------ |
| 500                    | 61–80 ms              | 89–110 ms (median 102)  | 69–111 ms              | 100–167 ms (median 118)  |
| 1,000                  | 61–85 ms              | 90–113 ms (median 104)  | 76–116 ms              | 115–166 ms (median 124)  |
| 2,000                  | 71–84 ms              | 99–112 ms (median 106)  | 92–106 ms              | 128–157 ms (median 130)  |
| 3,000                  | not reached           | not reached             | 110–138 ms             | 150–183 ms (median 155)  |

Every creation was numbered within the 1 second budget. The document-drive's times grow with the drive; the reactor-drive's don't, up to 2,000.

### Building the drive

| Run                                                                                                             | reactor-drive                                  | document-drive                                  |
| --------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------- |
| Creation rate, 8 in flight: up to 500, 500 to 1,000, 1,000 to 2,000, 2,000 to 3,000 documents (ms per document) | 109, 360, 1,092, —                             | 88, 137, 228, 367                               |
| 10,000 documents, stopped at 30 minutes                                                                         | 2,200 documents                                | 4,600 documents                                 |
| Store on disk                                                                                                   | 79 MB at 500, 106 MB at 1,000, 164 MB at 2,200 | 118 MB at 500, 265 MB at 1,000, 1.7 GB at 4,600 |
| Peak resident memory (Switchboard and peer)                                                                     | 1.3–1.4 GB                                     | 1.3–1.6 GB                                      |

One creation at a time stays fast while bulk creation slows down. On a reactor-drive at 2,000 documents, 8 creations in flight took about 1.1 s per document. The source suggests a cause, not checked: every `addFile` on either drive type writes to the one drive document (below), and the jobs of one document run one at a time. An import of thousands of issues would meet this.

### Cold sync into a fresh reactor

| Documents                                                             | reactor-drive (6 runs)              | document-drive (6 runs) |
| --------------------------------------------------------------------- | ----------------------------------- | ----------------------- |
| 200 (trial runs, 3 each; console output only, not in `last-run.json`) | 13–18 s                             | 14–29 s                 |
| 500                                                                   | 42–123 s (median 78)                | 51–90 s (median 54)     |
| 1,000                                                                 | 116–216 s (median 172)              | 156–231 s (median 165)  |
| 2,200 and 4,600                                                       | not reached: the drive wasn't built | not reached             |

Every cold sync completed with no dead letter. On the reactor-drive, the peer's `read.drives.listNodes` threw `allNodes is not iterable` every time, as Q29 found. The document-drive's listed its nodes.

### How each drive stores its file list

|                                                 | `powerhouse/reactor-drive`                                                                                                                                                                                          | `powerhouse/document-drive`                                             |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| Node list in state                              | none: `global` holds `name` and `icon` (23 bytes)                                                                                                                                                                   | `global.nodes`, one entry per file: 503 nodes in 73 KB, 1,006 in 147 KB |
| Operations on the drive document at 1,003 files | 2,085 in the `document` scope, none in `global`                                                                                                                                                                     | 2,339 in `global` and 1,008 in `document`                               |
| How a file is linked                            | a `drive/child` relationship: `addFile` runs one job that creates the document and one that adds `ADD_RELATIONSHIP` to the drive's `document` scope (`ReactorDriveWriteStrategy` in `@powerhousedao/reactor-drive`) | an `ADD_FILE` node in `global` and a `child` relationship               |
| Relationship edges at 1,003 files               | 1,003                                                                                                                                                                                                               | 1,003                                                                   |

The research's reading holds for state: a reactor-drive's state doesn't grow with its files. Its history does, by about two operations per file, and a new peer replays that history. So neither drive type keeps the drive document small. The document-drive also stores its growing node list in every keyframe (every 10 revisions by default), which is why its store reached 1.7 GB at 4,600 documents.

## Decision

- **Q24 fails.** The "If no" of [13](../../specs/13-open-questions.md#powerhouse-behavior-to-verify) applies: the drive document is accepted as hot, and the measured ceiling is stated as the largest supported workspace. [02 "Drives"](../../specs/02-architecture.md#drives) is rewritten to state it. No sharding in v1.
- **The measured ceiling on this machine is under 500 documents per drive** for the 60 s cold-sync budget. 200 documents synced in 13 to 29 s; 500 took 42 to 123 s. An issue brings its plans and a few other documents, so the issue count is lower still. The creation budget isn't what limits the drive.
- **Workspace drives stay `powerhouse/reactor-drive`.** It creates faster at every size measured, its store is smaller, and its state doesn't grow. It still needs Q29's creation path and can't list nodes in Connect.
- The number is far below the 10,000-issue workspace that P19 and Q25 assume. Before M1 the product owner decides whether to accept the ceiling, change the budget, or ask for a cheaper first sync (Q25 measures the same budget from a hosted owner). The reference runner and its calibration (16 "Reference machine") should repeat the cold sync at 200, 500 and 1,000.
- **Decided on 2026-12-02.** The product owner accepted the limit as a platform risk: one document per issue and one drive per workspace stay, the budgets stay, and the limit is raised with Powerhouse instead of designed around ([13](../../specs/13-open-questions.md#product-questions) P19, [02 "Drives"](../../specs/02-architecture.md#drives)).
