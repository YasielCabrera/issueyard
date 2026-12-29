# Implementation roadmap

This roadmap builds everything in [the specs](specs/README.md) in six chunks. A chunk is one branch and one pull request, and it closes one or more milestones of the [build order](specs/README.md#build-order). The specs stay the source for what to build. This page says in which order, in which groups, and what each group waits for.

The six chunks replace a pull request per topic. The milestones, their acceptance criteria and the CI jobs of [16](specs/16-testing-and-verification.md#ci-jobs) stay as the specs define them.

## The six chunks

| # | Chunk | Milestones | Branch | Criteria | Waits for |
|---|---|---|---|---|---|
| 1 | Foundation and spikes | M0 | `m0/foundation` | 32 | The approver of the reference screenshots |
| 2 | Core tracker | M1, M2 | `m2/core-tracker` | 107 | Chunk 1 merged, the spike decisions taken |
| 3 | GitHub, plans and agents | M3, M4 | `m4/integrations` | 99 | Chunk 2, the development GitHub App and sandbox organization, the plan-anchor sources |
| 4 | Planning, inbox and dashboards | M5, M6 | `m6/planning-inbox-dashboards` | 57 | Chunk 2 |
| 5 | Desktop release | M7 | `m7/desktop-release` | 5 | Chunks 3 and 4, Rust and the Tauri CLI, the production GitHub App, the app identifier, the signing certificates |
| 6 | Sharing and hosted release | M8, M9 | `m9/sharing-and-hosted` | 56 | Chunk 5, a domain with TLS, Postgres and S3 |
| - | [Tuning pass](#tuning-pass) | M10 | - | 2 | Every feature of the specification |

The Criteria column counts the numbered acceptance criteria tagged with the chunk's milestones, 358 in total. The `criteria` check prints the count per milestone:

```sh
pnpm criteria
```

```mermaid
flowchart LR
  C1["1 Foundation and spikes (M0)"] --> C2["2 Core tracker (M1, M2)"]
  C2 --> C3["3 GitHub, plans and agents (M3, M4)"]
  C2 --> C4["4 Planning, inbox and dashboards (M5, M6)"]
  C3 --> C5["5 Desktop release (M7)"]
  C4 --> C5
  C5 --> C6["6 Sharing and hosted release (M8, M9)"]
```

## How a chunk runs

1. **Check the entry list.** Each chunk below names the prerequisites and the spikes it needs. Don't start a chunk with one of them open. A missing prerequisite stops a chunk in the middle, and a late spike result rewrites code that is already written.
2. **Commit the contracts first.** The first commits on the chunk branch hold the files that several lanes read: the state and the operation inputs of the chunk's document models, the migrations of the index tables, the chunk's part of the GraphQL schema of [18](specs/18-index-api.md#schema), the new entries of `errors.json`, and `tools.json` for chunk 3. The specs already fix all of these, so writing them down is transcription. After these commits, a lane changes a contract only through the person who leads the chunk.
3. **Build the lanes in parallel.** A lane owns folders, listed under each chunk. Lanes run at the same time, each in its own worktree, by a person or by an agent. A lane rebases on the chunk branch and joins it when its tests pass. Read a lane's diff when it joins. That is the review unit, and it needs no pull request.
4. **Keep the chunk branch green.** The `check`, `unit`, `api`, `sync` and `e2e` jobs run on the chunk branch from the first lane on. Every test carries the id of its criterion (`// AC 05-12`), so the `criteria` check can count what is left.
5. **Close the chunk.** A chunk is done when the `criteria` check passes with `MILESTONE` set to the chunk's last milestone, the `[manual]` criteria on the checklist that job writes are ticked, the reference screenshots of the chunk are approved, and the walk-through under the chunk works on a fresh `ph run desktop`. Then open one pull request, raise `MILESTONE` in it, and squash it into `main`.

Two rules of the specs still apply inside a chunk. A change that makes a spec wrong changes the spec in the same pull request ([17](specs/17-engineering-conventions.md#commits-branches-and-pull-requests)). Read the Powerhouse docs installed with the project before you write code, and follow them where they differ from a spec.

## The app runs in a browser until chunk 5

Chunks 1 to 4 build and test the product in a browser. The `desktop` host needs no native shell for that. The installed docs say of it: "Headless, it needs nothing beyond `ph`." These three commands start the production Switchboard on loopback and serve the built Connect beside it:

```sh
ph run connect build
ph build
ph run desktop
```

The Connect member of the `desktop` host is the `connect` host (`host: "connect"` in `hosts/desktop/host.js`). So the custom Connect host that chunk 1 builds is the same UI the desktop app shows later. Spec 16 already runs every end-to-end test this way and calls it the `desktop` host in CI mode.

Rust and the Tauri CLI are needed only for `ph run desktop dev`, which opens the native window, and `node scripts/build-desktop.mjs`, which packages the tested Reactor modules and builds installers. Both move to chunk 5, with everything that needs them:

| Item | In the specs | In this roadmap |
|---|---|---|
| The `desktop` CI job, which builds installers on Windows, macOS and Linux | From M0, unsigned | Starts in chunk 5 |
| Q33, the desktop bootstrap | One spike in M0 | Split. Chunk 1 runs the parts a browser can show: sign-in from a signed-out Connect under `REQUIRE_AUTHENTICATED_CALLER`, the claim, which takes effect without a restart, the `transformServerOptions` hook, the local Switchboard URL and the bearer token. Chunk 5 runs the parts that need the window: the redirect returns into the Tauri window, the staged stack carries the plugin under `hosts/`, and the origin of the window's page |
| Q13, desktop notifications and the badge | Before M6 | Split. Chunk 4 runs the browser part, the Web Notification API and `navigator.setAppBadge`. Chunk 5 runs the Tauri notification plugin on each OS |
| The loading page of the installed app, in [15 criterion 4](specs/15-deployment-and-operations.md#acceptance-criteria) | Checked by hand from M7 | Unchanged |

The split of Q33 has one cost. Chunk 1 builds the bootstrap on the browser results. If a window part fails in chunk 5, the bootstrap changes to the fallback of [15](specs/15-deployment-and-operations.md#desktop-bootstrap): the shell asks who uses the app before the stack starts, and the claim route goes away. That rework touches one plugin, one route and the first-run page.

The Repository and CI lane of chunk 1 writes these changes into the specs: the `desktop` row of the CI jobs and the Q33 and Q13 rows in [16](specs/16-testing-and-verification.md#spikes), and the "From" cell of the desktop installer in [15](specs/15-deployment-and-operations.md#installables).

## Sign-in needs no setup

Connect signs a person in by redirecting to Renown at `connect.renown.url`, which `powerhouse.config.json` already sets to `https://www.renown.id`. The person connects a wallet there and signs the credential, and Renown returns to Connect. The Switchboard verifies the bearer token and reads the credential from the same Renown. Nothing is registered: no account of ours, no adapter and no app id ([04](specs/04-identity-and-access.md#sign-in)).

Two things follow for the work. CI never calls Renown and uses the Renown double of 16. The spike steps that 16 marks "a Renown account" need a person with a browser wallet at the keyboard, because an agent can't approve a wallet signature. Those steps are in Q8, Q23, Q33, Q26 and the `ph login` part of Q20.

## Chunk 1: foundation and spikes

Closes M0. It ends with a signed-in desktop app that shows the empty shell, a CI pipeline that enforces the criteria, and an answer to each question that shapes the rest.

This chunk can't join chunk 2. No Issueyard model may merge before the spikes have results ([16 criterion 6](specs/16-testing-and-verification.md#acceptance-criteria)), because Q17 and Q18 decide the shape of every reducer.

Lanes:

| Lane | Owns | Builds | Spikes |
|---|---|---|---|
| Repository and CI | Root config, `hosts/`, `scripts/criteria/`, `.github/` | The twelve [scaffold edits](specs/02-architecture.md#scaffold-edits-m0-checklist), the toolchain pins and the folder layout of [17](specs/17-engineering-conventions.md#repository-layout), the CI jobs, the `criteria` check with its checks, `MILESTONE: 0` | None |
| Harnesses and model spikes | `tests/sync/`, `scripts/seed/`, `docs/spikes/` | The in-process Switchboard, the two-reactor harness, the Renown double, the clock seam, the seed generator with the spike datasets, the throwaway model in `tests/harness/spike-model/` | Q18, Q17, Q20, Q2, Q3, Q29, Q30, Q31, Q24, Q6 |
| Shell and design system | `ui/` | The tokens in `ui/style.css`, the `_app.tsx` shell, the [route map](specs/12-design-system.md#6-route-map), the shadcn components, light and dark themes, the loading screen, `ui/strings/en.ts`, the token and contrast tests | Q1, Q14 |
| Desktop host and sign-in | `hosts/desktop/`, `subgraphs/issueyard/`, `tests/e2e/` | The `desktop` host on loopback with the enforcement flags, run headless and opened in a browser, the [desktop bootstrap](specs/15-deployment-and-operations.md#desktop-bootstrap) with its claim route, Renown redirect sign-in, the offline start, the `desktop` host in CI mode | Q28, Q8, Q23, the browser parts of Q33, Q37, then Q26 and Q27 |

The Repository and CI lane goes first, because the other three build on the edited hosts. The harnesses come before the model spikes. The bootstrap comes after Q33, which decides its design. The Shell lane waits for no spike except Q1, which takes one hour.

The time boxes of [16](specs/16-testing-and-verification.md#spikes) add up to five working days for the ten model spikes and three and a half for the seven of the desktop lane. Run the two lanes in parallel. Q18 and Q17 go first, so a failed one rewrites [05](specs/05-issues.md) and [02](specs/02-architecture.md#concurrency) while the other spikes still run.

Entry: nothing from outside the repository. A person with a browser wallet signs in for the spike steps that use the real Renown.

Exit, on top of the common rules:

- Every spike of the two first tables of 16, plus Q26 and Q27, has a README under `docs/spikes/` and a result in [13](specs/13-open-questions.md#already-checked-on-630-dev17). Q33 records its browser parts and lists its window parts as open until chunk 5. Where a spike failed, the spec sections its row names are rewritten in this pull request.
- The product owner fills the four rows of [Spike outcomes and what ships](specs/13-open-questions.md#spike-outcomes-and-what-ships). That decision sets the enforcement flags once, and it settles whether chunk 6 builds enforced roles or trusted-team mode, and replicas or the minimum topology.
- The reference capture of the empty shell, light and dark, is approved and committed.

Walk-through: start `ph run desktop`, open the Connect URL in a browser, sign in with a wallet, switch the theme, quit, cut the network and start again. From another terminal, `curl http://127.0.0.1:7879/graphql` without a token returns `401`.

## Chunk 2: core tracker

Closes M1 and M2. It ends with a tracker one person can use every day: workspaces, projects, issues with everything on them, and every way to list and find them.

M1 and M2 share one chunk because M2 adds no model except the saved view. It adds tables to the index M1 creates, queries to the subgraph M1 creates, and screens that list the issues M1 edits. Splitting them means two pull requests that edit the same three folders.

Contracts to commit first: both scalars, the full state of the workspace, project, issue and account models, which 03 already declares complete for later milestones, the view model, the M1 and M2 tables of [03](specs/03-domain-model.md#index-tables), the fields that 18 tags M1 and M2, the filter schema of [06](specs/06-views-and-navigation.md#filter-schema), and the error entries of 03 and 05.

Lanes:

| Lane | Owns | Builds |
|---|---|---|
| Models | `scalars/`, `document-models/` | `JSONText` and `CalendarDate`, the five models with their reducers, the reducer tests at 95% coverage |
| Index and API | `processors/`, `subgraphs/`, `packages/filters/`, `packages/activity/` | `issue-index`, the allocator, automation cleanup, the administrative mutations, `resolveRef`, the list, board, count and search queries, the `indexChanges` subscription, the attachment service |
| Issue screens | `ui/screens/`, `editors/` | Onboarding with create workspace, workspace and project settings, the issue panel and page, the description editor, comments, activity, attachments, relations, archive, delete, move, undo, changes that didn't apply |
| Views | `ui/screens/`, `ui/shell/` | Board, table, filters, display options, saved views, search, the command palette, shortcuts, bulk edit, the context menu |
| Data and budgets | `scripts/seed/`, `tests/perf/`, `tests/e2e/` | The M1 seed datasets, the second-member harness, the `perf` job on 2,000 and 10,000 issues, the three reference screenshots |
| Later spikes | `docs/spikes/` | Q16 once the M1 index runs. Q7, Q19, Q34 and Q5 ran on the throwaway model on 2026-12-02 and all passed |

The Models lane goes first and is short. The Issue screens and the Views lanes both write under `ui/screens/`, so give each its own subfolders when the chunk starts.

Two decisions of 2026-12-02 shape this chunk. Issue numbers follow README D9: the allocator's table and each issue's own numbers hold the registry, the project document has no entry per issue, and the Index and API lane builds `issue_keys`, `RENUMBER` and the rebuild of [02 "Allocator protocol"](specs/02-architecture.md#allocator-protocol). And one document per issue in one drive per workspace stays, although Q24 measured the first sync of a drive missing its budget from about 500 documents ([02 "Drives"](specs/02-architecture.md#drives)). The Data and budgets lane keeps the budgets of 06 and reports what the platform misses; it doesn't shrink the datasets to pass.

A third decision of 2026-12-02 sets this chunk's priorities: features first. The chunk builds every M1 and M2 feature with its functional tests, sized for one person working across several projects. Measuring and tuning wait until every feature of the specification exists. So the `perf` suites on 2,000 and 10,000 issues, the Q16 measurement and any work on platform limits are deferred, and the acceptance criteria whose whole content is a budget are retagged to M10, the [tuning pass](#tuning-pass). A criterion that mixes a budget with behaviour keeps its milestone. Lanes still choose designs that scale in the obvious ways (an index per list query, one query per page), and the Data and budgets lane still builds the seed datasets, the second-member harness and the reference screenshots.

The Later spikes lane is what lets chunks 3 and 4 start without a spike gate. Q7, Q19 and Q34 gate chunk 3, and Q5 gates chunk 4. None of them needs an Issueyard model, so they run beside this chunk. Q16 gates M2's search and budgets, and it needs the M1 index, so it runs in the middle of this chunk. Run it before the Views lane builds search.

Entry: chunk 1 merged and the spike decisions recorded.

Exit: the reference screenshots of the issue panel, the General settings page and the board are approved, and `MILESTONE` is 2. The 10-minute budget of `pnpm test` moved to the tuning pass.

Walk-through: create a workspace and a project, create and edit issues with sub-issues, relations, comments and attachments, undo an edit, then run `pnpm seed --issues 2000 --projects 1 --seed 7` and use the board, the table, a saved view, search and the command palette. The [budgets of 06](specs/06-views-and-navigation.md#performance-budgets) are measured at the [tuning pass](#tuning-pass).

## Chunk 3: GitHub, plans and agents

Closes M3 and M4. It ends with issues that sync both ways with GitHub issues and with agents that create issues and write plans through the `issueyard-mcp` bridge.

M3 and M4 share one chunk because they meet in one switch. An agent's "may post to GitHub" setting (D14, D23, D29) decides what an agent may do to a synced issue. Three criteria of [08](specs/08-github-sync.md#acceptance-criteria) are tagged M4, and criteria 7 to 9 of [10](specs/10-agent-api.md#acceptance-criteria) need tracked issues. In separate pull requests, the second one would reopen the first.

Contracts to commit first: the plan model, the github, agent and connection operations that 08 and 10 define on the M1 models, the `plans`, `plan_attachments`, `plan_revisions` and `agents` tables, the fields 18 tags M3 and M4, and the two [M4 entry tasks](specs/10-agent-api.md#m4-entry-tasks): `tools.json` and the plan-anchor sources.

Lanes:

| Lane | Owns | Builds |
|---|---|---|
| GitHub sync | `processors/github-sync/`, its screens under `ui/screens/` | Device-flow sign-in and the token store, repository binding, import, polling with ETags, the push queue, the three-way merge with the conflict flag, publish, label sync, PR linking and PR-driven status moves, the recorded GitHub double, the `nightly` job |
| Plans | `document-models/plan/`, `packages/plan-anchors/`, `editors/plan/`, its screens | The plan model, revisions and restore, find and replace edits, anchored comments with relocation, the plan page, plans on the issue |
| Agents | `processors/agent-gateway/`, `packages/agent-client/`, `packages/mcp-bridge/`, its screens | The MCP route with the `iy_*` tools, pairing, the bridge, agent identities and access levels, rate limits, **Settings → Agents**, the agent field with its status move, the bridge harness |
| Posting switch | Crosses the first and third lanes | The `github_posting`, `github_closed_line` and `import_read_only` denials, and the rule that an agent-triggered move stays local until a member sends it |

The first three lanes run in parallel. The Posting switch lane starts when the GitHub lane syncs a tracked issue and the Agents lane serves `iy_issue_update`.

This chunk builds the user-token paths only. App installation tokens and webhooks are M8 and belong to chunk 6.

Entry:

- The development GitHub App and the sandbox organization exist. On 2026-12-03 the product owner chose not to wait for them: the GitHub lane records through the `GH_CLI` token source against the private repository `YasielCabrera/issueyard-sandbox` ([08 "Prerequisites"](specs/08-github-sync.md#prerequisites)).
- The plan-anchor sources and their tests are in `tests/fixtures/plan-anchors/` with a `SOURCE` file.
- Q19, Q7 and Q34 have results. All three passed on 2026-12-02.

Exit: the three `[M3][staging]` criteria pass in the `nightly` job against the sandbox organization, their recordings replay in CI without network access, and `MILESTONE` is 4.

Walk-through: bind a sandbox repository, import its GitHub issues, edit a title on each side and see both arrive, publish a native issue, and merge a pull request that names an issue and see it move to Done. Then run `issueyard-mcp pair`, approve the agent in Connect, and let an agent create an issue and a plan. Comment on a line of the plan and mark it Ready.

## Chunk 4: planning, inbox and dashboards

Closes M5 and M6. It ends with cycles, initiatives, the timeline and calendar views, the notification inbox and dashboards.

Contracts to commit first: the cycle operations on the project, the initiative and dashboard models, the `cycles`, `issue_cycles`, `initiatives`, `initiative_projects` and `notifications` tables, and the fields 18 tags M5 and M6.

Lanes:

| Lane | Owns | Builds |
|---|---|---|
| Planning | `document-models/initiative/`, its screens | Cycles with transfer of unfinished work, initiatives with health and status updates, the timeline and calendar layouts, the project feature toggles, the cycle and initiative parameters of the MCP tools |
| Notifications | `processors/notifier/`, its screens | The notifier, watchers and auto-watch, the `@` picker and mentions, the inbox with snooze, mark read and bulk clear, desktop notifications, the system notifications, the hourly sync watch |
| Dashboards | `document-models/dashboard/`, its screens | The widget catalog, status history and time in status, the workspace dashboard, the burn-up fixture series in the seed generator |

The three lanes share nothing but the index and the subgraph, which the contracts cover.

Entry: Q5 and the browser part of Q13 have results. Q5 passed on 2026-12-02.

Exit: the one `[M6][manual]` criterion, the app icon badge, is ticked in the browsers where `navigator.setAppBadge` works, and `MILESTONE` is 6. The same check in the Tauri shell goes on the release checklist of chunk 5.

Walk-through: start a cycle, add issues, complete it and transfer the unfinished ones. Create an initiative across two projects and post a status update. Open the timeline and the calendar. Assign an issue to the second test member, mention them in a comment, and read both notifications in their inbox. Add a burn-up widget to a dashboard.

## Chunk 5: desktop release

Closes M7, the first release: one person, one machine, no hosted Switchboard. It has five criteria, and three of them are code.

This is the first chunk that opens the native window. Install Rust and the Tauri CLI, run `ph run desktop dev`, and run the window parts of Q33 and the Tauri part of Q13 before anything else. Then add the `desktop` CI job, which builds installers on the three systems.

Build the three automated criteria straight after chunk 4, without waiting for certificates: the upgrade of each model from version 1 to version 2 ([03 criterion 3](specs/03-domain-model.md#acceptance-criteria)), the client version check, and an install over the previous release that keeps the data ([15 criteria 9 and 14](specs/15-deployment-and-operations.md#acceptance-criteria)). Signed installers, signed updates and the two `[manual]` criteria wait for the prerequisites.

Entry:

- The production GitHub App exists, and its client id is in the build.
- The app identifier in `hosts/desktop/app.json` is final. The installed app names its data folder after it, so it can't change after this release.
- The Windows certificate, the Apple Developer ID with notarization, the Tauri update key pair and the release feed exist. The product owner deferred these until M0 to M6 are implemented.

Exit: a person installs the release on a clean Windows machine and a clean macOS machine, signs in, creates a workspace and an issue, and connects an agent, with no help. The installers pass the signature check of each operating system. `MILESTONE` is 7.

Status on 2026-12-05: `MILESTONE` is 7 and the three automated criteria pass (03-3, 15-9, 15-14), where 15-14 is proven by a simulation (the test rewrites `version.json` to `0.9.0` over the same build, so no store migration runs) and real cross-build coverage starts after `v1.0.0` exists, as a slow nightly test that builds the last tag. The window parts of Q33 and Q28 and the Tauri part of Q13 ran on Windows ([13](specs/13-open-questions.md#already-checked-on-630-dev17)), and `.github/workflows/desktop-release.yml` builds the installers on three systems and, run by hand, publishes them as the release the updater reads ([release](operations/release.md)). The chunk is not closed: 14-23 and 15-15 are not ticked on the release checklist. Since 2026-12-08 the installed app starts its stack through a vendored shell that fixes the sign-in gate check, until the upstream fix ships ([13](specs/13-open-questions.md#platform-defects-found-on-630-dev17)). The table under "What the product owner provides" lists the rest.

Status on 2026-12-09: the release workflow builds on all three systems. The first run, on 2026-12-09, failed: the Linux AppImage stopped in linuxdeploy on `@datadog/pprof`'s musl prebuilds, which the runner stages for every platform (upstream: T-337 in powerhouse-cf), and the macOS build imported an empty signing certificate because a missing secret reaches the step as an empty variable. A later run's vendoring asked npm for a package published ten seconds earlier and got a 404: the runner installs the stack without a lockfile, so the build now resolves it as of the built commit. All three are fixed, and a run without `publish` now builds a branch's installers without releasing them ([release](operations/release.md#build-without-publishing)). Each system's build was installed and started its stack: the CI Windows installer on Windows 11, the `.deb` and the AppImage in Ubuntu 22.04, and a local macOS build on the lead's Mac.

## Chunk 6: sharing and hosted release

Closes M8 and M9: the self-hosted home Switchboard, one account on several devices, teams, invitations, GitHub App installations with webhooks, the workspace move, then the hardened images.

Plan this chunk again after the desktop release. Its content depends on the decision at the exit of chunk 1:

| Decision | What this chunk builds |
|---|---|
| Q2, Q3, Q18, Q20, Q26 and Q27 all pass | Enforced roles, guests, restricted projects, desktop replicas with a device list |
| Q2, Q3 or Q20 fails | [Trusted-team mode](specs/04-identity-and-access.md#trusted-team-mode): no guests, no restricted projects, advisory roles |
| Q26 or Q27 fails | The [minimum topology](specs/16-testing-and-verification.md#minimum-topology): no replica Switchboards, no device list |

Lanes, for the case where every spike passes:

| Lane | Owns | Builds |
|---|---|---|
| Hosted Switchboard | `deploy/`, `hosts/switchboard/`, `tests/topology/` | The two images, the `switchboard` host with Postgres and S3, the topology test layer |
| Accounts and devices | `subgraphs/`, its screens | The account registry across devices, replicas, device registration and sign-out |
| Members and access | `subgraphs/`, its screens | Invitations, guests, restricted projects in their own drive, roster sync |
| GitHub App | `processors/github-sync/` | Installation tokens, the webhook endpoint |
| Workspace move | `subgraphs/`, `processors/` | The `moveWorkspace` phases and the move job on both sides |
| Operations | `deploy/`, `docs/` | Image hardening, the backup and restore drill, the monitoring alerts, the [Run your own home](specs/15-deployment-and-operations.md#run-your-own-home) walk-through |

Entry: Q22, Q25, Q35 and Q36 have results. A domain, a certificate, Postgres and an S3 bucket exist for the reference deployment.

Exit: the seven `[manual]` and `[staging]` criteria of M8 and the three of M9 pass, and `MILESTONE` is 9.

Status on 2026-12-06: built against local stand-ins and not closed. `MILESTONE` is 9 in `ci.yml` and `MILESTONE=9 pnpm criteria` reports no missing test, so every automated criterion of M8 and M9 has one. The release shape is the first row of the table above, applied by default: replicas run on a reactor that a desktop plugin builds (S1 passed, [13](specs/13-open-questions.md#already-checked-on-630-dev17)), and the product owner has not yet confirmed it (B1 in the table below). Q36 passed. Q35 failed, and its fallback is built: a replica's attachment routes proxy to the owner. Q22 and Q25 were not run: the image build and the second hosted Switchboard needed a day on a quiet machine that the chunk did not have, and each README says how to run it. The cross-process half of the workspace move does not work on a Postgres-backed cloud, because of a platform defect ([13](specs/13-open-questions.md#platform-defects-found-on-630-dev17)); the in-process and jsdom halves pass, and `tests/topology/move.test.ts` stays `it.fails` until a release fixes it. The chunk closes when the seven `[manual]` and `[staging]` criteria of M8 and the three of M9 pass on a real deployment (the release checklist that the `criteria` check writes, [16](specs/16-testing-and-verification.md#milestone-tags-on-criteria), still lists the manual ones). `deploy/rehearsal/RESULTS.md` holds what the local rehearsal showed. The staging job and its secrets are ready and have not run on GitHub.

## Tuning pass

Measures and tunes the budgets once every feature of the specification exists (the third decision of 2026-12-02, under chunk 2). It is milestone M10, after M9, so the `criteria` check enforces its criteria only when `MILESTONE` is 10.

M10 holds only the criteria whose whole content is a time or size budget: [06 criterion 26](specs/06-views-and-navigation.md#acceptance-criteria), the `perf` job, and [16 criterion 1](specs/16-testing-and-verification.md#acceptance-criteria), the 10-minute `pnpm test`. A criterion that mixes a budget with behaviour keeps its own milestone.

Exit: the `perf` job passes every CI budget, `pnpm test` runs in under 10 minutes on the reference machine, and `MILESTONE` is 10.

Status on 2026-12-08: both criteria have tests, so `MILESTONE=10 pnpm criteria` reports none missing. `MILESTONE` stays 9 until the reference machine has run them.
- **06-26.** `tests/perf/server` times the index queries on PGlite snapshots of the 2,000 and 10,000-issue datasets, and `tests/perf/ui` times the browser rows. The `perf` job runs them as two shards. Every CI row passes on a 14-core laptop under load. On GitHub's 4-vCPU runners, some rows pass on one host and fail on a slower one. Since 2026-12-08, an overrun warns there instead of failing (16 "Reference machine"); tuning for the runners comes next.
- **What the tuning changed.** `issueGroups` answers in one windowed query instead of one query per group. The index analyzes its tables as it grows, because PGlite has no autovacuum. Full-text search ranks before it reads snippets. Live refresh coalesces on the leading edge, so one drop reaches another open view in about 0.7 s instead of 1.1 to 1.5 s.
- **A Connect bug the browser rows found.** Connect sent `Authorization` in the `indexChanges` connection payload, where reactor-api reads `authorization`. Live refresh and the inbox count had silently fallen back to polling.
- **16-1.** `pnpm test:duration` times a whole `pnpm test` in the `slow` job. On the same laptop the suite took 11.5 minutes on a quiet run and 15.7 minutes with other containers busy. The reference machine's numbers decide 16-1. Until the suite meets it, the product owner accepted on 2026-12-08 that a run over 10 minutes warns instead of failing; `ISSUEYARD_ENFORCE_BUDGETS=1` makes it fail again.

## Order and overlap

Run the chunks in the order of the table. Two overlaps are safe and save time.

**Chunks 3 and 4 can run side by side.** Both build on chunk 2. Three items of chunk 4 also need chunk 3. When the chunks overlap, or when chunk 4 merges first, these items move to the chunk that merges second:

- Criterion 23 of [10](specs/10-agent-api.md#acceptance-criteria), the cycle and initiative parameters of the MCP tools.
- The inbox events that come from plans, agents and GitHub: a plan review, an agent that started, a GitHub conflict and a sync error.
- The `github_sync_health` widget.

**Chunk 4 can go before chunk 3.** Do this when the GitHub App, the sandbox organization or the plan-anchor sources are missing at the exit of chunk 2. `MILESTONE` is one number, and the `criteria` check enforces every criterion at or below it. So `MILESTONE` stays at 2 while chunk 4 merges, and rises to 6 when chunk 3 merges. The tests of chunk 4 still run in every job from the day they merge.

Inside chunk 3, the Plans and Agents lanes need no GitHub service. When only the GitHub prerequisites are late, start the chunk with those two lanes and add the GitHub lane when the sandbox organization exists.

## What the product owner provides

The Status column repeats [13](specs/13-open-questions.md#prerequisites), with the chunk 5 items as of 2026-12-05. The wallet signatures are not in that table. The spike procedures of 16 require them.

| Needed at | Item | Status |
|---|---|---|
| During chunk 1 | A person with a browser wallet, for the spike steps on the real Renown | Not listed in 13 |
| Exit of chunks 1 and 2 | The approver of the reference screenshots | Open |
| Exit of chunk 1 | The four spike-outcome decisions | Open |
| Start of chunk 3 | The development GitHub App and the sandbox organization | Not created; chunk 3 runs on `gh` and a sandbox repository meanwhile |
| Start of chunk 3 | The plan-anchor sources, copied into this repository | Done on 2026-12-03 |
| Start of chunk 5 | The production GitHub App: its client id and slug, for `powerhouse.config.json` | Not created; no M7 criterion waits on it |
| Start of chunk 5 | The final desktop app identifier and product name, for `hosts/desktop/app.json` and `hosts/desktop/host.js` | Done on 2026-12-08: `com.cabyas.issueyard`, product name `Issueyard`, in `app.json` and the desktop host profile |
| Start of chunk 5 | The Tauri update key pair: `pnpm exec tauri signer generate`, the public key in `app.json` `updates.pubkey`, the private key and its password in the secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Done on 2026-12-08: a new pair, made before the first release, replaced the earlier one, whose private half wasn't on the lead's Mac. The public key is in `app.json`, the private key and its password are in `~/.tauri/` on the lead's Mac, and both GitHub secrets are set ([release](operations/release.md#the-github-secrets)) |
| Start of chunk 5 | The release feed: a public repository for `updates.github`, or an https host. Releases of this private repository can't feed the updater | Done on 2026-12-08: this repository's releases (`updates.github` is `YasielCabrera/issueyard`), and the repository is public. `.github/workflows/desktop-release.yml` publishes each release with its feed files |
| Start of chunk 5 | Windows code signing: a certificate in a cloud signing service (Azure Trusted Signing is wired, and swappable), and its credentials as secrets | Out of scope until publish (2026-12-08). Gates 14-23 and the exit |
| Start of chunk 5 | An Apple Developer ID Application certificate and notarization credentials, as the `APPLE_*` secrets | Out of scope until publish (2026-12-08). Gates 14-23, 15-15 on macOS and the exit |
| Exit of chunk 5 | A person with a browser wallet to sign in on the real Renown in the installed window, then 15-15 on a clean Windows machine and a clean macOS machine | Open. Closes the real-Renown rows of Q33 and Q26, and 15-15 |
| Exit of chunk 5 | By-eye checks: the toast and the taskbar or dock badge in the Tauri window (Q13, 11-24), and the installed loading page's "Port 7879 is in use" message (15-4) | Open; Windows first, macOS and Linux need a machine |
| Exit of chunk 5 | A Mac, or the decision to verify macOS only by the CI build and the 15-15 tester | Done on 2026-12-09: the lead's Mac. A local release build installed and started its stack; the by-eye checks and 15-15 remain |
| Exit of chunk 5 | Authorization to push the branch, so `desktop-release.yml` runs on GitHub's three runners | Done on 2026-12-09: the workflow builds on all three runners |
| Exit of chunk 5 | Upstream fix: the shell's sign-in gate check, so the installed app starts its stack. Or the product taking `signIn: true` | Worked around on 2026-12-08: `hosts/desktop/shell/` vendors the shell with the check fixed, and the macOS build starts its stack. The upstream fix stays open (T-331); the fork goes when it ships |
| Exit of chunk 5 | Upstream fix: the runner stages the dependencies that `hosts/` files name, so the installed app uses the OS keychain | Open. Until then the installed app keeps its secrets in `secrets.json`; the first start with the keychain moves them there ([15](specs/15-deployment-and-operations.md#per-install-secrets)) |
| Start of chunk 6 | B1: confirm the release shape, replicas through the desktop plugin's reactor (applied by default) or the minimum topology | Open. Q26 and Q27 passed and S1 proved the plugin path on 2026-12-05, so row 1 is built; the replica and device criteria go if the product owner picks the minimum topology |
| Exit of chunk 6 | B2: a domain and DNS for the reference deployment, and a host that runs containers with a public IP. Caddy fetches the certificate | Open. Gates 15-1, 15-6, 15-7, 15-12, 14-22, 06-28, 15-13 |
| Exit of chunk 6 | B3: Postgres for the hosted home, and hourly backups | Open. Gates 15-1, 15-7, 15-8 |
| Exit of chunk 6 | B4: a private S3 bucket with CORS for the Connect origin, and a key limited to it | Open. The topology uses filesystem attachments |
| Exit of chunk 6 | B5: the operator addresses for `ADMINS`, the list for `ISSUEYARD_ALLOWED_ACCOUNTS`, and a destination for the alerts | Open. Gates 15-1, 15-6, 15-11, 14-22 |
| Exit of chunk 6 | B6: the production GitHub App with its webhook URL, secret, App ID, client id and private key, plus a sandbox organization with the App installed | Open (carried from chunk 5). The webhook tests use recorded payloads and an HMAC the test computes |
| Exit of chunk 6 | B7: two people with browser wallets and two devices, for invite and accept on the real Renown, device sign-out, 06-28, 06-29 on a real 50 Mbit link, and the 15-13 walk-through from a clean machine | Open. Gates 06-28, 06-29, 15-13 and the real-Renown rows of [docs/spikes/open-parts.md](spikes/open-parts.md) |
| Exit of chunk 6 | B8: a container registry and authorization to push images and branches, so the nightly and staging jobs run on GitHub | Open |
| Exit of chunk 6 | B9: allow Account v1 to change in place instead of shipping v2 | Not needed: Account v2 shipped with an `upgrades/` transition |
| Exit of chunk 6 | B10: the OS deep link `issueyard://`, a `tauri-plugin-deep-link` in the desktop shell (an upstream request, or a forked shell) | Open. The in-app `/invite/<token>` route works; the OS half of 12-13 doesn't |
| Exit of chunk 6 | B11: the chunk 5 items that stop the installed app from starting its stack, for the desktop-side manual checks on an installed build | Worked around on 2026-12-08 by the vendored shell, see the chunk 5 rows |
| Exit of chunk 6 | Upstream fix: a workspace move to a Postgres-backed cloud applies the workspace's `CREATE_DOCUMENT` twice | Open. Blocks the cross-process half of 02-11 and 04-16 and 15-12 |
| Exit of chunk 6 | [Q22](spikes/q22/README.md) for two owners in one Connect and [Q25](spikes/q25/README.md) for the first 10,000-issue sync | Both passed in the local three-host rehearsal on Powerhouse 6.3.0-dev.20. Repeat on the reference deployment. |

The two items for chunk 3 are the first ones that can stop work. Create them while chunk 2 is built.

## What big chunks cost and when to stop

A chunk of 100 criteria is too large to review by reading its diff. The evidence for a chunk is the `criteria` check at the new `MILESTONE`, the test layers of 16, the approved screenshots and the walk-through. The lane diffs are read as they join the chunk branch.

A wrong decision found late in a chunk costs more than in a small pull request. Three things limit that cost. The spikes run before the code that depends on them. The contracts are committed before the lanes start. The models change in place until the desktop release, with no upgrade transition ([03](specs/03-domain-model.md#schema-evolution-and-document-growth)).

That last point ends at chunk 5. After the first install outside the team, a model change needs an `upgrades/` transition, and the owner applies it only when every registered device can read the new shape. From then on, go back to one pull request per change, as [17](specs/17-engineering-conventions.md#commits-branches-and-pull-requests) describes.
