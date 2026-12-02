#!/usr/bin/env bash
# The last step of every CI job (AGENTS.md, "CI under two minutes"): fails
# the job when it ran longer than BUDGET_SECONDS, counted from JOB_START,
# which the job's first step sets. A job that missed the node_modules cache
# also gets the time its install took (INSTALL_SECONDS, from the setup
# action), which happens once per lockfile.
set -euo pipefail
elapsed=$(($(date +%s) - JOB_START))
install=${INSTALL_SECONDS:-0}
allowed=$((BUDGET_SECONDS + install))
job=${GITHUB_JOB:-local}
if ((install > 0)); then
  echo "The $job job ran ${elapsed} s; its budget is ${BUDGET_SECONDS} s plus ${install} s for a cold install."
else
  echo "The $job job ran ${elapsed} s; its budget is ${BUDGET_SECONDS} s."
fi
if ((elapsed > allowed)); then
  echo "::error::The $job job took ${elapsed} s, over its budget of ${BUDGET_SECONDS} s (BUDGET_SECONDS of the $job job in .github/workflows/ci.yml). AGENTS.md, \"CI under two minutes\", says what to do."
  exit 1
fi
