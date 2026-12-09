#!/bin/sh
# Evaluates the alert rules of docs/specs/15 "Monitoring" every
# ALERT_INTERVAL_SECONDS. Each alert is one JSON line in /alerts/alerts.jsonl
# and on stdout, and is posted to ALERT_WEBHOOK_URL when that is set (B5: the
# operator's destination). The same alert repeats after ALERT_REPEAT_SECONDS
# while its condition holds. deploy/monitoring/README.md says where each
# signal comes from and which of the spec's signals have no source yet.
set -u

interval=${ALERT_INTERVAL_SECONDS:-30}
repeat=${ALERT_REPEAT_SECONDS:-1800}
ready_url=${SWITCHBOARD_URL:-http://switchboard:7879}/ready
state=/alerts/state
mkdir -p "$state"

# One value from one query; empty when the query fails (a failing probe never
# alerts). The processors keep their tables in schemas named by a hash, so the
# search path holds every schema of the database.
sql() {
  path=$(psql -d "$1" -X -A -t -q -c "select string_agg(quote_ident(nspname), ',') from pg_namespace where nspname not like 'pg\_%' and nspname <> 'information_schema'" 2>/dev/null || true)
  psql -d "$1" -X -A -t -q -c "set search_path to $path; $2" 2>/dev/null || true
}

fire() {
  rule=$1
  detail=$2
  last=$(cat "$state/$rule.fired" 2>/dev/null || echo 0)
  now=$(date +%s)
  [ $((now - last)) -ge "$repeat" ] || return 0
  echo "$now" >"$state/$rule.fired"
  line=$(printf '{"rule":"%s","at":"%s","detail":"%s"}' "$rule" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$detail")
  echo "$line" >>/alerts/alerts.jsonl
  echo "ALERT $line"
  if [ -n "${ALERT_WEBHOOK_URL:-}" ]; then
    wget -q -O /dev/null -T 10 --header 'Content-Type: application/json' \
      --post-data "$line" "$ALERT_WEBHOOK_URL" || echo "webhook failed for $rule" >&2
  fi
}

# `holds <rule> <seconds> <condition>`: true once the condition has been true for that long.
holds() {
  rule=$1
  seconds=$2
  if [ "$3" = yes ]; then
    since=$(cat "$state/$rule.since" 2>/dev/null || true)
    if [ -z "$since" ]; then
      date +%s >"$state/$rule.since"
      since=$(date +%s)
    fi
    [ $(($(date +%s) - since)) -ge "$seconds" ]
  else
    rm -f "$state/$rule.since"
    return 1
  fi
}

yes_if() { if [ "${1:-0}" -gt 0 ] 2>/dev/null; then echo yes; else echo no; fi; }

# The credential's expiry in whole days from now, or empty without a credential.
credential_days() {
  file=/data/.ph/.renown.json
  [ -f "$file" ] || return 0
  expires=$(printf '%s' "select coalesce(extract(epoch from ((:'content'::jsonb #>> '{user,credential,expirationDate}')::timestamptz)), 0)::bigint" |
    psql -d postgres -X -A -t -q -v content="$(cat "$file")" 2>/dev/null || true)
  [ -n "$expires" ] && [ "$expires" -gt 0 ] || return 0
  echo $(((expires - $(date +%s)) / 86400))
}

evaluate() {
  # Liveness and readiness
  if wget -q -O /dev/null -T 5 "$ready_url"; then ok=no; else ok=yes; fi
  holds ready-not-200 120 "$ok" && fire ready-not-200 "/ready has not answered 200 for 2 minutes"

  # Processor state
  errored=$(sql reactor "select count(*) from \"ProcessorCursor\" where status = 'errored'")
  [ "$(yes_if "$errored")" = yes ] && fire processor-errored "$errored processors errored"
  behind=$(sql reactor "select count(*) from \"ProcessorCursor\" c where exists (select 1 from operation_index_operations o where o.ordinal > c.\"lastOrdinal\" and o.\"writeTimestampUtcMs\" < now() - interval '60 seconds')")
  [ "$(yes_if "$behind")" = yes ] && fire processor-behind "$behind processors are more than 60 s behind the newest operation"

  # Sync
  letters=$(sql reactor "select count(*) from sync_dead_letters where created_at < now() - interval '1 hour'")
  [ "$(yes_if "$letters")" = yes ] && fire dead-letter-old "$letters dead letters older than 1 hour"

  # GitHub
  failing=$(sql readmodel "select count(*) from repository_runs where last_error is not null and last_error not like 'Reconnect needed%' and (last_synced_at is null or last_synced_at < now() - interval '30 minutes')")
  [ "$(yes_if "$failing")" = yes ] && fire github-repository-error "$failing repositories in error for 30 minutes"
  reconnect=$(sql readmodel "select count(*) from repository_runs where last_error like 'Reconnect needed%'")
  [ "$(yes_if "$reconnect")" = yes ] && fire github-reconnect-needed "$reconnect repositories need a reconnect"

  # Agents: operations the reactor denied, per signing key (the agent_calls table logs only calls that succeeded)
  denied=$(sql reactor "select count(*) from (select \"action\"->'context'->'signer'->'app'->>'key' as key from \"Operation\" where \"writeTimestampUtcMs\" > now() - interval '1 hour' group by 1 having count(*) >= 10 and count(*) filter (where \"deniedReason\" is not null) * 5 > count(*)) keys")
  [ "$(yes_if "$denied")" = yes ] && fire agent-denied-rate "$denied keys above 20% denied operations"

  # Bot credential
  days=$(credential_days)
  if [ -n "$days" ]; then
    [ "$days" -lt 14 ] && fire credential-expires-14d "the bot credential expires in $days days"
    [ "$days" -lt 3 ] && fire credential-expires-3d "the bot credential expires in $days days"
  fi

  # Bot key
  key=$(sed -n 's/.*"id"[[:space:]]*:[[:space:]]*"\(did:key:[^"]*\)".*/\1/p' /data/.ph/.renown.json 2>/dev/null | head -n 1)
  if [ -n "$key" ]; then
    foreign=$(sql readmodel "select count(*) from workspaces w where w.bot_app_key <> '$key' and not exists (select 1 from workspace_moves m where m.workspace_id = w.id)")
    [ "$(yes_if "$foreign")" = yes ] && fire bot-key-mismatch "$foreign workspaces name another bot key"
  fi

  # Clients
  if [ -n "${MIN_CLIENT_VERSION:-}" ]; then
    old=$(sql readmodel "select count(*) from devices where revoked_at is null and registered_at < now() - interval '14 days' and string_to_array(coalesce(client_version, '0'), '.')::int[] < string_to_array('$MIN_CLIENT_VERSION', '.')::int[]")
    [ "$(yes_if "$old")" = yes ] && fire device-below-minimum "$old devices below $MIN_CLIENT_VERSION for 14 days"
  fi

  # Sync volume: operations a signer wrote, bots excluded
  bots=$(sql readmodel "select string_agg(distinct quote_literal(lower(a)), ',') from workspaces, jsonb_array_elements_text(bot_addresses) a")
  bots=${bots:-"''"}
  for window in "1 minute:${SYNC_PER_MINUTE_LIMIT:-600}:sync-volume-minute" "1 day:${SYNC_PER_DAY_LIMIT:-20000}:sync-volume-day"; do
    span=${window%%:*}
    rest=${window#*:}
    limit=${rest%%:*}
    rule=${rest#*:}
    over=$(sql reactor "select count(*) from (select lower(\"action\"->'context'->'signer'->'user'->>'address') as signer from \"Operation\" where \"writeTimestampUtcMs\" > now() - interval '$span' group by 1 having count(*) > $limit and lower(\"action\"->'context'->'signer'->'user'->>'address') not in ($bots)) signers")
    [ "$(yes_if "$over")" = yes ] && fire "$rule" "$over signers over $limit operations in $span"
  done

  # Resources: each index query's p95 per minute (index_query_latency, written by
  # the index subgraph) against its 06 budget. The rows lag up to a minute, so
  # the window is the last 11 finished minutes: 10 of them with queries, and
  # every one over the budget.
  slow=$(sql readmodel "select string_agg(query, ', ' order by query) from (select query from index_query_latency where minute >= date_trunc('minute', now()) - interval '11 minutes' and minute < date_trunc('minute', now()) group by query having count(*) >= 10 and bool_and(p95_ms > case query when 'searchTickets' then 50 when 'searchTicketsDegraded' then 300 else 100 end)) slow")
  [ -n "$slow" ] && fire index-query-p95 "index query p95 above the budget for 10 minutes: $slow"

  # Resources
  if [ -n "${DATABASE_BYTES_LIMIT:-}" ]; then
    size=$(sql postgres "select pg_database_size('reactor') + pg_database_size('readmodel')")
    [ -n "$size" ] && [ "$size" -gt "$DATABASE_BYTES_LIMIT" ] && fire database-size "the databases hold $size bytes"
  fi
}

while true; do
  evaluate
  [ -z "${ALERT_ONCE:-}" ] || exit 0
  sleep "$interval"
done
