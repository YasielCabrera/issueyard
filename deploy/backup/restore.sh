#!/bin/sh
# Restores both databases, and the bot identity files unless told not to, from
# a backup of backup.sh. Run it with the Switchboard stopped:
#
#   docker compose --env-file deploy/.env -f deploy/compose.yaml stop switchboard
#   docker compose --env-file deploy/.env -f deploy/compose.yaml --profile restore run --rm restore latest
#   docker compose --env-file deploy/.env -f deploy/compose.yaml start switchboard
#
# `--without-identity` leaves /data/.ph as it is: the second run of the restore
# drill, which starts from a keypair the volume was given afresh.
set -eu

databases=${BACKUP_DATABASES:-reactor readmodel}
wanted=${1:-latest}
identity=yes
[ "${2:-}" != "--without-identity" ] || identity=no

if [ "$wanted" = latest ]; then
  wanted=$(ls -1 /backups | grep '^20[0-9TZ]*$' | sort | tail -n 1 || true)
fi
dir=/backups/$wanted
[ -n "$wanted" ] && [ -d "$dir" ] || {
  echo "restore: no backup '$wanted' under /backups" >&2
  exit 1
}

for database in $databases; do
  [ -f "$dir/$database.dump" ] || {
    echo "restore: $dir has no $database.dump" >&2
    exit 1
  }
done

for database in $databases; do
  psql -d postgres -v ON_ERROR_STOP=1 -q -c \
    "select pg_terminate_backend(pid) from pg_stat_activity where datname = '$database' and pid <> pg_backend_pid()" \
    >/dev/null
  dropdb --if-exists "$database"
  createdb "$database"
  pg_restore --no-owner --exit-on-error --dbname="$database" "$dir/$database.dump"
done

if [ "$identity" = yes ]; then
  [ -f "$dir/identity.tar" ] || {
    echo "restore: $dir has no identity.tar; pass --without-identity to restore the databases alone" >&2
    exit 1
  }
  mkdir -p /data/.ph
  tar -C /data -xf "$dir/identity.tar"
  # The image's user is `node`, uid 1000.
  chown -R 1000:1000 /data/.ph
  chmod 600 /data/.ph/.keypair.json /data/.ph/.renown.json
fi
echo "restore: $wanted"
