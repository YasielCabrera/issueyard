#!/usr/bin/env bash
# Stops the desktop stack a verification run started and removes its stack
# data. Finds the stack by the ports in <run-dir>/run.env and kills only the
# `ph-cli run desktop` process group listening there. Keeps the run folder:
# the evidence survives.
#
#   .claude/skills/verify-issueyard/scripts/cleanup.sh .verify/<run-id>
set -uo pipefail

SKILL="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$SKILL/../../.." && pwd)"
RUN_DIR="$(cd "${1:?usage: cleanup.sh .verify/<run-id>}" && pwd)"
RUN_ID="$(basename "$RUN_DIR")"
[ -f "$RUN_DIR/run.env" ] || { echo "cleanup: no run.env in $RUN_DIR" >&2; exit 2; }
# shellcheck disable=SC1091
. "$RUN_DIR/run.env"

own_pgid="$(ps -o pgid= -p $$ | tr -d ' ')"
groups=()
for port in "$SWITCHBOARD_PORT" "$CONNECT_PORT"; do
  for pid in $(lsof -nP -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null); do
    pgid="$(ps -o pgid= -p "$pid" | tr -d ' ')"
    leader="$(ps -o command= -p "$pgid" 2>/dev/null || true)"
    if [[ "$leader" != *ph-cli* || "$pgid" == "$own_pgid" ]]; then
      echo "cleanup: port $port is held by pid $pid ($leader), not a stack this run started; left alone" >&2
      continue
    fi
    groups+=("$pgid")
  done
done

if [ "${#groups[@]}" -gt 0 ]; then
  # shellcheck disable=SC2207 # bash 3.2 (macOS) has no mapfile; pgids are digits
  groups=($(printf '%s\n' "${groups[@]}" | sort -u))
  for g in "${groups[@]}"; do echo "cleanup: stopping stack process group $g"; kill -TERM -- "-$g" 2>/dev/null || true; done
  for _ in $(seq 1 30); do
    alive=0
    for g in "${groups[@]}"; do kill -0 -- "-$g" 2>/dev/null && alive=1; done
    [ "$alive" = 0 ] && break
    sleep 1
  done
  for g in "${groups[@]}"; do kill -KILL -- "-$g" 2>/dev/null || true; done
fi

shopt -s nullglob
for dir in "$ROOT"/.ph/ci-stacks/verify-"$RUN_ID"-*; do
  echo "cleanup: removing stack data ${dir#"$ROOT"/}"
  rm -rf "$dir"
done
echo "cleanup: done; evidence kept in ${RUN_DIR#"$ROOT"/}"
