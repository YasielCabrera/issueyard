# Q16: full-text search on the PGlite and Postgres read models

**Result on 6.3.0-dev.17: passes for `tsvector`, partial overall.** `to_tsvector`, the weighted `issues.search` column and its GIN index work on PGlite (PostgreSQL 17.5 in WASM) and on Postgres 17.11, and the index fills the column for all 10,000 issues on both. On PGlite, `searchIssues` meets both budgets of [06](../../specs/06-views-and-navigation.md#performance-budgets) on 10,000 issues: full text p95 28 to 30 ms (budget 50), degraded p95 176 to 217 ms (budget 300). On Postgres in Docker Desktop on the same Mac, the same rows and the same plan take about twice as long: full text p95 103 to 113 ms, degraded p95 337 to 429 ms. Two parts of the question did not run: the board over GraphQL, and the browser's `worker` against `in-process` backend. Run on 2026-12-08.

## Question

[13](../../specs/13-open-questions.md) Q16, procedure in [16 "Spikes"](../../specs/16-testing-and-verification.md#third-the-spikes-that-gate-their-own-milestone): seed 2,000 issues and load a board through the index subgraph against the budgets of 06; register a processor in Connect with the `worker` backend and with `in-process`; create and query a `tsvector` column on PGlite and on Postgres. Passes when the budgets hold over GraphQL and `tsvector` works on both stores. If not, the index runs in the browser with `in-process` for live local queries, and search falls back to `ILIKE` where `tsvector` isn't available.

This run answers the `tsvector` part, with the search numbers on 10,000 issues. The lead scoped it that way for the M10 tuning pass, because the `perf` job ([`tests/perf/server/`](../../../tests/perf/server/)) now measures the board and list budgets.

## Run it

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q16), where they still live.

```sh
pnpm spike:q16   # about 1 minute with the perf snapshot cached, 3 without; needs Docker and postgres:17-alpine for the Postgres half
```

It prints each query's numbers and writes [`last-run.json`](https://github.com/YasielCabrera/issueyard/blob/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q16/last-run.json). Without Docker or the image, the report records the Postgres half as not run, with the error.

## Setup

- **Rows.** The 10,000-issue workspace of the `perf` job: 8 projects, 6 statuses, 8 members, labels, comments and sub-issues from seed 7 ([`tests/perf/server/seed.ts`](../../../tests/perf/server/seed.ts)). The real `issue-index` processor builds it in PGlite from operations shaped as a seeded run delivers them, and [`dataset.ts`](../../../tests/perf/server/dataset.ts) keeps a snapshot. The descriptions and comments use a 46-word vocabulary, so a common word such as "deploy" matches 81% of the issues. That is a harder case than real text.
- **Postgres.** A `postgres:17-alpine` container on a loopback port (`docker run --pull never`). The processor's own migration (`initAndUpgrade`) creates the tables, the `search` column and the GIN index there. Every row of every index table is copied from PGlite with `json_agg` and `json_populate_recordset`, then `ANALYZE` runs, as autovacuum would on a running server.
- **Queries.** `searchIssues` as the resolver runs it, including the caller's scope, with `first: 20`. Each query is warmed twice, then timed 20 times: "deploy", "palette", the prefix "bil", "login cache", the phrase `"server timeout"`, "sync -board", the key "SC-120", and "webhook" in one project. Each mode is timed in turn: full text, then the degraded `ILIKE` mode of [06 "Degraded search"](../../specs/06-views-and-navigation.md#degraded-search).

## Machine

Apple M4 Max, 14 cores, 36 GB, Node 24.14.0. Other agents were running tests on the machine at the same time: the load average was 10 to 26 during the runs. Docker Desktop's VM has 14 vCPUs and also runs two Supabase stacks. This is not the reference runner of [16](../../specs/16-testing-and-verification.md#reference-machine).

## Observed

Two runs at load 10 to 17. The rows per query are from the first run (console), the last row spans both, and `last-run.json` holds the second. The times are in ms, nearest-rank, over 20 samples per query.

| Query (10,000 issues)  | PGlite full text p50 / p95 | Postgres full text p50 / p95 | PGlite degraded p50 / p95 | Postgres degraded p50 / p95 |
| ---------------------- | -------------------------- | ---------------------------- | ------------------------- | --------------------------- |
| deploy (8,141 matches) | 18 / 20                    | 64 / 87                      | 142 / 149                 | 251 / 311                   |
| palette                | 18 / 18                    | 65 / 77                      | 156 / 208                 | 263 / 348                   |
| bil (prefix)           | 18 / 20                    | 63 / 79                      | 157 / 199                 | 249 / 274                   |
| login cache            | 27 / 29                    | 102 / 129                    | 182 / 217                 | 317 / 411                   |
| "server timeout"       | 11 / 12                    | 14 / 16                      | 108 / 175                 | 163 / 205                   |
| sync -board            | 13 / 14                    | 34 / 42                      | 143 / 265                 | 223 / 267                   |
| SC-120                 | 1 / 2 (no hit)             | 1 / 2 (no hit)               | 86 / 92                   | 172 / 261                   |
| webhook, one project   | 9 / 10                     | 13 / 17                      | 25 / 27                   | 38 / 55                     |
| **All queries**        | **13–17 / 27–30**          | **49–58 / 103–113**          | **132–144 / 176–217**     | **243–260 / 337–429**       |

- **Plans.** `EXPLAIN ANALYZE` of the ranking statement for "deploy" shows the same plan on both stores: a bitmap index scan on `issues_search_idx`, then a bitmap heap scan that computes `ts_rank_cd` for each of the 8,141 matches, then a top-N sort. The scan took 28 ms on PGlite and 51 ms on Postgres. A `select 1` round trip took 0.1 ms on PGlite and 0.3 ms on Postgres, so the gap is execution in the container, not the connection. Nothing here separates Postgres itself from the Docker Desktop VM. A hosted Switchboard on its own host is unmeasured.
- **The key "SC-120" finds nothing in full-text mode, on both stores.** `tsQuery` strips the hyphen and searches for `sc120:*`, while `to_tsvector('simple', 'SC-120 …')` holds `sc-120`, `sc` and `120`. The palette still finds the issue, because it resolves refs with `resolveRef` first ([06](../../specs/06-views-and-navigation.md#command-palette)). The view's search field and `iy_search` miss it. The degraded mode finds it, because `ILIKE` matches the key. This is a defect in `tsQuery`, outside this spike.
- **Tuning.** Before these runs, the M10 pass changed `searchIssues` to rank on `issues` alone and read rows and snippets for the 20 hits only. It also orders by the selected rank, so `ts_rank_cd` runs once per match, not twice. This took "login cache" on PGlite from p50 79 / p95 132 ms to 27 / 29 ms. The `issue-index` processor now runs `ANALYZE` on its tables as they grow, because PGlite has no autovacuum.

## Decision

- `tsvector` works on both read models. Full-text search stays the primary mode, and the degraded mode stays the fallback for a read model without it, as 06 says.
- The CI rows of 06 run on PGlite, a local Switchboard's store, and there both search budgets hold. The `perf` job checks them on every pull request ([`tests/perf/server/search.test.ts`](../../../tests/perf/server/search.test.ts)).
- A hosted Switchboard on Postgres has no CI row in 06. Measure its search on the hosted deployment before the budgets are claimed for it. The Docker Desktop numbers above miss both budgets.
- Still open: the 2,000-issue board over GraphQL through a running Switchboard. The `perf` job measures the resolvers, without the GraphQL layer. Also open: the browser's `worker` against `in-process` processor backend.
