#!/usr/bin/env bash
# Runs one verification journey against a fresh desktop stack (Renown double,
# Switchboard, Connect) on two free ports, keeps the evidence in the run's
# folder, and tears down what it started.
#
#   .claude/skills/verify-issueyard/scripts/verify.sh .verify/<run-id>/journey.e2e.ts [playwright args]
#
# Every *.e2e.ts in the run folder runs. Extra args go to `playwright test`
# (for example `-g "creates an issue"`).
set -euo pipefail

SKILL="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$SKILL/../../.." && pwd)"
cd "$ROOT"

target="${1:?usage: verify.sh .verify/<run-id>/journey.e2e.ts [playwright args]}"
shift
[ -d "$target" ] && RUN_DIR="$target" || RUN_DIR="$(dirname "$target")"
RUN_DIR="$(cd "$RUN_DIR" && pwd)"
case "$RUN_DIR" in
  "$ROOT"/.verify/*) ;;
  *) echo "verify.sh: the journey must live in .verify/<run-id>/ (got $RUN_DIR)" >&2; exit 2 ;;
esac

read -r SWITCHBOARD_PORT CONNECT_PORT < <(node -e '
  const net = require("node:net");
  const free = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
  Promise.all([free(), free()]).then((p) => console.log(p.join(" ")));
')

{
  echo "SWITCHBOARD_PORT=$SWITCHBOARD_PORT"
  echo "CONNECT_PORT=$CONNECT_PORT"
  echo "STARTED=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "GIT_REV=$(git rev-parse --short HEAD)"
  echo "GIT_DIRTY=$(git status --porcelain --untracked-files=no | wc -l | tr -d ' ')"
} > "$RUN_DIR/run.env"

cleanup() { "$SKILL/scripts/cleanup.sh" "$RUN_DIR" || true; }
trap cleanup EXIT
trap 'exit 130' INT TERM

echo "verify: building the desktop stack if sources changed"
node tests/desktop/stack.ts --build-only

echo "verify: Switchboard :$SWITCHBOARD_PORT, Connect :$CONNECT_PORT, evidence in ${RUN_DIR#"$ROOT"/}"
status=0
PH_NO_TELEMETRY=1 \
  ISSUEYARD_TEST_SWITCHBOARD_PORT="$SWITCHBOARD_PORT" \
  ISSUEYARD_TEST_CONNECT_PORT="$CONNECT_PORT" \
  VERIFY_RUN_DIR="$RUN_DIR" \
  pnpm exec playwright test -c "$SKILL/playwright.config.ts" "$@" || status=$?

echo "verify: exit $status"
echo "verify: report   ${RUN_DIR#"$ROOT"/}/report/index.html (pnpm exec playwright show-report ${RUN_DIR#"$ROOT"/}/report)"
echo "verify: results  ${RUN_DIR#"$ROOT"/}/results/ (screenshots, video.webm, trace.zip per test)"
exit "$status"
