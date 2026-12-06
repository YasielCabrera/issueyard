#!/usr/bin/env bash
# Runs the topology layer (tests/topology/compose.yaml): the services start in
# the background, the runner container runs Vitest on their network, and the
# stack is stopped afterwards. Nothing publishes a host port.
#
#   COMPOSE_PROJECT_NAME=tl-topology tests/topology/run.sh [vitest filter ...]
#
# COMPOSE_PROJECT_NAME scopes containers, network and volumes (default
# tl-topology). The data volumes are removed at the end; node_modules, dist,
# .ph and the home volume stay, so the next run skips the install and build.
# `docker compose -p <name> down -v` removes those too.
# TOPOLOGY_NM, TOPOLOGY_DIST and TOPOLOGY_PH name host directories to mount
# as node_modules, dist and .ph instead of the named volumes (CI, whose setup
# action already installed the dependencies and whose job built the stack).
# TOPOLOGY_KEEP=1 leaves the stack running after the run.
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
case "$(uname -s)" in
  MINGW* | MSYS* | CYGWIN*) root=$(cd "$root" && pwd -W) ;;
esac
export MSYS_NO_PATHCONV=1
export COMPOSE_PROJECT_NAME=${COMPOSE_PROJECT_NAME:-tl-topology}
export TOPOLOGY_ROOT=$root

playwright=$(sed -n "s/^  '@playwright\/test@\([0-9][0-9.]*\)':.*/\1/p" "$root/pnpm-lock.yaml" | head -1)
[[ -n "$playwright" ]] || {
  echo "no @playwright/test version in pnpm-lock.yaml" >&2
  exit 1
}
export TOPOLOGY_IMAGE=${TOPOLOGY_IMAGE:-mcr.microsoft.com/playwright:v${playwright}-noble}
PNPM_VERSION=$(sed -n 's/^  "packageManager": "pnpm@\(.*\)",/\1/p' "$root/package.json")
export PNPM_VERSION
export TOPOLOGY_VITEST_ARGS="$*"

compose=(docker compose -f "$root/tests/topology/compose.yaml")

# The topology run takes minutes, past the pull-request budget, so its tests
# are tagged slow. With TICKET_LANDIA_SKIP_SLOW set, as in CI's pull-request
# jobs, only the compose file is checked; the nightly `slow` job runs it all.
if [[ -n "${TICKET_LANDIA_SKIP_SLOW:-}" ]]; then
  "${compose[@]}" config --quiet
  echo "The topology tests are tagged slow: checked the compose file and skipped the run."
  exit 0
fi
data_volumes=(pg caddy hosted desktop-a desktop-b)

cleanup() {
  status=$?
  if [[ $status -ne 0 ]]; then
    "${compose[@]}" logs --no-color --tail 60 hosted desktop-a desktop-b caddy postgres || true
  fi
  if [[ -z "${TOPOLOGY_KEEP:-}" ]]; then
    "${compose[@]}" down --remove-orphans || true
    for volume in "${data_volumes[@]}"; do
      docker volume rm "${COMPOSE_PROJECT_NAME}_${volume}" >/dev/null 2>&1 || true
    done
  fi
  exit "$status"
}
trap cleanup EXIT

"${compose[@]}" down --remove-orphans >/dev/null 2>&1 || true
for volume in "${data_volumes[@]}"; do
  docker volume rm "${COMPOSE_PROJECT_NAME}_${volume}" >/dev/null 2>&1 || true
done

"${compose[@]}" up -d caddy desktop-a desktop-b
"${compose[@]}" run --rm --use-aliases runner
