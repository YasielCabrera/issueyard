#!/usr/bin/env bash
# The last step of every pull-request CI job (AGENTS.md, "CI under two
# minutes"): warns when the job ran longer than BUDGET_SECONDS, counted from
# JOB_START, which the job's first step sets. A cold install's time
# (INSTALL_SECONDS, from the setup action) doesn't count: it happens once per
# lockfile.
set -euo pipefail
elapsed=$(($(date +%s) - JOB_START - ${INSTALL_SECONDS:-0}))
echo "The ${GITHUB_JOB:-local} job ran ${elapsed} s; its budget is ${BUDGET_SECONDS} s."
if ((elapsed > BUDGET_SECONDS)); then
  echo "::warning::The ${GITHUB_JOB:-local} job ran ${elapsed} s, over its ${BUDGET_SECONDS} s budget. Tag its slowest tests slow, or split the job (AGENTS.md, \"CI under two minutes\")."
fi
