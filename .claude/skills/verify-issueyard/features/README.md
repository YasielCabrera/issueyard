# Issueyard verification map

This directory is the maintained source for verifying the user-facing behavior of Issueyard on the desktop stack (a local Switchboard and Connect, signed in through a Renown double). Read this index before writing a journey, then use the matching feature file as the recipe.

## Baseline preconditions

- Write one journey at `.verify/<run-id>/journey.e2e.ts` and run it with `.claude/skills/verify-issueyard/scripts/verify.sh .verify/<run-id>/journey.e2e.ts`.
- Import from two levels up (the repo root): `import { test, expect, finishFirstRun, signIn, approveHostKey } from "../../tests/e2e/desktop/fixture.js";` and `import { t } from "../../ui/strings/index.js";`.
- The worker fixture `desktop` builds the stack if needed, starts the Renown double with the accounts `owner` and `intruder`, and starts a fresh Switchboard and Connect on a new data dir under `.ph/ci-stacks/`. `baseURL` is Connect.
- The skill's Playwright config names the stack `verify-<run-id>`; `cleanup.sh` finds its data by that name. Do not set `desktopOptions.name`. To start offline, set `desktopOptions` to `{ renownOnline: false, name: "verify-" + path.basename(process.env.VERIFY_RUN_DIR!) }`.
- `verify.sh` picks two free ports per run and records them in `.verify/<run-id>/run.env`, so runs can go side by side, and never touch the e2e suite's `17879`/`16879` or the user's desktop app.
- Keep `PH_NO_TELEMETRY=1` in the environment. Never opt in to Powerhouse telemetry.
- Seed data with `seedWorld(page, desktop, spec)` from `../../tests/e2e/desktop/world.js` unless the feature under test is the first run, onboarding or project creation.
- Never drive an instance that this journey's fixture did not start.

## Driving conventions

- A journey with one `test` can use the `page` fixture, as the template does. A file with several tests opens one browser context in `test.beforeAll`: `browser.newContext({ baseURL: desktop.stack.connectUrl, viewport: { width: 1440, height: 900 }, serviceWorkers: "block" })`. Keep its single page in a module variable and close the context in `test.afterAll`.
- Add `test.describe.configure({ mode: "serial" });`. The steps share the stack, the sign-in and the page.
- Do not use the per-test `page` fixture across tests. Connect's reactor lives in the browser context's storage, so a new context starts signed out and empty.
- Name controls by role and `t("<key>")`, never by hard-coded English. Pass `exact: true` where names share a start (`New issue` and `New issue here`, `Plan` and `Plans`).
- Use the product helpers in `../../tests/e2e/desktop/product.js` (`onboard`, `firstProject`, `anotherProject`, `createProject`, `openNewIssue`, `newIssue`, `createIssues`, `pick`) and `../../tests/e2e/desktop/views-world.js` (`board`, `column`, `card`, `row`, `drag`, `openWorkspace`).
- Wait on observable state with `expect(...)`, `expect.poll` or `expect(async () => ...).toPass()`. Do not use fixed sleeps.
- Give a long journey `test.setTimeout(240_000)`. Stack start and seeding take most of a minute.
- Read stored state as a second view: the Switchboard through `graphql(desktop.stack.switchboardUrl, () => owner.bearerToken())` from `world.js` (paths `"r"` and `"issueyard"`), where `owner = await desktop.renown.identity("owner")`, or Connect through `page.evaluate(() => window.ph.reactorClient...)`.

## Proof and skip reporting

- Capture the user action and the resulting state, not only the final screen.
- Save screenshots with `await page.screenshot({ path: testInfo.outputPath("<feature-id>-<step>.png") })`. The run keeps video and trace in `.verify/<run-id>/results/`.
- Attach non-visual proof with `await testInfo.attach("<feature-id>-<what>", { body: JSON.stringify(value, null, 2), contentType: "application/json" })`: GraphQL responses from the Switchboard and `window.ph.reactorClient` reads.
- Mutation proof includes a read of the stored value from the Switchboard or a reload of the page, not only the optimistic UI.
- Name every artifact with the feature ID and the entry point used.
- Report an unreachable path with the attempted call and the unmet precondition.
- Do not report a skipped entry point as verified through a different path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order.

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point: buttons, routes and keyboard shortcuts.
3. `Driving it with Playwright` starts with `Preconditions:` and uses labeled bullets that pair each user action with the exact Playwright call and the observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

Keep implementation details out of the map. Name only user paths, stable handles, required state, calls and observable proof.

## Features

- [First run and workspaces](./first-run.md) covers sign-in through Renown, host-key approval, the claimed install, workspace and project creation, the workspace switcher and the account menu.
- [Issues](./issues.md) covers the new-issue dialog, numbering, the issue panel and page, field edits and undo, sub-issues and relations, comments, attachments, archive, move and deletion.
- [Views](./views.md) covers the board, table, timeline and calendar layouts, view search and the command palette, filters, saved views and bulk edits.
- [Plans](./plans.md) covers plans on an issue: creation and numbering, editing, anchored comments, history and restore, review status and the issue timeline.
- [Agents and the inbox](./agents.md) covers pairing an MCP agent from Your agents, per-workspace access, the workspace's agent list and the inbox.
