#!/bin/sh
# Dumps both databases of the hosted Switchboard and its bot identity files
# into /backups/<UTC stamp>/ (15 "Backup and restore"), every
# BACKUP_INTERVAL_SECONDS, and deletes the ones older than BACKUP_KEEP_DAYS.
# BACKUP_ONCE=1 takes one backup and exits. A folder is renamed into place
# only when complete, so a crashed run leaves no half backup that restore.sh
# could pick.
set -eu

databases=${BACKUP_DATABASES:-reactor readmodel}
interval=${BACKUP_INTERVAL_SECONDS:-3600}
keep=${BACKUP_KEEP_DAYS:-30}

backup_once() {
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  work=/backups/$stamp.partial
  mkdir -p "$work"
  # Back to back, so the two dumps are as close in time as one process makes them.
  for database in $databases; do
    pg_dump --format=custom --file="$work/$database.dump" "$database"
  done
  if [ -f /data/.ph/.keypair.json ] && [ -f /data/.ph/.renown.json ]; then
    tar -C /data -cf "$work/identity.tar" .ph/.keypair.json .ph/.renown.json
  else
    echo "backup: no bot identity files under /data/.ph, so this backup has none" >&2
  fi
  mv "$work" "/backups/$stamp"
  find /backups -maxdepth 1 -type d -name '20*' -mtime +"$keep" -exec rm -rf {} +
  echo "backup: $stamp"
}

while true; do
  backup_once || echo "backup: failed" >&2
  [ -z "${BACKUP_ONCE:-}" ] || exit 0
  sleep "$interval"
done
