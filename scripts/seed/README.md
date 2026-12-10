# Seed generator

`pnpm seed` builds a dataset from a seed number into an in-process Switchboard. The same seed gives the same document ids on every machine. It grows with the milestones ([16 "Shared harnesses"](../../docs/specs/16-testing-and-verification.md#shared-harnesses)); at M0 it has the throwaway datasets the spikes need.

```sh
pnpm seed --issues 200 --projects 2 --seed 7                 # the tracker dataset, in-process Switchboard
pnpm seed --issues 200 --projects 2 --seed 7 --desktop       # the same in a desktop stack in CI mode
pnpm seed --dataset documents --count 10000 --seed 7 --data-dir tests/.data/q24   # Q24: one drive, 10,000 documents
pnpm seed --dataset registry --count 10000 --seed 7                              # one document, 10,000 registry operations
```

It prints the drive id, the first document ids, `idsDigest` (sha256 over every id in creation order) and the time taken. Two runs with the same seed and count print the same ids and digest.

| Flag         | Default                              | Meaning                                                                |
| ------------ | ------------------------------------ | ---------------------------------------------------------------------- |
| `--dataset`  | `documents`                          | `documents` or `registry`.                                             |
| `--seed`     | `7`                                  | The seed.                                                              |
| `--count`    | `10000`                              | Documents, or registry operations.                                     |
| `--data-dir` | a temporary dir, removed             | Keep the stores here, for a later `startTestSwitchboard({ dataDir })`. |
| `--package`  | `tests/harness/spike-model/index.ts` | The model package the Switchboard loads.                               |

## The tracker dataset

`--issues` switches to the tracker dataset of 16 "Seed datasets": one workspace `seed-<seed>`, `--projects` projects (keys `SA`, `SB`, …) and `--issues` issues spread over them, plus `--members` (default 1) extra members. Everything goes through the product: `createAccount`, `createWorkspace` and `createProject` on the index subgraph; each issue born with the issue template and given `INIT_ISSUE` through the reactor subgraph by the owner, who is in `ADMINS`, so the Switchboard signs it; the allocator numbers it. Extra members are written into the members roster as the bot with `addSecondMember` (`tests/harness/second-member/`), which UI tests use for a second browser context. Titles and priorities come from the seed. The command waits until `listIssues` lists every issue with a number and prints the ids, the listed and numbered counts and the time.

| Flag            | Default | Meaning                                                                                     |
| --------------- | ------- | ------------------------------------------------------------------------------------------- |
| `--cycles`      | off     | After the issues are numbered, add two cycles per project with cycles on and spread issues. |
| `--initiatives` | off     | Add two initiatives over the projects with target dates and linked issues.                  |
| `--burnup`      | off     | Materialize a burn-up fixture series as issues with pinned action timestamps.               |

Without `--desktop` the run is seeded as "How ids stay the same" says. `--desktop` starts the Renown double and a desktop stack on random ports, claims the install as `owner`, approves the host key on the double's console page, then seeds it. `--keep` keeps the stack's data dir.

## Use it from code

`datasets.ts` exports the pieces, so a test seeds the reactor it already runs:

```ts
const { ids, idsDigest } = await seedDocumentsInDrive(switchboard.client, {
  driveId,
  seed: 7,
  count: 100,
});
for (const batch of registryBatches(7, 10_000))
  await (
    await client.write.execute(id, "main", batch)
  ).written;
const { offlineEdits, autosaves, comments } = q17Inputs(17); // the Q17 fixtures' inputs
```

## How ids stay the same

A `v2-required` document's id is `deriveDocumentId(documentType, createdAtUtcIso, nonce, protocolVersions)`. `pinHeader()` sets the creation time and the nonce and derives the id; the reactor checks it against the header. The M0 datasets use `seedHeader()`, whose time counts from 2026-01-01 by index and whose nonce is `seed-<seed>-<index>`.

The tracker dataset in an in-process Switchboard pins its whole history, so the same seed gives the same document ids and operations on every machine. `startSeededTracker(seed)` (`tests/harness/seed/`) installs a `SeedTimeline` for the seed in its process and starts the Switchboard with:

- the index subgraph with the timeline as the admin context's id source and clock (`AdminContext.ids`, `now`), and a fixed URL in place of the random port. The mutations then create documents from creation actions the timeline stamps, rather than through the reactor client, which draws its own ids and times. Production uses `randomIds`.
- the product's processors, each fed one operation at a time, whose dispatched actions take their id and time (and an `at` input) from the operation that caused them.
- a Switchboard key derived from the seed, since its key is the signer and the workspace's `switchboard.appKey`.

The seed creates issues through the Switchboard's client from actions the timeline stamps. Every id, input, time and hash then matches between runs; the action signatures don't, because Renown signs with ECDSA through WebCrypto, which uses a random nonce. `scripts/seed/tracker.test.ts` compares two runs. `--desktop` seeds over HTTP, and its ids and history are the stack's own.

## Rules

- The seed never imports a document model. It builds actions with `createAction` and names the model by type id and package path. M0's datasets use the throwaway model, which only tests may import.
- `seedDocumentsInDrive` takes `start`, the first index, so a drive can be seeded in steps (Q24 times creation between steps). It returns every id in `ids`; the CLI doesn't print them.
- Large datasets stream: at most 8 creates, or one batch of 250 operations, are in flight.
- Times measured on this machine: 20 documents in about 3 s; 10,000 registry operations in about 2.5 min. Seed once into `--data-dir` and reuse the directory.
