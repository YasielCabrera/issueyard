# Seed generator

`pnpm seed` builds a dataset from a seed number into an in-process Switchboard. The same seed gives the same document ids on every machine. It grows with the milestones ([16 "Shared harnesses"](../../docs/specs/16-testing-and-verification.md#shared-harnesses)); at M0 it has the throwaway datasets the spikes need.

```sh
pnpm seed --dataset documents --count 10000 --seed 7 --data-dir tests/.data/q24   # Q24: one drive, 10,000 documents
pnpm seed --dataset registry --count 10000 --seed 7                              # one document, 10,000 registry operations
```

It prints the drive id, the first document ids, `idsDigest` (sha256 over every id in creation order) and the time taken. Two runs with the same seed and count print the same ids and digest.

| Flag         | Default                     | Meaning                                                                |
| ------------ | --------------------------- | ---------------------------------------------------------------------- |
| `--dataset`  | `documents`                 | `documents` or `registry`.                                             |
| `--seed`     | `7`                         | The seed.                                                              |
| `--count`    | `10000`                     | Documents, or registry operations.                                     |
| `--data-dir` | a temporary dir, removed    | Keep the stores here, for a later `startTestSwitchboard({ dataDir })`. |
| `--package`  | `spikes/q18/model/index.ts` | The model package the Switchboard loads.                               |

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

A `v2-required` document's id is `deriveDocumentId(documentType, createdAtUtcIso, nonce, protocolVersions)`. `seedHeader()` sets the creation time (counted from 2026-01-01) and the nonce (`seed-<seed>-<index>`) from the seed and derives the id; the reactor checks it against the header. Action ids and operation timestamps are still the reactor's own, so the operation history matches only in content. Criterion 16-4 (M1) asks for the same history; that needs seeded action ids and timestamps, which M1 adds.

## Rules

- The seed never imports a document model. It builds actions with `createAction` and names the model by type id and package path. M0's datasets use the throwaway model, which only `spikes/` and tests may import.
- `seedDocumentsInDrive` takes `start`, the first index, so a drive can be seeded in steps (Q24 times creation between steps). It returns every id in `ids`; the CLI doesn't print them.
- Large datasets stream: at most 8 creates, or one batch of 250 operations, are in flight.
- Times measured on this machine: 20 documents in about 3 s; 10,000 registry operations in about 2.5 min. Seed once into `--data-dir` and reuse the directory.
