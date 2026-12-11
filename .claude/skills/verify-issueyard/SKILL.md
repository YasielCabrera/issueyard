---
name: verify-issueyard
description: Drive the real Issueyard app (Connect in Chromium over a local desktop Switchboard, signed in through a Renown double) the way a user does, and keep screenshots, video, trace and stored-state reads as proof. Use to prove an Issueyard UI or sync change works end to end, to reproduce a user-reported bug, or before reporting a feature done.
---

# Verify Issueyard

Each run writes a Playwright journey, starts a fresh desktop stack on two free ports, drives Connect through the product's own screens, and keeps the evidence in the run's folder. The stack is the repo's desktop e2e fixture (`tests/e2e/desktop/fixture.ts`): a Renown double with the accounts `owner` and `intruder`, and `ph-cli run desktop` in CI mode on a fresh data dir. The real Renown, GitHub and Tailscale are never touched.

Paths below are relative to the repo root. Run the scripts from there.

## Launch

```bash
.claude/skills/verify-issueyard/scripts/doctor.sh              # checkout ready?
.claude/skills/verify-issueyard/scripts/new-run.sh create-issue # prints .verify/<run-id>/journey.e2e.ts
# edit the journey (recipe from features/), then:
.claude/skills/verify-issueyard/scripts/verify.sh .verify/<run-id>/journey.e2e.ts
```

- `new-run.sh <slug>` makes `.verify/<timestamp>-<slug>/` and copies `templates/journey.e2e.ts` into it: owner first run, workspace, project, one issue, its key, a second view by URL, and the issue read back from the Switchboard. Replace the steps after onboarding with the feature's recipe.
- `verify.sh` rebuilds Connect and the desktop host when a source changed since the last build (`node tests/desktop/stack.ts --build-only`; minutes when stale, instant when fresh), picks two free ports, writes them to `.verify/<run-id>/run.env`, runs every `*.e2e.ts` in the folder, then runs `cleanup.sh`. Extra args go to `playwright test` (`-g "<title>"`).
- Ready: the fixture waits for the Switchboard's `/ready` and Connect's `/` to answer 200 before the test starts. `onboard()`/`finishFirstRun()` then wait until the first-run page reaches the create-workspace step, which means sign-in, the install claim and the host-key approval all finished. A fresh run takes about 20 s with a fresh build.
- Write journeys only under `.verify/` (gitignored). `.ph/` is off limits to edits by this repo's `.claude/settings.json` (`Edit(/.ph/**)`), so never write or redirect a file there; the stack and build put their own files there.
- Run the journey in the background when it may pass two minutes, and wait for its exit. Local runs over five minutes are a bug in the journey: stop it and fix the waits.

## Doctor

```bash
.claude/skills/verify-issueyard/scripts/doctor.sh                    # the checkout
.claude/skills/verify-issueyard/scripts/doctor.sh .verify/<run-id>   # also that run's stack
```

Read-only. Checks Node 24+, installed dependencies, `PH_NO_TELEMETRY=1`, Playwright's Chromium, whether the desktop build is stale, and leftover `verify-*` stack data. With a run folder it reads `run.env` and reports whether the Switchboard (`/ready`) and Connect (`/`) on that run's ports answer, whether a `ph-cli run desktop` process holds them, and whether HEAD moved since the run started (the stack then serves an older build). Run it first whenever a run fails before the first screen, a port is busy, or anything looks off. `FAIL` lines exit 1.

## Drive

Playwright, with the repo's own helpers. Read `features/README.md` for the conventions, then the feature file for the recipe:

- `import { test, expect, finishFirstRun, signIn, approveHostKey } from "../../tests/e2e/desktop/fixture.js"` gives the `desktop` worker fixture (`desktop.stack.switchboardUrl`, `desktop.stack.connectUrl`, `desktop.renown`, `desktop.address`) and sets `baseURL` to Connect.
- `../../tests/e2e/desktop/product.js`: `onboard(page, "owner", "Acme")`, `firstProject(page, "Issueyard", "IY")`, `openNewIssue`, `newIssue`, `createIssues`, `pick`.
- `../../tests/e2e/desktop/world.js`: `seedWorld(page, desktop, spec)` for a workspace with projects and numbered issues made through product paths, and `graphql(url, token)` for Switchboard reads.
- `../../tests/e2e/desktop/views-world.js`: a `test` that seeds the shared `acme` world, plus `board`, `column`, `card`, `row`, `drag`, `openWorkspace`. Use its `test` instead of the fixture's for view recipes.
- Name controls by role and `t("<key>")` from `../../ui/strings/index.js`, never hard-coded English; use `data-*` handles (`[data-issue-key]`, `[data-slot=issue-panel]`, `[data-created-toast]`) the feature files list.

Feature map: [features/README.md](features/README.md). A proof that drives one entry point is incomplete when the map lists others for the behavior you changed.

## Evidence

Everything lands in `.verify/<run-id>/` and survives cleanup:

- `results/<test>/`: the journey's named screenshots, `test-finished-1.png`, `video.webm`, `trace.zip` (`pnpm exec playwright show-trace <path>`).
- `report/index.html`: the HTML report with attachments (`pnpm exec playwright show-report .verify/<run-id>/report`).
- `report.json`: machine-readable results, including `testInfo.attach` bodies (base64) such as Switchboard state.
- `run.env`: ports, start time, git revision and modified-file count.

Proof standards:

- Drive the real user path: the screens, buttons and shortcuts a person uses. Seed with `seedWorld` only what the feature under test does not cover.
- Capture the action and the resulting state: a screenshot before and after, named `<feature-id>-<step>.png`. Use the template's `shot()`, which waits for finite animations first, so the panel isn't caught mid-slide.
- Prove side effects with a second view: reopen by URL or reload, and read the stored document from the Switchboard (`graphql(..., "r", "query ($id: String!) { document(identifier: $id) { document { state } } }")`) or `window.ph.reactorClient`. Attach it with `testInfo.attach`.
- The Renown double is the only mock, and it stands in at the production identity boundary. Do not stub app routes or call test-only endpoints to make a step pass. A route intercept that holds an upload to observe progress (as `features/issues.md` describes) is allowed; unroute it afterwards.
- Report a recipe that can't run here (Tailscale pairing, the desktop app's own connector, GitHub sync) as unverified with the reason. Don't verify it through a different path.

## Cleanup

```bash
.claude/skills/verify-issueyard/scripts/cleanup.sh .verify/<run-id>
```

`verify.sh` runs this on exit, Ctrl-C included. Run it yourself after a hard stop (a killed shell, a timed-out tool call); `doctor.sh` warns about leftover stack data. It stops only the `ph-cli` process group listening on that run's ports (it leaves any other program on them alone and says so), removes `.ph/ci-stacks/verify-<run-id>-*`, and keeps `.verify/<run-id>/`. Never kill by process name: the user's own desktop app and other agents' stacks run the same binaries. Delete old `.verify/` folders only when the user asks.

## Helpers

| Script                                  | Use                                                   |
| --------------------------------------- | ----------------------------------------------------- |
| `scripts/doctor.sh [run-dir]`           | Read-only readiness check                             |
| `scripts/new-run.sh <slug>`             | New run folder with the template journey              |
| `scripts/verify.sh <journey> [pw args]` | Build if stale, start the stack, run, clean up        |
| `scripts/cleanup.sh <run-dir>`          | Stop that run's stack, remove its stack data          |
| `playwright.config.ts`                  | Used by `verify.sh`; evidence always on               |
| `templates/journey.e2e.ts`              | Starting journey with `shot()` and a Switchboard read |
