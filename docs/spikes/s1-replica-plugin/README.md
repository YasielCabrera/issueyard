# S1: the replica's reactor from a host plugin

**Result on 6.3.0-dev.17: passes.** A Switchboard plugin's `transformServerOptions` can hand over the reactor that Q26 needed. A desktop Switchboard with [`replica-reactor.js`](../../../hosts/desktop/plugins/replica-reactor.js) replicates a stock hosted owner's drive with its full history and keeps the remote across a restart. The project's processors run on that reactor: `issue-index` fills on the replica, and the authoritative jobs dispatch 0 operations there. With the plugin always on in the desktop host, the desktop suite passes in Docker except two tests that fail the same way without the plugin. Run on 2026-12-05.

## Question

[Plan of chunk 6](../../roadmap.md), task SP. Q26 passed only with a reactor the caller builds; supplying it from a plugin was not run. Pass criteria:

1. A stock hosted owner plus a desktop Switchboard with the plugin: `syncManager.add` of the owner's drive replicates it with full history, and the remote survives a restart.
2. The project's processors run on that reactor: `issue-index` fills, the authoritative jobs dispatch 0 operations.
3. `pnpm test:desktop`, the whole suite in Docker, passes with the plugin always on in the desktop host.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/s1-replica-plugin), where they still live.

Criteria 1 and 2 (about four minutes; prints JSON, writes [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/s1-replica-plugin/last-run.json), exits non-zero on failure):

```sh
node --import ./tests/harness/register-native-ts.mjs spikes/s1-replica-plugin/run.ts
```

Criterion 3: the plugin is listed in `hosts/desktop/host.js`; run `pnpm test:desktop` in the Docker image of `scripts/e2e-linux.sh` with its last line replaced by `pnpm test:desktop`.

## Setup

- **The plugin** builds the reactor as `startSwitchboard` would for itself, except for the channel: it loads the package's document models and upgrade manifests with `ImportPackageLoader`, opens the reactor store (`createReactorKysely`, PGlite under `PH_USER_DATA_DIR` or the Postgres URL), and builds with `ChannelScheme.CONNECT`, a JWT handler signing with the Switchboard's Renown identity, and the `polling` factory. The signer is `renown.signer`, so a later `renown.login` takes effect. The trust policy follows the host's settings: delegation only when enforcement is off; the local Renown read model (`auth.renown.source: "self"`) or the Renown URL otherwise.
- **The owner**: the tracker harness, hosted settings, a workspace, a project and issues. **The desktop**: a Switchboard under the desktop settings of 14 §3, its key delegated to Alice's address, loading the plugin and the project's package. [`subgraphs.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/s1-replica-plugin/subgraphs.ts) adds Q26's `q26AddRemote`, which stands in for `attachReplica`.

## Observed (criteria 1 and 2)

| Check                                                                    | Result                                                                                           |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| Replica holds every document with the owner's operation counts per scope | Yes (drive, workspace, project, four rosters, issues), 58.6 s after `add` on this loaded machine |
| The remote's channel                                                     | `GqlRequestChannel`, active                                                                      |
| Restart on the same data                                                 | Same key; the remote is listed again without adding it; ready in 53.5 s                          |
| An issue the owner created while the replica was down                    | Arrives after the restart (73.8 s from stop to equal counts)                                     |
| `issue-index` on the replica                                             | `listIssues` shows the owner's keys SO-1 to SO-7 and a rename made later on the owner            |
| Operations signed by the replica's key on the replicated documents       | 0 (the owner's bot signed 165 on the owner)                                                      |

## Observed (criterion 3)

Docker, `node:26` Playwright image, 8 GB VM shared with other jobs. Without file parallelism, plugin on: **33 passed, 2 failed, 11 skipped** (1,400 s).

- `fails to start, naming the port, when another program holds the pinned port`: failed in that run with a Knex pool timeout while the stores opened under load; **passes alone** (93 s). It failed the same way without the plugin in the baseline run.
- `starts the hosted switchboard host with exactly its plugins, and no claim route`: `ph run switchboard` exits with code 1. It fails without the plugin too, and the hosted host does not load the plugin. Cause not investigated.
- With parallel test files, the plugin run failed two start-timeout tests (ready within 120 s) and the baseline failed five. A stack start took 84 s with the plugin and 72 s without, at the same load. The plugin opens the reactor store before the Switchboard opens the read-model store, where the stock start opens both together.

## Wiring the stock start does and the plugin path doesn't

From `server-B4yaG3ob.mjs` (`initializeClient`, `:1981-2120`): the executor worker pool and the projection worker (a caller reactor owns its executor, `:1911`, `:1928`); the reactor-drive node view, drive write strategy and `ReactorDriveClient` (`:2092-2113`), so no `driveNodes` reach the API; the `NodeProcessor` read-model factory; keyframes, catch-up priority, processor timing and memory telemetry (defaults instead); `createSignaturePolicy` (not passed); the store lock and the PGlite preflight (`resolvePgliteStorageDirs` gives a caller reactor no reactor directory); the permissions backfill; the privacy signer fallback (`:2410`, only `options.privacy.signer`). None of these showed in criteria 1 to 3. The attachment reference read model is registered by the Switchboard for a caller reactor.
