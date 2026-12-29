#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ -n "${BACKUP_ONCE:-}" ]; then
  exec node snapshot.ts backup
fi
interval=${BACKUP_INTERVAL_SECONDS:-3600}
while true; do
  if node snapshot.ts backup; then
    sleep "$interval"
  else
    # A first boot can still be creating the databases. Do not leave it
    # without a verified backup for the whole normal interval.
    echo "backup: failed, prior snapshots retained" >&2
    sleep 60
  fi
done
