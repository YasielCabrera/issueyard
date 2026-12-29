#!/bin/sh
# Stop Switchboard first. Restore refuses to replace a database with clients.
set -eu
cd "$(dirname "$0")"
exec node snapshot.ts restore "$@"
