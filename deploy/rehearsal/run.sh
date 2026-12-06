#!/usr/bin/env bash
# Rehearses the staging suite (tests/staging) against deploy/compose.yaml on
# this machine, from the repository root:
#
#   deploy/rehearsal/run.sh [--keep] [vitest filter ...]   # builds nothing; see below
#   deploy/rehearsal/run.sh --down                   # removes the stack and its volumes
#
# The images must exist: `docker compose -p tl6-l9 --env-file deploy/.env
# -f deploy/compose.yaml -f deploy/rehearsal/compose.yaml build switchboard connect`
# (the first run of the suite writes deploy/.env; for the build alone, a file
# with POSTGRES_PASSWORD, HOME_DOMAIN, APP_DOMAIN and PUBLIC_URL does).
# The suite brings the stack up itself (tests/staging/rehearsal/stack.ts) and
# leaves it running afterwards for a look at the logs. A pass
# here is a rehearsal: the real domain, TLS, Postgres, S3 and alert
# destination are B2-B5, so the staging criteria stay open.
set -euo pipefail
cd "$(dirname "$0")/../.."
export MSYS_NO_PATHCONV=1
project=${REHEARSAL_PROJECT:-tl6-l9}

down() {
  docker compose -p "$project" --env-file deploy/.env -f deploy/compose.yaml \
    -f deploy/rehearsal/compose.yaml --profile s3 --profile backup \
    --profile restore --profile monitoring down -v --remove-orphans
}

if [[ "${1:-}" == "--down" ]]; then
  down
  exit 0
fi
# Each run starts from an empty stack: the restore drill replaces the bot's
# keypair, and the Renown double of a later run knows nothing of the old one.
# `--keep` reuses the stack of the last run (only for runs that skip the drill).
if [[ "${1:-}" == "--keep" ]]; then
  shift
else
  down
fi

export TICKET_LANDIA_STAGING=1
export TICKET_LANDIA_STAGING_REHEARSAL=1
export TICKET_LANDIA_STAGING_URL=https://home.rehearsal.test
exec pnpm exec vitest run --no-file-parallelism --maxWorkers=1 --no-isolate \
  "${@:-tests/staging}"
