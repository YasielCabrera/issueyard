# Monitoring

`check.sh` evaluates the alert rules of
[15 "Monitoring"](../../docs/specs/15-deployment-and-operations.md#monitoring)
once every `ALERT_INTERVAL_SECONDS` (30). It runs as the `monitor` service of
`deploy/compose.yaml` (profile `monitoring`) in a `postgres:16-alpine`
container, which carries `psql` and `wget` and needs nothing else. It reads
the two databases, the identity files in `/data/.ph` and `/ready`, and writes
every alert as one JSON line, `{"rule","at","detail"}`:

- to stdout and `/alerts/alerts.jsonl` (the `alerts-data` volume);
- as a `POST` to `ALERT_WEBHOOK_URL` when it is set. **That is where B5 plugs
  in**: an incoming-webhook URL of the operator's chat or paging service, or
  a small relay to e-mail or an OTel collector. Nothing here chooses one.

An alert repeats every `ALERT_REPEAT_SECONDS` (30 minutes) while its condition
holds.

```sh
docker compose --env-file deploy/.env -f deploy/compose.yaml --profile monitoring up -d monitor
docker compose --env-file deploy/.env -f deploy/compose.yaml --profile monitoring logs -f monitor
```

| Rule                                              | Spec row               | Signal read                                                                                                                   | Condition                                                                                                                                                                                       |
| ------------------------------------------------- | ---------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ready-not-200`                                   | Liveness and readiness | `GET /ready`                                                                                                                  | Not `200` for 2 minutes                                                                                                                                                                         |
| `processor-errored`                               | Processor state        | `ProcessorCursor.status` (reactor)                                                                                            | Any processor `errored`                                                                                                                                                                         |
| `processor-behind`                                | Processor state        | `ProcessorCursor.lastOrdinal` against `operation_index_operations`                                                            | An operation older than 60 s that a processor hasn't taken. The cursor names no processor (one cursor per drive and processor, one shared stream), so `ticket-index` is covered with the others |
| `dead-letter-old`                                 | Sync                   | `sync_dead_letters.created_at` (reactor)                                                                                      | A dead letter older than 1 hour                                                                                                                                                                 |
| `github-repository-error`                         | GitHub                 | `repository_runs.last_error`, `last_synced_at` (read model)                                                                   | An error with no sync for 30 minutes                                                                                                                                                            |
| `github-reconnect-needed`                         | GitHub                 | `repository_runs.last_error`                                                                                                  | Any `Reconnect needed`                                                                                                                                                                          |
| `agent-denied-rate`                               | Agents                 | `Operation.deniedReason` per signing app key (reactor)                                                                        | At least 10 operations in an hour, over 20% denied                                                                                                                                              |
| `credential-expires-14d`, `credential-expires-3d` | Bot credential         | `user.credential.expirationDate` in `/data/.ph/.renown.json`                                                                  | Fewer than 14, and fewer than 3, days left                                                                                                                                                      |
| `bot-key-mismatch`                                | Bot key                | `workspaces.bot_app_key` against the credential's key (`credentialSubject.id` in `/data/.ph/.renown.json`), `workspace_moves` | A workspace names another key and isn't being moved                                                                                                                                             |
| `device-below-minimum`                            | Clients                | `devices.client_version`, `registered_at`; `TICKET_LANDIA_MIN_CLIENT_VERSION`                                                 | A device registered 14 days ago or more, below the minimum. Needs the variable                                                                                                                  |
| `sync-volume-minute`, `sync-volume-day`           | Sync volume            | `Operation.writeTimestampUtcMs` per signer address (reactor); bots excluded                                                   | A signer over 600 operations in a minute or 20,000 in a day (`SYNC_PER_MINUTE_LIMIT`, `SYNC_PER_DAY_LIMIT`)                                                                                     |
| `index-query-p95`                                 | Resources              | `index_query_latency` (read model): each index query's p95 per minute, written by the index subgraph                          | `listTickets` or `ticketGroups` over 100 ms, `searchTickets` over 50 ms (300 ms degraded), in every one of at least 10 of the last 11 finished minutes                                          |
| `database-size`                                   | Resources              | `pg_database_size` of both databases                                                                                          | Over `DATABASE_BYTES_LIMIT`. Unset, no alert                                                                                                                                                    |

## What no signal covers yet

These rows of the spec's table can't be alerted on from what a Switchboard
records today. Each needs a change in the product or a destination's own
probe, so the criteria 14-22 and 15-11 cover the rules above and not these.

- **Documents in `ERROR`** (Sync row): the reactor has no table of them; only
  dead letters are read.
- **`agent_calls` rate and error rate**: the table logs only calls that
  succeeded (`recordCall` in `processors/agent-gateway/mcp.ts`). The denied
  rate comes from the reactor's own denied operations instead, which counts
  what the reactor refused and not what the gateway refused before signing.
- **Per workspace** sync volume: operations don't carry their workspace, so
  the count is per signer across the Switchboard. It alerts wherever the
  spec's per-workspace count would, and also when a signer's total over
  several workspaces crosses the line.
- **"Below the minimum for 14 days"** is approximated by the registration age,
  because `devices` records no last-seen time.

## Provoking an alert

`ALERT_ONCE=1` makes `check.sh` evaluate once and exit, so
`docker compose ... run --rm -e ALERT_ONCE=1 -e ALERT_REPEAT_SECONDS=0 monitor`
prints what would fire now. `tests/staging/monitoring.staging.test.ts` uses
that after writing the state a signal reads, and removes it afterwards.
