# Q19: a timer in a processor factory, and the hosted image

**Result on 6.3.0-dev.17: passes.** A processor factory's outer function, which the host called once for a Switchboard with two drives, started one 60-second timer and registered one fixed-path route. Each tick took the lock row and wrote with `module.dispatch`, and the writes were stored as the bot's. A fresh lock held by another process made one tick skip, and the next tick after the lock's TTL took it over. After one drive was deleted, the route still answered and the timer kept writing. An image that runs `ph run switchboard` from this repository, with its build, host files and plugins, started and served `/graphql` with the four plugins of [02 "Hosts"](../../specs/02-architecture.md#hosts). One finding: `ph build` can't run in a plain Node image, because it calls `pnpm`. Run on 2026-12-02.

## Question

[13](../../specs/13-open-questions.md) Q19, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#third-the-spikes-that-gate-their-own-milestone): a processor factory starts a 60-second interval and writes with `module.dispatch`, behind a lock row, and registers one fixed-path route from its outer function. Start a Switchboard with two drives, so the per-drive function runs twice, then remove one drive. Build an image that runs `ph run switchboard` with our plugins and start it. Passes when one timer runs, its writes are stored, the route is registered once and still answers after the drive is gone, and the image serves `/graphql` with the plugins of 02.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q19), where they still live.

```sh
pnpm spike:q19         # the in-process part, about 15 seconds
pnpm spike:q19-image   # the image part, about 3 minutes; needs Docker and node:26-slim
```

Each prints its report and writes it, to [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q19/last-run.json) and [`image-last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q19/image-last-run.json). Ids and job ids are fresh on every run; the outcomes are the same.

## Setup

### In-process part

- An in-process Switchboard ([harness](../../../tests/harness/switchboard/)) with PGlite, `auth.enabled` false and the four flags on, signed in as `q19-bot`. It loads the throwaway model of [`tests/harness/spike-model/`](../../../tests/harness/spike-model/) and [`processor.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q19/processor.ts). No drive is declared.
- [`processor.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q19/processor.ts), the shape [02 "Processor instances"](../../specs/02-architecture.md#processor-instances) gives the GitHub poller and the daily automation:
  - The outer function opens one namespace (`processor_locks`, `ticks`), starts one timer with the [clock seam](../../../tests/harness/clock/)'s `after(60_000, …)` and starts it again after each tick ends, so ticks never overlap, and registers `POST q19/status` on `module.http`.
  - Each tick takes the lock row named `q19-poller` (free, its own, or a heartbeat older than the 90-second TTL, in one `INSERT … ON CONFLICT DO UPDATE … WHERE`), then dispatches one `INCREMENT` to a target document with `module.dispatch.execute`, and records the outcome in `ticks`.
  - The per-drive function only returns a record.
- The script hands the processor a `TestClock` before the Switchboard starts, and moves it one interval at a time.
- Steps: create two `powerhouse/document-drive` drives and a spike document in the second; give the route the target; two intervals; set the lock row to another holder with a fresh heartbeat; two more intervals; delete the first drive; one more interval and a route call.

### Image part

- [`Dockerfile`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q19/Dockerfile): `node:26-slim`, the whole checkout with its `node_modules` and its `ph build` output (the file [`Dockerfile.dockerignore`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q19/Dockerfile.dockerignore) leaves out `.git`, `.ph` and test data), `PH_USER_DATA_DIR=/data` as a volume, and `ph-cli run switchboard` as the entrypoint. It is the `switchboard` target of [15 "The hosted images"](../../specs/15-deployment-and-operations.md#the-hosted-images) without its hardening.
- [`image.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q19/image.ts) runs `ph build` on the host, builds the image with the repository root as the context, runs `migrate` once, then starts the image with `--port <free port> --strictPort`, the hosted column of [15's environment table](../../specs/15-deployment-and-operations.md#configuration) (`AUTH_ENABLED`, `RESOLVE_CALLER_IDENTITY`, `DOCUMENT_PERMISSIONS_ENABLED`, `DEFAULT_PROTECTION=false`, `REQUIRE_AUTHENTICATED_CALLER`, `ADMINS`, `LOG_LEVEL=info`), and `RENOWN_URL` pointing at the [Renown double](../../../tests/harness/renown/). The container shares the host's network to reach the double on loopback.
- Against the running container: `/ready`, `/health`, `{ __typename }` on `/graphql` without a token and as the operator, and `createEmptyDocument` on `/graphql/r` as a member and as the operator.

## Observed

### In-process part

| Step                            | Outer calls | Per-drive calls | Timers | Routes | Pending timers | Tick outcome               |
| ------------------------------- | ----------- | --------------- | ------ | ------ | -------------- | -------------------------- |
| Two drives                      | 1           | 2               | 1      | 1      | 1              |                            |
| Interval 1, 2                   |             |                 |        |        | 1              | dispatched, `READ_READY`   |
| Interval 3, lock held elsewhere |             |                 |        |        | 1              | lock held, nothing written |
| Interval 4, after the TTL       |             |                 |        |        | 1              | dispatched, `READ_READY`   |
| Drive one deleted, interval 5   | 1           | 2               | 1      | 1      | 1              | dispatched, `READ_READY`   |

- The target document holds four `INCREMENT` operations, each signed by the Switchboard's key, and its counter is 4.
- The deleted drive's instance got `onDisconnect`. The route answered `200` afterwards, and the factory was not called again.
- Nothing in the processor host stopped the timer or the route; both live in module scope, as 02 says.

### Image part

| Check                                             | Result                                                                                                                     |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `docker build`                                    | Built in 136 s; the image is 2.4 GB, almost all of it `node_modules`                                                       |
| `migrate`                                         | Exit 0: "No PostgreSQL URL configured. Skipping migrations." PGlite migrates at start                                      |
| `/ready`                                          | `200` 9 s after `docker run`                                                                                               |
| `/health`                                         | `200`                                                                                                                      |
| `/graphql`, `{ __typename }`, no token            | `401 Authentication required`                                                                                              |
| `/graphql`, `{ __typename }`, the operator        | `200`                                                                                                                      |
| `/graphql/r`, `createEmptyDocument`, a member     | Refused: `Forbidden: insufficient permissions to write through the reactor subgraph: only the Switchboard's ADMINS may, …` |
| `/graphql/r`, `createEmptyDocument`, the operator | Created                                                                                                                    |

The container logged `composition: 4 plugin(s) in order — switchboard-attachments, switchboard-privacy, issueyard-reactor-writes, issueyard-protect-drives`, then `Loading packages: /app` (the project's own build, which has no document models yet), `Reactor subgraph write mutations are refused to callers outside ADMINS` and `Protected the declared drives issueyard-system in the permission tables`.

- `ph build` inside `node:26-slim` fails. It runs `tsc` through the project's package manager (`resolveCommand(agent, "execute-local", ["tsc", …])` in `ph-cli`'s build), the image has no `pnpm`, and the build stops with `/bin/sh: 1: pnpm: not found` followed by `✘ tsc reported the type errors above`, although there were none. The run builds on the host instead; the build stage of 15 installs with `pnpm` and so has it.

## Decision

- **Passes. The fallback of 13 doesn't apply**: the GitHub poller and the daily automation run on a timer from their processor factories, and the self-hosted home runs our own image.
- The specs already describe this shape ([02 "Side effects"](../../specs/02-architecture.md#side-effects), [02 "Processor instances"](../../specs/02-architecture.md#processor-instances), [08 "Schedule"](../../specs/08-github-sync.md#schedule)); their Q19 references now point here. 15's build stage gains one requirement: `pnpm` on the `PATH` when `ph build` runs.
- Not shown: two Switchboard processes sharing one Postgres read model, where the lock row is what keeps one poller. The run stood in for the second process by writing its lock row. Also not shown: a factory called twice in one process, as a code reload in Vetra may do. The lock holder is the process, so the two timers would both pass the lock; product code names each timer's holder uniquely, or keeps a module-scope flag so the outer function starts one timer.
