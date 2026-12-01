# Testing and verification

This spec says how the acceptance criteria in every other spec are proven: the test layers, the harnesses and fixtures they share, the seed data, the CI jobs, the milestone tags on criteria, and the spike table with one procedure for each open question in [13](13-open-questions.md#powerhouse-behavior-to-verify).

## Summary

- Six layers: reducer tests, processor tests, subgraph and route tests, two-reactor sync tests, end-to-end tests that drive Connect and the MCP server, and from M8 a topology layer with a hosted Switchboard and two desktops.
- One seed generator produces every dataset the specs name, deterministically from a seed number. It grows with the milestones.
- External services are never called in CI: GitHub and Renown are doubles with recorded fixtures. A nightly staging run exercises the GitHub sandbox organization and, from M8, a self-hosted deployment.
- Every acceptance criterion carries a milestone tag and maps to a test id. CI enforces the criteria at or below the current milestone.
- Every open question in 13 has a spike with a procedure, a pass criterion and a time box. The spikes that gate M1 run first, on a throwaway model.

## Layers

| Layer | Tool | Covers | Where | From |
|---|---|---|---|---|
| Reducers | Vitest with the document-model test helpers; 95% coverage enforced by `vitest.config.ts` | Every operation, every declared error and no-op, the compare-and-set rules, `JSONText` and `CalendarDate` validation | `document-models/<model>/v<n>/tests/`, where the docs and codegen put them | M1 |
| Processors | Vitest with `createTestRelationalDb` and `operationsWithContext`, `replayState` set as in production | `ticket-index` rows per operation, allocator idempotency under redelivery and a crash between commit and dispatch, one logical instance on a Switchboard with several drives, notifier recipients, automation rules, github-sync merge and push queue | `processors/<name>/tests/` | M1 |
| Subgraph and routes | Vitest against an in-process Switchboard with PGlite | Index queries and their limits, filter parity (the same cases through SQL and the client matcher, [06](06-views-and-navigation.md#index-queries)), mutations and their role checks, the schema of [18](18-index-api.md#schema) against the code, MCP tools against `tools.json` ([10](10-agent-api.md#tools)), route auth | `subgraphs/`, `processors/agent-gateway/tests/` | M1 |
| Two-reactor sync | Two in-process reactors joined by the `gql` channel over an in-memory transport; a clock seam that every reducer input and timer reads | Offline edits that converge or conflict ([05](05-tickets.md#changes-that-didnt-apply), [07](07-plans.md#edits-that-lose-after-sync)), dead letters, the Q17 fixtures | `tests/sync/` | M0 |
| End to end | Playwright against the `desktop` host in CI mode and, from M8, the hosted Connect build | Every UI acceptance criterion, keyboard shortcuts, the panel and page, visual parity screenshots, the agent flows through the bridge | `tests/e2e/` | M0 |
| Topology | A compose file with Postgres, a hosted Switchboard built from this repository, and two `desktop` hosts in CI mode | Replicas, device registration and sign-out, invitations, roster sync, attachments from a replica, version skew, the workspace move ([02](02-architecture.md#moving-a-workspace-to-a-cloud-home)) | `tests/topology/` | M8 |

**The `desktop` host in CI mode** is `ph run desktop`, which the docs call running the stack headless: no native window, the Switchboard on `127.0.0.1` at the pinned port, and the enforcement flags and settings of [14 §3](14-security.md#3-settings-per-shape). From the command line the stores would be under the project's `.ph` folder, which also holds the Connect build the host serves and is shared with `ph vetra`. So each run sets `PH_USER_DATA_DIR` to a fresh temporary directory: the stores, the keypair and the install record start empty, and the project's `.ph` is untouched. A developer who has Vetra running on the same port sets `TICKET_LANDIA_SWITCHBOARD_PORT`. It signs in as a test identity that the Renown double issues, and that address is the one in `ADMINS` ([15](15-deployment-and-operations.md#desktop-bootstrap)). Until the bootstrap exists, which Q33 decides, the spikes that need a running stack use an in-process Switchboard and `ph run connect dev` instead ([Spikes](#spikes)). Playwright drives the Connect it serves in a browser. GitHub is the recorded double. Nothing in CI mode turns a flag off, so a test that passes here ran under the same authorization as a real install.

**The topology layer** starts the three Switchboards from one compose file, with the Renown double and the recorded GitHub double beside them. Each desktop host has its own test identity and its own data volume. The hosted Switchboard keeps attachment bytes on the file system here; S3 is exercised by the staging run. The layer runs in its own job, because it needs containers and takes longer than the sync layer.

## Shared harnesses

- **Clock seam.** Reducers read `at` from inputs; everything else (automation timers, cycle state, auto-archive, notification cutoffs, token refresh, credential expiry) reads a `Clock` the tests set. No test sleeps.
- **Recorded GitHub.** An HTTP double replays recorded responses keyed by method, path and body hash, with rate-limit headers under test control; recordings are refreshed by the nightly sandbox job and committed. The sandbox organization is a prerequisite that the product owner creates ([13](13-open-questions.md#prerequisites)); M3 can't start without it.
- **Renown double.** Issues credentials for test addresses, device keys and agent keys; the authorization checks run with the real policy code. Connect and the Switchboard are pointed at it through `connect.renown.url`, overridden for a test run with `PH_CONNECT_CONFIG_JSON`; the first spike that uses it (Q20) confirms that both sides read that one setting, and records the Switchboard's own key if they don't.
- **Several members before M8.** No product path adds a second member before invitations arrive in M8, but criteria from M1 on name other members, non-admins and unconnected members. From M1 the seed generator writes extra addresses into the rosters as the bot, and the harnesses sign in a second Renown-double identity: a second browser context in the e2e layer, a second client in the api layer. Those criteria use these members, not invitations.
- **Bridge harness.** Starts `ticket-landia-mcp` against the in-process Switchboard and drives it with a scripted MCP client; pairings are approved through the Renown double. The plan-anchor sources and tests are committed as fixtures at the start of M4 ([10](10-agent-api.md#m4-entry-tasks)).
- **Seed generator.** `pnpm seed --tickets 2000 --projects 1 --seed 7` builds a workspace from a seed. It produces the datasets the specs name: 2,000 tickets in one project with 1,500 done, 10,000 tickets across 8 projects, the burn-up fixture series ([11](11-notifications-and-dashboards.md#acceptance-criteria)), and the ported anchor fixtures ([07](07-plans.md#anchors)).

The seed generator grows with the models. A dataset is available from the milestone that builds what it contains:

| Milestone | The generator adds |
|---|---|
| M0 | Throwaway documents for the spikes: 10,000 documents in one drive (Q24), a document with 10,000 registry operations and the three Q17 fixtures |
| M1 | Workspaces, projects with statuses, labels and members, tickets, comments, attachments |
| M3 | GitHub links, with the recordings they need |
| M4 | Plans with anchored comments |
| M5 | Cycles, initiatives, the burn-up fixture series |

## Reference screenshots

The visual parity tests compare against stored reference screenshots ([12](12-design-system.md#8-acceptance-criteria)). A reference is a capture of ticket-landia's own screen at the sizes 12 names, so it is captured at the exit of the milestone that builds that screen (P44): the empty shell in M0, the ticket side panel and the workspace General settings page in M1, the board in M2. The product owner approves each one against the matching It's a Plan screen, and it is committed with the approval date. From then on the `e2e` job compares against it. A reference changes only with a new approval. The approver is a prerequisite listed in [13](13-open-questions.md#prerequisites).

## Reference machine

Performance budgets ([06](06-views-and-navigation.md#performance-budgets), [13](13-open-questions.md#product-questions) P19) are measured on a fixed CI runner class (4 vCPU, 8 GB, the same class every run) with budgets scaled once from the 2020-class laptop baseline by a factor the first calibration run records in `tests/perf/calibration.json`. A budget fails on three consecutive runs over it, so one noisy run doesn't block.

## Milestone tags on criteria

Every numbered acceptance criterion in `docs/specs/*.md` starts with the milestone that delivers it, and may add one class:

```text
1. [M1] …                 automated: a test in this repository names it
2. [M8][manual] …         a person checks it; it goes to the release checklist
3. [M3][staging] …        the nightly staging run checks it
```

| Class | Proven by | Enforced when |
|---|---|---|
| Automated (no class tag) | A test in this repository with the criterion's id (`// AC 05-12`) | Its milestone is at or below the current one |
| `[manual]` | A person, against the release checklist. The `criteria` job writes the checklist from these criteria: spec, number, text, milestone | At the exit of its milestone, and again before each release (M7 and M9) |
| `[staging]` | A test in the `nightly` job, which needs services CI doesn't have: the GitHub sandbox organization and, from M8, a self-hosted deployment | Its milestone is at or below the current one; a failure blocks the milestone exit, not a pull request |

The current milestone is the `MILESTONE` value in the CI configuration (`.github/workflows/ci.yml`), a number from 0 to 9. It is raised in the pull request that closes a milestone. The `criteria` job enforces only the criteria tagged at or below it. A criterion tagged above it is listed as pending, and a test may already name it.

## CI jobs

| Job | Runs | Fails when |
|---|---|---|
| `check` | `pnpm tsc` (the root, `hosts/` and, after `ph run connect build` has written the route tree, `ui/routes/`), `pnpm lint`, `pnpm format:check`, `ph model check`, `ph host check`, link and anchor check over `docs/specs/` | Any error; a broken anchor |
| `unit` | Reducer and processor tests, with `pnpm test:coverage` | A failure, or reducer coverage under 95% |
| `desktop` | `ph run connect build`, `ph build`, `ph run desktop build` on Windows, macOS and Linux runners with Rust and the Tauri CLI; unsigned until M7 | A build failure |
| `api` | Subgraph, route and MCP tests, filter parity | A failure |
| `sync` | Two-reactor suite | A failure |
| `e2e` | Playwright against the `desktop` host in CI mode | A failure; a screenshot diff over 0.5% of pixels against the approved reference for the parity screens ([12](12-design-system.md#8-acceptance-criteria)) |
| `topology` | The compose topology, from M8 | A failure |
| `tokens` | Token coverage, APCA contrast, single-build stylesheet check ([12](12-design-system.md#8-acceptance-criteria)) | Any token or pair out of range; a compiled stylesheet import |
| `perf` | Seeded 2,000 and 10,000 workspaces, recorded traces | A budget over on three consecutive runs |
| `criteria` | Reads every numbered acceptance criterion in `docs/specs/*.md` with its tags and maps it to a test by id (`// AC 05-12`). Writes the release checklist from the `[manual]` criteria. Checks the error tables of 03, 05, 07 and 09 against `errors.json` ([17](17-engineering-conventions.md#error-catalog)). Runs the other checks 17 assigns to it: the JSX-literal script, the configuration keys read by code, the import boundaries | A criterion without a milestone tag; an automated criterion at or below `MILESTONE` without a test; a test id that names no criterion; an error in a spec table and not in `errors.json`, or the reverse |
| `nightly` | The staging run: every `[staging]` criterion at or below `MILESTONE`. The GitHub suite against the sandbox organization, which also re-records fixtures; from M8, the suite against a self-hosted deployment | A failure; a recording diff that changes a passing test |

## Spikes

Each open question Qn in [13](13-open-questions.md#powerhouse-behavior-to-verify) is settled by a spike: a small script under `spikes/qNN/` with a README that states the question, the setup, the observed result with the Powerhouse version, and the decision taken.

- **Time box.** Half a day for each spike, one hour for Q1. A spike that hasn't passed when its time is up counts as failed: the "If no" fallback of 13 is taken, unless the product owner extends the box.
- **Recording.** The result goes into [13 "Already checked"](13-open-questions.md#already-checked-on-630-dev17) with a link to the script, and the row leaves 13's question table. For Q2, Q3, Q18, Q20, Q26 and Q27 the decision also goes into [13's spike-outcome table](13-open-questions.md#spike-outcomes-and-what-ships), which the product owner fills at M0 exit.
- **On failure.** The last column names the spec sections that are rewritten to the fallback before the gated milestone starts. The fallback itself is the "If no" cell in 13.
- **Throwaway model.** The spikes of the first group run on a model made for them: one counter, one list of items with ids, one text field with a revision id, and one bot-only operation. It lives in `spikes/q18/`, the other spikes import it, and it never ships. No ticket-landia model is written until the first group has results, because Q17 and Q18 decide the shape of every reducer ([02](02-architecture.md#rules-every-reducer-follows)).
- **Again on upgrade.** Every spike script runs again on every Powerhouse upgrade ([15](15-deployment-and-operations.md#upgrades-and-version-skew)).

The tables are in running order, and M0 runs in this order: the scaffold edits and the enforcement flags ([02](02-architecture.md#scaffold-edits-m0-checklist)); the harnesses the spikes need (the in-process Switchboard, the two-reactor harness, the Renown double); the first table; the second table; the desktop bootstrap, which Q33 shapes; then Q26 and Q27. The first table needs no desktop host: where a spike needs a browser, it runs `ph run connect dev` against an in-process Switchboard.

### First: the spikes that gate M1

| # | Procedure | Passes when | Needs | Time box | Gates | Rewritten if it fails |
|---|---|---|---|---|---|---|
| Q18 | A reducer, a processor and a Connect page each print what they see of one user-signed and one bot-signed operation: the signer's address and app key, and for Connect's history the resulting state. | All three see the verified address and app key, and the history gives the previous value of a changed field. | Throwaway model; in-process Switchboard; `ph run connect dev`; Renown double | ½ day | M1 | [05](05-tickets.md#if-reducers-cant-read-the-signer) becomes the main path (`actor` inputs, `editComment`, `deleteComment`); [05](05-tickets.md#activity-timeline) reads the `activity` rows; [03](03-domain-model.md#shared-types); 07 (`deletePlanComment`) |
| Q17 | Run the fixtures on two reactors: two offline edits of one document, one of which must fail after the merge; a 500-autosave session; a 1,000-comment import; an offline edit of a document that holds 10,000 registry operations (P14, P32). Record each peer's operations, errors, dead letters and sync status. | Reducers re-run in timestamp order, the losing operation is stored with an error, no document ends in `ERROR`, and the 10,000-operation document merges. | Throwaway model; two-reactor harness; seed generator | ½ day | M1 | [02](02-architecture.md#concurrency) is rewritten to the dead-letter model; the dead-letter paragraph of [05](05-tickets.md#changes-that-didnt-apply) applies; [07](07-plans.md#edits-that-lose-after-sync) |
| Q20 | With `DOCUMENT_PERMISSIONS_ENABLED` and `authEnforcement` on, grant the Switchboard's signer on one drive. A processor writes with `module.dispatch` and a mutation writes with `request.clients.write`. Record the signer of each stored operation. Repeat without the grant. Repeat once with a Switchboard signed in through `ph login` and started with `ph run switchboard`, which is how a hosted bot gets its identity ([15](15-deployment-and-operations.md#signing-in-a-hosted-bot)). Then start `ph vetra` with the four flags on and create a document with `reactor-mcp`. | Both writes are stored under the Switchboard's app key with the grant, and both are refused without it; `ph run switchboard` signs with the `ph login` identity; Vetra Studio opens and the `reactor-mcp` write is stored. If the last part fails, development runs `ph vetra` with a flags-off override of `connect.reactor` and its own `PH_USER_DATA_DIR`, so it never opens a store that an enforcing host wrote, and the spike's README says so. | Throwaway model; in-process Switchboard with PGlite; Renown double, then a Renown account | ½ day | M1 | [04](04-identity-and-access.md#trusted-team-mode) ships; [14 §4](14-security.md#4-authorization-invariants) (dedicated bot signer granted per drive) |
| Q2 | Turn on `documentDecisions`, `authEnforcement` and `authGroups` on Connect and on the Switchboard. Grant a `powerhouse/reactor-group` on a document and dispatch as an address inside and outside the group, online and through an offline sync. Set a default policy on a drive and create a document in it. Record the group's state shape and operations. | The grant decides on both sides, the new document inherits the drive's policy, and the group's shape is written into 03. | Throwaway model; two-reactor harness; Renown double | ½ day | M1 | [04](04-identity-and-access.md#trusted-team-mode) ships. If only the drive default is missing: [04](04-identity-and-access.md#roles-as-rosters) (the bot stamps `INITIALIZE_AUTH` on sync) |
| Q3 | With `DOCUMENT_PERMISSIONS_ENABLED` on, find the API that grants one address READ or WRITE on one drive and protects a document. Grant READ only, then sync the drive from a second reactor as that address. | A grant API exists, an address outside `ADMINS` is admitted to exactly one drive, and the result says whether sync needs WRITE. | Two-reactor harness; Renown double | ½ day | M1 (`createWorkspace` writes the grants); the shared feature set is decided at M0 exit | [04](04-identity-and-access.md#enforcement); [04](04-identity-and-access.md#trusted-team-mode) ships. With no admission per drive, the decision goes to the product owner ([13](13-open-questions.md#spike-outcomes-and-what-ships)) |
| Q29 | A subgraph mutation creates a `powerhouse/reactor-drive` with `write.drives.create`. Connect attaches it with `addRemoteDrive` and creates a document in it. | The drive has the requested type and Connect syncs it without a restart. The result also records whether a drive created at runtime appears in the Switchboard's `drives` output after a restart, which the desktop host's `$map` reads. | In-process Switchboard; `ph run connect dev` | ½ day | M1 | [02](02-architecture.md#drives) and [02](02-architecture.md#creating-workspaces-and-projects) use the default drive type; Q24 is measured on it |
| Q30 | A function exported by a processor factory's module inserts a row into that processor's namespace. Call it from a subgraph mutation and from a `module.http` route, outside `onOperations`. | Both inserts commit, and a subgraph query reads the rows. | In-process Switchboard with PGlite, then Postgres | ½ day | M1 | [02](02-architecture.md#read-path), [02](02-architecture.md#allocator-protocol) (functions other code calls), [03](03-domain-model.md#switchboard-private-tables) |
| Q31 | Start a Switchboard with three drives and one relational processor that uses a shared namespace, the lock row and a claim by operation id. Create one document in each drive and count `onOperations` calls and rows. Remove the drive of the lock holder and repeat. Read a document's drive from inside the processor. | Each operation produces one row, none is lost when the holder changes, and the processor reads the drive that holds the document. | Throwaway model; in-process Switchboard with PGlite | ½ day | M1 | [02](02-architecture.md#processor-instances) (the claim table alone; `workspaceId` on the documents that lack it, [03](03-domain-model.md#schema-evolution-and-document-growth)) |
| Q24 | Seed one drive with 10,000 documents. Time the creation of the 10,001st and a cold sync of the drive into a fresh reactor. Read how the drive stores its file list. | The 10,001st document is stored and numbered within 1 second, and the cold sync finishes within the 60 seconds of P19 ([06](06-views-and-navigation.md#performance-budgets)). | Seed generator; two-reactor harness; reference machine | ½ day | M1 | [02](02-architecture.md#drives) states the measured ceiling as the largest supported workspace |
| Q6 | Dispatch one operation whose reducer throws and one that a grant denies. Log what a processor receives for each. | The processor receives both, with the error or the verdict. | Throwaway model; in-process Switchboard; Renown double | ½ day | M1 | [05](05-tickets.md#changes-that-didnt-apply) and the `edit_not_applied` notification of 11 use only the client's journal |

### Second: the spikes that gate the M0 shell and sign-in

| # | Procedure | Passes when | Needs | Time box | Gates | Rewritten if it fails |
|---|---|---|---|---|---|---|
| Q1 | Add a root-level `_app/$workspace` route to the Connect host and run the seven checks of 12 §6.2. | All seven pass. | The `connect` host | 1 hour | M0 | [12 §6](12-design-system.md#6-route-map): workspace routes move under `/w/$workspace` |
| Q28 | From a page on another origin, call `/graphql` and one package route on the loopback Switchboard, with the host's CORS setting on and off. | The host setting refuses the foreign origin on both. | `desktop` host in CI mode | ½ day | M0 | [14 §2](14-security.md#2-network-exposure): the routes and the index subgraph check `Origin` themselves |
| Q8 | Sign in through Renown as Connect, as a Switchboard delegation and as an agent delegation. Read each credential's expiry. Ask for an agent delegation of 90 days. Record the Renown URL and parameters Connect opens to delegate a key that isn't its own, which pairing uses ([10](10-agent-api.md#pairing)). | The three lifetimes are recorded, and a 90-day agent delegation is issued. | A Renown account (the real service, not the double) | ½ day | M0 | [04](04-identity-and-access.md#sign-in); [10](10-agent-api.md#pairing) (weekly renewal); the renewal interval in [15](15-deployment-and-operations.md#bot-identity) |
| Q14 | Render `Il1 0O` in Connect's Inter with `cv05`, `cv08` and `zero` on, and compare the glyphs with the upstream Inter build. | The three features change the glyphs as in the upstream build. | The `connect` host | ½ day | M0 | 12 typography: the host stylesheet loads the upstream Inter build |
| Q23 | Sign in on the desktop host with the flags on, quit, cut the network, and start again. Repeat with the undocumented `auth.offlineCredentials` setting on and off, and record what it changes. | Connect starts, opens a workspace and accepts an edit. | `desktop` host in CI mode; a Renown account | ½ day | M0 | [04](04-identity-and-access.md#offline-and-credential-expiry); README D13 goes back to the product owner |
| Q33 | On a fresh install of the desktop build: sign in from a signed-out Connect with `REQUIRE_AUTHENTICATED_CALLER` on, through the redirect inside the Tauri window; write `ADMINS` and the secrets and restart the Switchboard; read the local Switchboard URL and the bearer token from the UI. Also check that the staged desktop stack runs a plugin under `hosts/`, and that `transformServerOptions` may set the admins and the port. Record what a signed-out Connect renders at `/onboarding` (our page, or core's sign-in gate, [12 §2](12-design-system.md#2-implementation-in-powerhouse)), the origin the window's page has, whether `ctx.user` on a package route carries the app key, and what the undocumented `auth.ownerClaim` setting does. | Every step works with no manual step. | The Tauri desktop build | ½ day | M0 | [15](15-deployment-and-operations.md#desktop-bootstrap): the shell asks who uses the app before the stack starts (`app.json` `signIn`) |
| Q37 | With the clock seam, make one write before the credential expires and one after, both offline, and sync after the expiry. Repeat with the device credential and the bot credential. | The owner accepts both writes, for all three credentials. | Two-reactor harness; clock seam; Renown double, then a Renown account | ½ day | M0 (validity of D13) | [04](04-identity-and-access.md#offline-and-credential-expiry): the warning before expiry and the block after it |

### Third: the spikes that gate their own milestone

Q26 and Q27 gate M8, but they run in M0: with Q2, Q3, Q18 and Q20 they decide the shape of the release at M0 exit ([13](13-open-questions.md#spike-outcomes-and-what-ships)). One part of Q26 gates earlier: delegating the desktop Switchboard's key from Connect is step 8 of the desktop bootstrap (M0), and every bot write from M1 needs that credential. The others run before the milestone in the Gates column starts.

| # | Procedure | Passes when | Needs | Time box | Gates | Rewritten if it fails |
|---|---|---|---|---|---|---|
| Q26 | Add a remote at runtime with `this.syncManager.add` and restart. Send a Connect-signed operation through the replica and compare its signature on the owner. Delegate the desktop Switchboard's `did:key` through Renown from Connect. Sync to an owner that runs permission tables. | The remote survives the restart, the signature is unchanged, the delegation is issued from Connect, and the owner admits the key as the member. | Two Switchboards and a Connect; a Renown account | ½ day | The delegation part: the M0 bootstrap and M1. The rest: M8; decided at M0 exit | [02](02-architecture.md#the-account-registry), [04](04-identity-and-access.md#devices). If replication itself fails: the [minimum topology](#minimum-topology) |
| Q27 | On a replica, count the operations `ticket-index` receives for a replicated drive and compare its rows with the owner's. Run the authoritative processors there with the app-key check. | The replica's index equals the owner's, and the replica dispatches no bot operation. | Two Switchboards; throwaway model, later the ticket model | ½ day | M8; decided at M0 exit | The [minimum topology](#minimum-topology); [02](02-architecture.md#deployment-shapes) |
| Q11 | Dispatch a `local`-scope operation in Connect and look for it on the Switchboard. | The operation never reaches the Switchboard. | `desktop` host in CI mode | ½ day | Nothing | Nothing: [02](02-architecture.md#secrets) already treats `local` as possibly synced |
| Q16 | Seed 2,000 tickets. Load a board through the index subgraph and record the budgets of 06. Register a processor in Connect with the `worker` backend and with `in-process`. Create and query a `tsvector` column on PGlite and on Postgres. | The budgets hold over GraphQL, and `tsvector` works on both stores. | Seed generator; the M1 index; reference machine | ½ day | M2 | [02](02-architecture.md#read-path) (the index runs in the browser, `in-process`); [06](06-views-and-navigation.md#search) (the `ILIKE` mode) |
| Q19 | A processor factory starts a 60-second interval and writes with `module.dispatch`, behind a lock row, and registers one fixed-path route from its outer function. Start a Switchboard with two drives, so the per-drive function runs twice, then remove one drive. Build an image that runs `ph run switchboard` with our plugins and start it. | One timer runs, its writes are stored, the route is registered once and still answers after the drive is gone, and the image serves `/graphql` with the plugins of [02](02-architecture.md#hosts). | In-process Switchboard; clock seam; a container runtime | ½ day | M3 (the poller), M8 (the image) | [02](02-architecture.md#side-effects), [08](08-github-sync.md#schedule) (a workflow trigger polls); [15](15-deployment-and-operations.md#installables) |
| Q7 | A route prepares an action, a client signs it with a delegated key, and the route submits it under `createSignaturePolicy: v2-required`. Repeat after another operation landed on the document between prepare and submit. | Both are stored with the delegated key as the signer. | In-process Switchboard; Renown double | ½ day | M4 | [10](10-agent-api.md#signing-writes) (the bot signs, with `Actor.agentId` and `Actor.onBehalfOf`); [03](03-domain-model.md#schema-evolution-and-document-growth) |
| Q34 | With `REQUIRE_AUTHENTICATED_CALLER` on, call `POST …/agents/pair`, `GET …/agents/pair/<id>` and a `/webhooks/*` path without a token, before and after they are added to the exempt paths. | The three paths answer without a token, and every other path still refuses. | In-process Switchboard | ½ day | M4 (pairing), M8 (webhooks) | [14 §2](14-security.md#2-network-exposure); [10](10-agent-api.md#pairing) (the pairing id moves into the body); [08](08-github-sync.md#hosted-switchboards) |
| Q5 | Two peers each add an operation to one document offline, then sync. Compare each operation's id before and after the merge. | The ids are unchanged. | Two-reactor harness | ½ day | M6 | [11](11-notifications-and-dashboards.md#how-the-notifier-works): the notifier dedupes on a hash of document and action id |
| Q13 | In the generated Tauri shell, send a notification and set a badge count on each desktop OS. Call `navigator.setAppBadge` in the target browsers. | The notification shows and the badge is set on each platform; the result lists the platforms without a badge. | The Tauri desktop build on each OS | ½ day | M6 | [11](11-notifications-and-dashboards.md#desktop-notifications): no badge on that platform, and the browser Notification API |
| Q15 | Deploy the custom Connect build to Vetra Cloud. | The build is served with our routes. | A Vetra Cloud account | ½ day | Nothing in v1 | Nothing: the cloud home is self-hosted (D19) |
| Q32 | Run two Switchboards. Sign in with the credential stored on the first (`connect.renown.switchboardUrl`), then send a signed operation to the second. Change the setting for another user without rebuilding Connect. | The second Switchboard verifies the signer, and the setting takes effect at runtime. | Two in-process Switchboards; a Renown account | ½ day | Nothing in v1 | Nothing: every node reads credentials from Renown (D26). Asked again when in-page sign-in is built |
| Q22 | In the hosted Connect build, attach drives from two owner Switchboards in one session with `addRemoteDrive`, edit a document in each, and reload. | Both drives sync and are still attached after the reload. | The topology layer | ½ day | M8 | [02](02-architecture.md#deployment-shapes) and 12: a browser-only Connect shows one owner's workspaces at a time |
| Q25 | Seed 10,000 tickets on a hosted owner. Open the workspace in a fresh browser profile limited to 50 Mbit/s. Record the time to the first list and the storage used. | At most 60 s and 500 MB (P19). | The topology layer; seed generator | ½ day | M8 | [06](06-views-and-navigation.md#performance-budgets): a browser-only Connect uses the `remote` client and gives up offline editing there |
| Q35 | On a replica desktop, attach a file to a document of a replicated workspace and open it from a second device. Record which Switchboard received the bytes. | The owner holds the bytes and serves them to the second device. | The topology layer | ½ day | M8 | [02](02-architecture.md#attachments), [05](05-tickets.md#attachments): the replica's attachment routes proxy to the owner |
| Q36 | Revoke a device key on the owner, then sync from that device. | The owner refuses the sync at once, before its next credential check. | The topology layer; Renown double | ½ day | M8 | [04](04-identity-and-access.md#devices): sign-out takes effect at the owner's next credential check, and the UI says so |

### Minimum topology

If Q26 or Q27 fails, the release ships on the minimum topology:

- A **solo desktop owner**: the desktop Switchboard owns its workspaces, as in M0 to M7.
- A **hosted owner that Connect attaches directly**: the desktop's Connect, or the hosted Connect build, attaches the owner's drives as remotes and reads lists, search and the inbox from the owner. Whether one Connect can attach several owners at runtime is Q22.
- **No replica Switchboards.** A desktop Switchboard never syncs a drive it doesn't own, so `attachReplica` and the replicas table are not built.
- **No device list.** Nothing registers a device Switchboard's key, so `registerDevice`, `revokeDevice` and sign-out per device are not built.

What a user loses is the offline list: on a hosted workspace, lists and search need the owner, and an open ticket still works offline, as for a browser-only Connect ([02](02-architecture.md#deployment-shapes)).

The workspace move ([02](02-architecture.md#moving-a-workspace-to-a-cloud-home)) replicates the drive once, so it depends on the replication part of Q26. If that part fails, the move can't be built as specified, and the result goes to the product owner at M0 exit with the other outcomes.

On the minimum topology the topology layer runs one hosted Switchboard and two Connects. The M8 criteria that name a replica or a device are removed from the specs in the change that records the decision in [13](13-open-questions.md#spike-outcomes-and-what-ships).

## Writing testable criteria

An acceptance criterion starts with its milestone tag, then names an observable (a value, a request, a rendered element), a fixture or seed, and a threshold. Phrases that need a human judgment ("looks like", "a reviewer confirms") are replaced by a stored reference and a tolerance, or the criterion is tagged `[manual]` and says what the person checks. Criteria that depend on time use the clock seam. Criteria that depend on GitHub use the recorded double in CI; one that needs the real service is tagged `[staging]`.

## Acceptance criteria

1. [M1] `pnpm test` runs the unit, api and sync layers locally in under 10 minutes on the reference machine.
2. [M0] The `criteria` job lists every acceptance criterion of every spec with its tags and its test id. It fails on a criterion without a milestone tag, and on an automated criterion at or below `MILESTONE` that no test names. A criterion above `MILESTONE` doesn't fail it.
3. [M0] The `criteria` job writes a release checklist that holds every `[manual]` criterion and no other.
4. [M1] The seed generator produces the same document ids and operation history for the same seed on two machines.
5. [M0] The two-reactor suite reproduces the Q17 fixtures (two offline edits of one document; a 500-autosave session; a 1,000-comment import; a document with 10,000 registry operations) and records the observed sync behavior.
6. [M0] Every spike in the first two tables, and Q26 and Q27, has a script under `spikes/`, a recorded result in 13 and, where it failed, the rewritten spec sections, before the first ticket-landia model is merged.
7. [M0] The reference capture of the empty shell, in light and dark, is committed with the product owner's approval, and the `e2e` job compares against it. The references of the three parity screens follow at the exit of M1 and M2 ([12](12-design-system.md#8-acceptance-criteria) criterion 1).
8. [M0] The `desktop` host in CI mode starts with the enforcement flags of 14 §3, signs in as a test identity from the Renown double, and refuses a GraphQL request that carries no token.
9. [M3][staging] The nightly GitHub job passes against the sandbox organization, and its recordings replay in CI without network access.
10. [M8] The topology layer starts Postgres, the hosted Switchboard and two desktop hosts from one compose file, and a ticket created on one desktop appears in the other desktop's index.

## Later

- Property-based tests for the find/replace edits and the anchor matcher.
- Chaos runs: kill the Switchboard mid-run across the sync and GitHub suites.
- Visual regression for dark mode on every parity screen.
