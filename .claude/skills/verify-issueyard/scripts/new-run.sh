#!/usr/bin/env bash
# Creates .verify/<timestamp>-<slug>/journey.e2e.ts from the template and
# prints its path. Edit the journey, then pass the path to verify.sh.
#
#   .claude/skills/verify-issueyard/scripts/new-run.sh create-issue
set -euo pipefail
SKILL="$(cd "$(dirname "$0")/.." && pwd)"
ROOT="$(cd "$SKILL/../../.." && pwd)"
slug="${1:?usage: new-run.sh <slug>}"
[[ "$slug" =~ ^[a-z0-9-]+$ ]] || { echo "new-run: slug must be lowercase letters, digits and dashes" >&2; exit 2; }
dir="$ROOT/.verify/$(date +%Y%m%d-%H%M%S)-$slug"
mkdir -p "$dir"
cp "$SKILL/templates/journey.e2e.ts" "$dir/journey.e2e.ts"
echo "${dir#"$ROOT"/}/journey.e2e.ts"
