#!/usr/bin/env bash
# Rehearses the staging suite (tests/staging) against deploy/compose.yaml on
# this machine, from the repository root:
#
#   deploy/rehearsal/run.sh [vitest filter ...]      # builds nothing; see below
#   deploy/rehearsal/run.sh --down                   # removes the stack and its volumes
#
# The images must exist: `docker compose -p tl6-l9 --env-file deploy/.env
# -f deploy/compose.yaml -f deploy/rehearsal/compose.yaml build switchboard connect`
# (the first run of the suite writes deploy/.env; for the build alone, a file
# with POSTGRES_PASSWORD, HOME_DOMAIN, APP_DOMAIN and PUBLIC_URL does).
# The suite brings the stack up itself (tests/staging/rehearsal/stack.ts) and
# leaves it running, so a second run starts from the same databases. A pass
# here is a rehearsal: the real domain, TLS, Postgres, S3 and alert
# destination are B2-B5, so the staging criteria stay open.
set -euo pipefail
cd "$(dirname "$0")/../.."
export MSYS_NO_PATHCONV=1
project=${REHEARSAL_PROJECT:-tl6-l9}

if [[ "${1:-}" == "--down" ]]; then
  docker compose -p "$project" --env-file deploy/.env -f deploy/compose.yaml \
    -f deploy/rehearsal/compose.yaml --profile minio --profile backup \
    --profile restore --profile monitoring down -v --remove-orphans
  exit 0
fi

export TICKET_LANDIA_STAGING=1
export TICKET_LANDIA_STAGING_REHEARSAL=1
export TICKET_LANDIA_STAGING_URL=https://home.rehearsal.test
exec pnpm exec vitest run --no-file-parallelism --maxWorkers=1 --no-isolate \
  tests/staging "$@"
