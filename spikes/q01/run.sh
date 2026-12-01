#!/usr/bin/env bash
# Q1: the seven checks of 12 §6.2 against the connect host, from the project
# root. Checks 1, 2, 4, 5 and 7 are tests/e2e/routes.e2e.ts.
set -euo pipefail

echo "check 3: ph run connect build passes and prerenders the shell"
pnpm exec ph-cli run connect build > .ph/q01-connect-build.log 2>&1
grep -q 'data-slot="sidebar-wrapper"' .ph/connect-build/dist/index.html

echo "check 6: ph build offers no routes"
pnpm build > .ph/q01-build.log 2>&1
test ! -e dist/browser/connect-routes.js
! grep -q connectRoutes dist/powerhouse.manifest.json

echo "check 7: the theme in ui/style.css reaches the page and the loading screen"
grep -q -- '--sidebar:oklch(97.2% 0 0)' .ph/connect-build/dist/index.html
grep -q -- '--sidebar:oklch(97.2% 0 0)' .ph/connect-build/dist/assets/index-*.css

echo "checks 1, 2, 4, 5, 7 in the browser"
pnpm exec playwright test -c tests/e2e routes.e2e.ts
