#!/usr/bin/env bash
# Downloads the per-file test times that the shards of a run on main
# recorded, into the directory given (AGENTS.md, "CI under two minutes").
# Every shard of a run picks the same source: the newest successful push run
# on main that had finished when this run was created. With none, the split
# reads only scripts/ci/timings.json.
set -euo pipefail
dir=$1
mkdir -p "$dir"
repo=$GITHUB_REPOSITORY
created=$(gh api "repos/$repo/actions/runs/$GITHUB_RUN_ID" --jq .created_at)
source=$(gh run list -R "$repo" -w ci.yml -b main -e push -s success -L 30 \
  --json databaseId,updatedAt \
  --jq "[.[] | select(.updatedAt < \"$created\")][0].databaseId // empty")
if [ -z "$source" ]; then
  echo "No run on main finished before this one; the split reads scripts/ci/timings.json."
  exit 0
fi
pieces=$(gh api "repos/$repo/actions/runs/$source/artifacts" \
  --jq '[.artifacts[] | select(.name | startswith("timings-"))] | length')
if [ "$pieces" = 0 ]; then
  echo "Run $source on main recorded no timings; the split reads scripts/ci/timings.json."
  exit 0
fi
gh run download "$source" -R "$repo" -p 'timings-*' -D "$dir"
echo "The split reads the timings of run $source on main ($pieces pieces) over scripts/ci/timings.json."
