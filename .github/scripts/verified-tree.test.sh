#!/usr/bin/env bash
set -euo pipefail

tree=0123456789abcdef0123456789abcdef01234567
match_run() {
  jq -r --arg repo owner/repo --arg branch main --arg tree "$tree" \
    --argjson since 86400 -f .github/scripts/verified-tree.jq
}
run='{"id":42,"event":"push","status":"completed","conclusion":"success",
  "head_repository":{"full_name":"owner/repo"},"path":".github/workflows/ci.yml",
  "head_branch":"feature","created_at":"1970-01-02T00:00:00Z"}'
run=$(jq --arg tree "$tree" '.head_commit.tree_id = $tree' <<< "$run")
[[ $(jq '{workflow_runs: [., .]}' <<< "$run" | match_run) == 42 ]]
for change in '.head_branch="main"' '.head_repository.full_name="fork/repo"' \
  '.path="other.yml"' '.event="workflow_dispatch"' '.status="in_progress"' \
  '.conclusion="failure"' '.conclusion="cancelled"' '.head_commit.tree_id="different"' \
  'del(.head_commit)' '.created_at="1970-01-01T23:59:59Z"'; do
  result=$(jq "{workflow_runs: [($change)]}" <<< "$run" | match_run)
  [[ -z "$result" ]] || { echo "Unexpected match for $change"; exit 1; }
done
