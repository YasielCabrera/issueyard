#!/bin/sh
# Lists the covered files that changed since the sync commit of SKILL.md:
# commits after it, and the working tree.
#
#   drift.sh            the covered code
#   drift.sh --spec     also the two spec files the model was written from
#
# Exit: 0 nothing changed, 1 something changed (or the sync commit is unknown).
set -u

here=$(cd "$(dirname "$0")" && pwd)
skill=$(dirname "$here")
root=$(git -C "$here" rev-parse --show-toplevel) || exit 1
cd "$root" || exit 1

CODE="
processors/allocator/service.ts
processors/allocator/store.ts
processors/allocator/recovery.ts
processors/allocator/factory.ts
processors/allocator/processor.ts
processors/allocator/schema.ts
processors/allocator/migrations.ts
processors/shared/moving.ts
document-models/issue/v1/modules/system.ts
document-models/issue/v1/modules/core.ts
document-models/project/v1/modules/system.ts
"
SPEC="
docs/specs/02-architecture.md
docs/specs/03-domain-model.md
"

files=$CODE
[ "${1:-}" = "--spec" ] && files="$CODE $SPEC"

sync=$(sed -n 's/^Sync commit: `\([0-9a-f]\{7,40\}\)`.*/\1/p' "$skill/SKILL.md" | head -1)
if [ -z "$sync" ] || ! git cat-file -e "$sync^{commit}" 2>/dev/null; then
  echo "drift.sh: SKILL.md names no sync commit this repository has." >&2
  exit 1
fi

missing=""
for file in $files; do [ -e "$file" ] || missing="$missing $file"; done

# shellcheck disable=SC2086
committed=$(git diff --stat "$sync..HEAD" -- $files)
# shellcheck disable=SC2086
working=$(git status --short -- $files)

echo "Sync commit: $sync"
echo "HEAD:        $(git rev-parse HEAD)"
if [ -z "$committed" ] && [ -z "$working" ] && [ -z "$missing" ]; then
  echo "No covered file changed since the sync commit."
  exit 0
fi
if [ -n "$missing" ]; then
  echo
  echo "Covered files that no longer exist (moved or deleted):"
  for file in $missing; do echo "  $file"; done
fi
if [ -n "$committed" ]; then
  echo
  echo "Committed since the sync commit:"
  echo "$committed"
fi
if [ -n "$working" ]; then
  echo
  echo "Working tree (not committed):"
  echo "$working"
fi
echo
echo "Changed functions (hunks against the sync commit):"
# shellcheck disable=SC2086
git diff -U0 "$sync" -- $files | awk '
  /^\+\+\+ / { file = substr($2, 3); next }
  /^@@/ {
    where = $0; sub(/^@@[^@]*@@ ?/, "", where)
    line = $3; sub(/^\+/, "", line); sub(/,.*/, "", line)
    print "  " file ":" line (where == "" ? "" : "  " where)
  }'
echo
echo "The coverage table of SKILL.md maps each function to its model action."
exit 1
