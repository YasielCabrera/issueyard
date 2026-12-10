# Q1: does a root-level `_app/$workspace` coexist with Connect's routes?

Spec: [12 §6.2](../../specs/12-design-system.md#62-spike-before-committing-to-root-level-workspace), [13](../../specs/13-open-questions.md#already-checked-on-630-dev17).

## Setup

This spike's scripts were removed from the repository on 2026-12-09. The commands below run from a checkout of commit [`04c0048`](https://github.com/YasielCabrera/issueyard/tree/04c0048abd8906052b6ec9b35e6ab8ec34d498f6/spikes/q01), where they still live.

The `connect` host with `runner.routes: "ui/routes"` and `runner.plugins: []`. The stub routes are the M0 route map in `ui/routes/`: the `_app.tsx` shell, `_app/$workspace.tsx` (an M0 stub that treats a drive whose slug is the URL's as the workspace, and waits for drives with `resolveDriveRoute`), every route of 12 §6 as a placeholder, and the overrides of `_app/index`, `_app/$`, `_app/settings` and `_app/d/$driveSlug`. The standalone host's drive is `powerhouse`, so `/powerhouse` is a workspace and `/nope` is not.

```bash
spikes/q01/run.sh
```

## Result

Powerhouse 6.3.0-dev.17, Chromium 159 (Playwright's `chromium`, new headless), 2026-12-01.

| #   | Check                                                                                                                    | Result                                                                                                                                                                                                  |
| --- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `/d/<slug>`, `/settings` and `/settings/packages` reach Connect's routes or our overrides                                | Pass. `/d/powerhouse` matches `/_app/d/$driveSlug` (our override); `/settings` and `/settings/packages` run our `_app/settings` `beforeLoad` and land on `/onboarding`.                                 |
| 2   | `/nope` reaches `$workspace`, whose `notFound()` renders our page in the shell; a deep unknown path reaches `_app/$.tsx` | Pass. `/nope` ends with `/_app/$workspace` in status `notFound` and our not-found page inside the shell. `/nope/a/b/c/d/e` matches `/_app/$`. Connect's root titles both pages `Not found · issueyard`. |
| 3   | `ph run connect build` passes and the prerendered loading screen at `/` renders                                          | Pass, after two changes to the route map (below). `index.html` holds the shell, its skeleton rows and the content skeleton.                                                                             |
| 4   | A cold deep link waits for drives instead of showing not found                                                           | Pass. A cold load of `/powerhouse/my` shows My issues, and the not-found text never appears during the load.                                                                                            |
| 5   | Static segments match case-insensitively                                                                                 | Pass. `/powerhouse/MY` matches `/_app/$workspace/my`; `/powerhouse/SETTINGS` redirects to `/powerhouse/settings/general`.                                                                               |
| 6   | Nothing from `ui/routes/` reaches other Connects                                                                         | Pass. `ph build` writes no `dist/browser/connect-routes.js`, the built manifest has no `connectRoutes`, and no `ui/` code is in `dist/browser`.                                                         |
| 7   | The shell and overrides work from `runner.routes`, and `ui/style.css` reaches the page and the loading screen            | Pass. The host's tokens are in `index.html`'s inline CSS and in the page's stylesheet.                                                                                                                  |

The build refused two shapes of the route map in 12 §6, both in `@powerhousedao/builder-tools`:

- **A layout and an index at one URL.** `$workspace.tsx` with `$workspace/index.tsx` fails with `More than one route serves /$workspace`: the check that stops a project file from shadowing one of Connect's URLs drops the trailing slash, so it counts a layout and its index as one URL. The same holds for `$projectKey` and both `settings` layouts. The layout now renders its index page itself (`ui/shell/layout-outlet.tsx`), and a settings layout redirects its own URL to `general` in `beforeLoad`.
- **Overriding the drive route and the node route together.** With `_app/d/$driveSlug.tsx` overridden, the build mounts Connect's whole `_app/d/$driveSlug/` folder, so an override of `{-$nodeSlug}.tsx` beside it collides with Connect's file (`Conflicting configuration paths`). Only the drive route is overridden. Connect's node route stays mounted under it and never renders, because our drive route has no `<Outlet />`. From M1 the drive override redirects both URLs.

## Decision

Passed. Workspace routes stay at the root, and the reserved names of 12 §6.1 apply. 12 §6 is rewritten for the two build limits above.

## Also observed: a second tab never boots

With the standalone host's `worker` reactor, a second tab of the same browser profile stays on Connect's **Waiting for another Connect tab** screen ("Another Connect tab still holds local storage") until the first tab closes or reloads. Chrome runs one `ph-reactor:reactor` SharedWorker for both tabs (CDP `Target.getTargets`), yet `navigator.locks.query()` in the second tab shows `ph-connect:pglite:reactor` held exclusively and the same name pending. The same happens in the Chromium 156 headless shell and in Chromium 159 new headless, and with `?reactorWorker=false`. The first tab boots in about 3 seconds in every run.

This may be what the earlier run on the desktop host met: a page left on Connect's boot screen with no console error. That run wasn't repeated here. An e2e test opens one Connect page per browser context; a test that needs two booted tabs waits on this.
