#!/usr/bin/env bash
# Read-only: is this checkout ready to verify, and is a run's stack worth
# driving? Prints one line per check; exits 1 when a check fails.
#
#   .claude/skills/verify-issueyard/scripts/doctor.sh                       # the checkout
#   .claude/skills/verify-issueyard/scripts/doctor.sh .verify/<run-id>   # also that run's stack
set -uo pipefail

SKILL="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$SKILL/../../.." && pwd)"
cd "$ROOT"
fail=0
ok() { echo "ok    $*"; }
bad() { echo "FAIL  $*"; fail=1; }
warn() { echo "warn  $*"; }

node_major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
[ "$node_major" -ge 24 ] && ok "node $(node -v)" || bad "node 24+ needed to run tests/desktop/stack.ts (found $(node -v 2>/dev/null))"
[ -x node_modules/.bin/ph-cli ] && [ -x node_modules/.bin/playwright ] && ok "dependencies installed" || bad "run pnpm install"
[ "${PH_NO_TELEMETRY:-}" = 1 ] && ok "PH_NO_TELEMETRY=1" || warn "PH_NO_TELEMETRY unset in this shell (verify.sh sets it for the run)"

chrome="$(node -e 'const {chromium}=require("@playwright/test");const p=chromium.executablePath();process.stdout.write(require("fs").existsSync(p)?p:"")' 2>/dev/null)"
[ -n "$chrome" ] && ok "Playwright Chromium installed" || bad "run: pnpm exec playwright install chromium --no-shell"

stale="$(node --input-type=module -e "import {buildIsStale} from './tests/desktop/stack.ts'; console.log(buildIsStale())" 2>/dev/null)"
case "$stale" in
  false) ok "desktop build is newer than the sources ($(cat .ph/ci-stacks/build-stamp 2>/dev/null))" ;;
  true) warn "desktop build is stale; verify.sh rebuilds it first (several minutes)" ;;
  *) bad "could not read the build state from tests/desktop/stack.ts" ;;
esac
echo "info  HEAD $(git rev-parse --short HEAD), $(git status --porcelain --untracked-files=no | wc -l | tr -d ' ') modified tracked files"

leftover=( .ph/ci-stacks/verify-* )
if [ -e "${leftover[0]}" ]; then
  warn "stack data left by stopped runs: ${leftover[*]} (cleanup.sh <run-dir> removes a run's)"
fi

if [ $# -gt 0 ]; then
  RUN_DIR="$(cd "$1" && pwd)"
  if [ ! -f "$RUN_DIR/run.env" ]; then
    bad "no run.env in $1; start the run with verify.sh"
  else
    # shellcheck disable=SC1091
    . "$RUN_DIR/run.env"
    echo "info  run $(basename "$RUN_DIR") started $STARTED at $GIT_REV ($GIT_DIRTY modified)"
    [ "$GIT_REV" = "$(git rev-parse --short HEAD)" ] || warn "HEAD moved since this run started; its stack serves the older build"
    for pair in "Switchboard:$SWITCHBOARD_PORT:/ready" "Connect:$CONNECT_PORT:/"; do
      IFS=: read -r name port probe <<<"$pair"
      pid="$(lsof -nP -tiTCP:"$port" -sTCP:LISTEN 2>/dev/null | head -1)"
      if [ -z "$pid" ]; then echo "info  $name :$port not listening (run finished or not started)"; continue; fi
      leader="$(ps -o command= -p "$(ps -o pgid= -p "$pid" | tr -d ' ')" 2>/dev/null)"
      [[ "$leader" == *ph-cli*desktop* ]] || { bad "$name :$port is held by another program: $leader"; continue; }
      code="$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$port$probe")"
      [ "$code" = 200 ] && ok "$name :$port answers $probe" || bad "$name :$port answers $probe with $code"
    done
  fi
fi
exit "$fail"
