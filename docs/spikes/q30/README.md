# Q30: can code outside `onOperations` write a processor's tables?

**Result on 6.3.0-dev.17: passes, on PGlite and on Postgres 16.** A function exported by a processor factory's module inserts rows into that processor's namespace when a subgraph mutation calls it and when a `module.http` route calls it. Both inserts commit in a transaction that refuses a taken key, and a subgraph query reads the rows back. The subgraph's own `relationalDb` has no write method, as the docs say. Run on 2026-12-01.

## Question

[13](../../specs/13-open-questions.md) Q30, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#first-the-spikes-that-gate-m1): a function exported by a processor factory's module inserts a row into that processor's namespace. Call it from a subgraph mutation and from a `module.http` route, outside `onOperations`. Passes when both inserts commit and a subgraph query reads the rows.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q30), where they still live.

```sh
pnpm spike:q30
```

It takes about a minute, prints the report and writes it to [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q30/last-run.json). The Postgres half starts a throwaway container from the `postgres:16-alpine` image already cached on this machine (`docker run --pull never`, loopback port 37301) and stops it at the end. Without Docker or the image, the report records the Postgres half as not run, with the error.

## Setup

- [`processor.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q30/processor.ts): the module a processor factory would live in.
  - `Q30Reservations`, a `RelationalDbProcessor` whose `getNamespace` returns one name for every drive and whose `onOperations` writes nothing. Its table is `q30_reservations` (`key` primary key, `source`, `reserved_at`).
  - The factory's outer function, which the host calls once with its module, opens the namespace with `module.relationalDb.createNamespace`, runs the migration and keeps the handle in module scope. It also mounts one route, `POST /api/<package>/q30/reservations` (`auth: "public"`).
  - `reserve(key, source)`, exported, runs one transaction that reads the key and inserts the row, or fails with "Key … is taken." It stands for the allocator's `reserveKey` and `reserveSlug` ([02 "Allocator protocol"](../../specs/02-architecture.md#allocator-protocol)).
- [`subgraph.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q30/subgraph.ts) imports `reserve` from `./processor.js`:
  - the mutation `q30Reserve(key)` calls it;
  - the query `q30Rows` reads the table through `Q30Reservations.query(driveId, subgraph.relationalDb)`, the documented read path;
  - the control mutation `q30DirectWrite` looks for an `insertInto` on the subgraph's own query builder.
- The run: two keys through the mutation and two through the route, then each path tries a key the other one holds, then the control, then the query.
- Three Switchboards, each loading the spike as a package through the [in-process harness](../../../tests/harness/switchboard/):
  1. PGlite, `auth.enabled` false, the four flags on, anonymous calls.
  2. PGlite under the settings of 14 §3 that the harness sets (`auth.enabled`, `resolveIdentity`, `documentPermissions`, `defaultProtection`, `requireAuthenticatedCaller`, one operator in `ADMINS`). Both calls carry the operator's bearer token.
  3. Postgres 16 for both stores, `auth.enabled` false, the four flags on. The harness fixes its stores to PGlite, so [`postgres.ts`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q30/postgres.ts) starts the Switchboard with the same config and package loading and with `storage.reactor.url` and `storage.readModel.url` set.

## Observed

The same on all three Switchboards:

| Step                                    | Result                                                                                 |
| --------------------------------------- | -------------------------------------------------------------------------------------- |
| Mutation reserves `m-1`, `m-2`          | `ok: true`, `factoryOpened: true` (the subgraph saw the handle the factory had opened) |
| Route reserves `r-1`, `r-2`             | `201`, `ok: true`                                                                      |
| Mutation reserves `r-1`, held by route  | `ok: false`, "Key r-1 is taken."                                                       |
| Route reserves `m-1`, held by mutation  | `409`, "Key m-1 is taken."                                                             |
| Control: `subgraph.relationalDb` insert | The query builder has no `insertInto`                                                  |
| Query `q30Rows`                         | 4 rows: `m-1` and `m-2` from the mutation, `r-1` and `r-2` from the route              |

- The control agrees with the docs (Serve processor data from a subgraph): the builder `query(driveId, subgraph.relationalDb)` returns has `selectFrom`, `selectNoFrom`, `with` and `withRecursive`, and no write method. A write must go through a handle a factory opened.
- Outside the question: on the enforced Switchboard, an anonymous `POST` to the `auth: "public"` route also got `201`, although `requireAuthenticatedCaller` is on. That bears on Q34, which another spike owns.
- Harness note, not a finding: when a harness Switchboard stops, its package manager loads the package once more after the harness removed the data folder, and logs "cannot host HTTP routes … has no usable name in its package.json". The routes worked during the run.

## What the run doesn't show

- **Module sharing in a built package.** The harness loads `processors` and `subgraphs` from the same TypeScript source, so both import one instance of `processor.ts`. A package built with `ph build` loads `dist/node/processors` and `dist/node/subgraphs` as two entries. The installed `powerhouse-vetra-packages` build puts shared code in chunks (`bundle-mjs-*.mjs`), which suggests that one module instance is shared there too. This spike doesn't build the package. Check it when the first real allocator module ships, by calling `reserve` from a mutation on a `ph build` output.
- Concurrency between the two paths isn't measured. The transaction and the primary key refuse a duplicate in sequence. PGlite runs one connection, so a race would show only on Postgres.

## Decision

- **Functions exported by the owning module write the private tables, as [02 "Read path"](../../specs/02-architecture.md#read-path) specifies.** The factory's outer function opens the namespace once, keeps the handle in module scope, and exports the functions that mutations, routes and github-sync's import call. The fallback of 13 isn't needed, and 02, 03 and 18 stay as written.
- A function called before the factory has run has no handle. The allocator's functions must fail with a clear error in that case, as `reserve` does here.
