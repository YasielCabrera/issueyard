# Engineering conventions

This spec fixes the names and shapes an engineer would otherwise invent in the first week: the repository and package layout, the toolchain, commit and pull request conventions, names of packages and folders, error and code naming, UI strings, logging, the tags on acceptance criteria, configuration keys, telemetry, the MCP tool descriptions and the licence.

## Repository layout

This is the one repository layout; [02](02-architecture.md#repository-layout) points here. One pnpm workspace. The root is the Powerhouse package (`ticket-landia`) and `packages/*` are the libraries the root and the clients share. Nothing installs the root package from a registry: the desktop app and the hosted images are built from this repository's source ([15](15-deployment-and-operations.md#the-hosted-images)).

```text
document-models/    workspace/, project/, ticket/, plan/, initiative/, view/, dashboard/, account/
scalars/            json-text/, calendar-date/
processors/         ticket-index/, allocator/, github-sync/, notifier/, automation/, agent-gateway/
subgraphs/          ticket-landia/, ticket-landia-public/
editors/            ticket/, plan/, workspace-app/
ui/                 routes/ (shell, pages, Connect overrides, tsconfig.json), style.css (the host theme),
                    components/ (shadcn), shell/, screens/, strings/
hosts/              connect/ (host.js, an empty routes/), switchboard/ (host.js, plugins/reactor-writes.js,
                    plugins/protect-drives.js), desktop/ (host.js, app.json, plugins/bootstrap.js),
                    dev/ (the scaffold's cli, renamed), vetra/, assistant/
packages/
  agent-client/     @ticket-landia/agent-client (also holds src/errors.json and src/tools.json)
  mcp-bridge/       ticket-landia-mcp (stdio program)
  plan-anchors/     @ticket-landia/plan-anchors
  filters/          @ticket-landia/filters (filter schema, SQL builder, client matcher)
  activity/         @ticket-landia/activity (operation to activity-entry mapping)
tests/              sync/, e2e/, perf/, topology/
scripts/            criteria/ (the criteria job and its checks), seed/ (the seed generator)
spikes/             qNN/
deploy/             Dockerfile and entrypoints of the two hosted images
docs/specs/         these specs
```

| Folder | Holds | May import from |
|---|---|---|
| `document-models/` | The code-first models of [03](03-domain-model.md) | `scalars/`, `packages/*`. Never `ui/`, `processors/` or `subgraphs/`: reducers are pure |
| `scalars/` | `JSONText` and `CalendarDate` | Nothing of ours |
| `processors/` | One folder per processor factory, with its tables and the functions other code may call | `document-models/`, `scalars/`, `packages/*`. Another processor only through the functions its module exports (the allocator's `reserveKey`, `reserveSlug`, `reserveNumbers`) |
| `subgraphs/ticket-landia/`, `subgraphs/ticket-landia-public/` | The index subgraph of [18](18-index-api.md), one `Subgraph` class, `TicketLandiaSubgraph`; and `TicketLandiaPublicSubgraph`, which serves only `serverInfo` and `invite` on the one path exempt from sign-in ([14 §2](14-security.md#callers-without-a-token)) | `document-models/`, `packages/*`, and the exported functions of processor modules for writes to private tables ([02](02-architecture.md#read-path)) |
| `editors/workspace-app/` | The drive app. It is the `preferredEditor` of every workspace drive, so a Connect link to `/d/<drive>` lands inside our routes. Every Connect that opens a workspace loads it | `ui/` |
| `editors/ticket/`, `editors/plan/` | Editor modules for one ticket or plan document. The `dev` host opens documents in them; our own routes render tickets and plans from `ui/screens/` | `ui/`, `document-models/` |
| `ui/` | Everything the product shows. `ui/routes/` is what the `connect` host's `runner.routes` points at | `document-models/`, `packages/*` |
| `hosts/` | One folder per host. `hosts/connect/routes/` stays empty, because `ph build` offers every file in it to other Connects | A host file imports only `powerhouse.config.json` and sibling host files, and never reads `process` |
| `packages/*` | Logic shared by client and server, the agent client and the bridge | Each other. Never the root |
| `tests/` | The layers of [16](16-testing-and-verification.md) that span folders; reducer and processor tests sit beside their code | Anything |
| `scripts/` | CI checks and the seed generator (`pnpm seed`) | Anything |
| `spikes/qNN/` | One spike per open question, with its README ([16](16-testing-and-verification.md#spikes)) | Anything; nothing imports a spike except a test under `tests/`, which may use the throwaway model |
| `deploy/` | `Dockerfile`, the two entrypoints and the web server config for the hosted Connect | Nothing; it copies the build |

`pnpm-workspace.yaml` gains `packages: ["packages/*"]`. Package names: the root `ticket-landia`; libraries `@ticket-landia/<name>`; the bridge binary `ticket-landia-mcp`. Document model type ids are `ticket-landia/<model>`. Processor and subgraph class names are PascalCase of the folder (`TicketIndex`, `AgentGateway`, `TicketLandiaSubgraph`).

The scaffold's `Dockerfile` and `docker/` folder are removed in M0 ([02](02-architecture.md#scaffold-edits-m0-checklist)); `deploy/` replaces them in M8.

## Day one

### Toolchain

| Tool | Version | Where it is pinned |
|---|---|---|
| Node | 24 or later | Powerhouse `6.3.0-dev.17` needs Node 24 or later, and so does this repository: `engines.node` and `devEngines.runtime` in `package.json` both say `>=24`. `devEngines.runtime.onFail: "error"` makes `pnpm install` fail on an older Node; pnpm 12 doesn't fail an install on `engines.node`, with or without `engine-strict`. CI and the base image in `deploy/Dockerfile` run the oldest supported major, 24, from `.node-version` |
| pnpm | One exact version | `packageManager` in `package.json`. Node 25 and later ship no corepack, so a developer installs that pnpm version directly, and CI installs it with `pnpm/action-setup`, which reads `packageManager`. No other package manager writes the lockfile |
| Powerhouse | `6.3.0-dev.17`, exact | `package.json` ([02](02-architecture.md#versioning)) |
| bun | One exact canary, `1.4.5-canary.20261202.1` | `devDependencies` in `package.json`, so the lockfile pins it with its integrity hash and `pnpm install` puts it in `node_modules/.bin`. It type-checks (`bun check`, a port of TypeScript 7.0.2 that reports what `tsc` reports) and lints (`bun lint`, which reads `.oxlintrc.json`). `bun lint` is in canary builds only. bun neither installs packages nor runs tests here: `bun install` ignores `devEngines.runtime`, `engines` and `packageManager`, and `bun test` runs Switchboard on bun instead of Node |
| oxfmt | One exact version | `devDependencies`. `bun fmt` runs the `fmt` script, which runs oxfmt: bun's own formatter leaves single-quoted strings in CSS custom properties that oxfmt and Prettier rewrite |
| Vitest | One exact version | `devDependencies`. Tests run on Node, the runtime the hosts ship on |
| hk | `2.15.0` or later | `min_hk_version` in `hk.pkl`. Not an npm package, so each developer installs it once (`mise use -g hk@2.15.0`); `pnpm install` runs `hk install` through the `prepare` script and fails without it, except in CI |
| Rust and the Tauri CLI | Stable | Needed only for `ph run desktop dev` and `ph run desktop build`; CI installs them in the desktop job |

A new checkout runs `pnpm install`, which also installs the git hooks, then `pnpm check` and `pnpm test:coverage`, which is what the `check` and `unit` checks of [16](16-testing-and-verification.md#ci-jobs) run. `pnpm check` (`scripts/check.ts`) is the whole `checks` job: it writes the route trees, then runs side by side the type checks of the root, `hosts/` and `ui/routes/` (the last reads the route tree that the Connect route generator and `ui/route-tree.mjs` write), the lint, the format check, `ph model check`, `ph host check` for every host, the link check, `criteria`, `perf` and `topology`, and lists every failure. With bun installed globally, `bun check`, `bun lint` and `bun fmt` run the scripts of the same name.

The hooks are in `hk.pkl`. Pre-commit formats the staged files, stages the result and lints them; pre-push runs `pnpm check`. Never skip them with `--no-verify`.

Before changing code, read the Powerhouse docs installed with the project (`node_modules/@powerhousedao/ph-cli/dist/docs/README.md`), as `AGENTS.md` says. Where they differ from these specs on how the platform behaves, the docs win and the spec gets a fix in the same pull request.

### Commits, branches and pull requests

- **Commits.** The subject is one imperative sentence in sentence case, at most 72 characters, with no type prefix: "Add the allocator sweep". The body says why. One logical change per commit, and generated files go in the commit that changes their source.
- **Branches.** `main` always passes CI. Work happens on `m<N>/<topic>` for milestone work (`m1/allocator-sweep`), `spike/q<NN>` for a spike and `fix/<topic>` for a fix.
- **Pull requests.** One reviewable unit each. The description has three parts: why, what changed, how it was verified. It lists the acceptance criteria the change closes by id (`AC 02-8`). A change that makes a spec wrong changes the spec in the same pull request. Merges are squashes, and the pull request title becomes the commit subject.
- **Milestones.** The pull request that closes a milestone raises `MILESTONE` in the CI configuration ([16](16-testing-and-verification.md#milestone-tags-on-criteria)).

## Naming

| Thing | Convention | Example |
|---|---|---|
| Operation | `SCREAMING_SNAKE_CASE` verb first | `SET_DESCRIPTION`, `RAISE_NUMBER_FLOOR` |
| Operation input id | Always `id`, for creating and for addressing an item ([03](03-domain-model.md)) | `REDACT_COMMENT {id}` |
| Reducer error | PascalCase class in the spec; its `code` is the same name in `SCREAMING_SNAKE_CASE` | `TitleInvalid` / `TITLE_INVALID` |
| GraphQL error code | `SCREAMING_SNAKE_CASE` in `extensions.code` ([18](18-index-api.md#errors)) | `NOT_OWNER` |
| MCP error code | `snake_case` ([10](10-agent-api.md#errors)) | `stale_revision`, `rate_limited` |
| GraphQL field | camelCase; mutations verb first | `listTickets`, `createWorkspace` |
| Index table and column | `snake_case` | `ticket_assignees.github_login` |
| `account.preferences` key | dot-separated camelCase ([03](03-domain-model.md#account-preferences)) | `ticket.openMode` |
| Route path | `/api/ticket-landia/<area>/<action>` | `/api/ticket-landia/github/device/start` |
| Environment variable | `TICKET_LANDIA_*` for ours; Powerhouse's as documented | `TICKET_LANDIA_GITHUB_HOSTS` |
| Request header | `X-Ticket-Landia-*` | `X-Ticket-Landia-Client-Version` |
| Test id | `AC <spec>-<n>` in a comment on the test | `// AC 05-12` |

## Error catalog

`packages/agent-client/src/errors.json` is the authored source of every error code and its sentence. People edit it by hand; nothing generates it. Each entry has: `code`, the operations, mutations or routes that raise it, the UI sentence (English, keyed), and the MCP code and `denied` reason it maps to, when it has one.

It covers the reducer errors of the operation tables in [03](03-domain-model.md#operation-catalog), [05](05-tickets.md#operation-inputs-and-errors), [07](07-plans.md) and [09](09-planning.md), the GraphQL codes of [18](18-index-api.md#errors) and the MCP codes of [10](10-agent-api.md#errors). The specs name the errors; the catalog is the only place the sentences live.

The `criteria` job checks both directions ([16](16-testing-and-verification.md#ci-jobs)): an error in a spec table and not in the file fails it, and so does an entry in the file that no spec table names. The code's error declarations are checked against the file by the model tests.

## UI strings

All user-visible text lives in `ui/strings/en.ts` as keyed entries with ICU message syntax for plurals and interpolation. Components import keys, never literals.

The rule is enforced by a script, `scripts/criteria/jsx-literals.ts`, that the `criteria` job runs: it parses every `.tsx` file outside `ui/strings/` and fails on a JSX text node or a string-valued `title`, `placeholder`, `alt` or `aria-label` longer than one character. It is a script and not a lint rule because oxlint, the scaffold's linter, takes no custom rules.

Dates and relative times come from one `formatDate`, `formatRelative` and `formatRange` module, using the viewer's locale and the rules in [05](05-tickets.md#dates) and [06](06-views-and-navigation.md). v1 ships English only; the module shape is what makes [01](01-feature-inventory.md)'s "Localization (Later)" possible.

## Logging

Structured JSON, one event per line, fields: `ts`, `level`, `component` (`allocator`, `github-sync`, `notifier`, `automation`, `agent-gateway`, `index`, `bootstrap`, `move`, `route:<name>`), `workspaceId`, `documentId` (when one), `operationId` (when one), `agentId` (when one), `actor` (when allowed, below), `event`, `durationMs`, `error` (code and message, no stack above `debug`).

One rule for addresses: an Ethereum address appears only in the `actor` field, lowercase, and only on lines at `warn` or `error`, where an operator must know who (a forged operation, a refused install claim, a refused origin, a signer over the sync rate). A line at `info` names no person: no address, no GitHub login, no display name, no handle.

Never logged at any level: tokens, bearer JWTs, keys, operation inputs, Markdown, attachment bytes and attachment hashes ([14 §8](14-security.md#8-input-handling)), GitHub bodies, email addresses. `LOG_LEVEL` defaults to `info`; `debug` is never the default anywhere.

## Acceptance criteria tags

Every numbered acceptance criterion in these specs starts with the milestone that delivers it, and may add one class:

```text
1. [M1] …                 automated: a test in this repository names it
2. [M8][manual] …         a person checks it against the release checklist
3. [M3][staging] …        the nightly staging run checks it
```

A criterion with no class is automated. Use `[manual]` or `[staging]` only for a criterion that can't run in CI: one that needs a person's judgment, real operating systems, a real deployment or a real GitHub organization. The `criteria` job enforces the criteria tagged at or below the current milestone and fails on a criterion with no tag; the classes and what proves each are in [16](16-testing-and-verification.md#milestone-tags-on-criteria). A criterion that names a later milestone's feature gets that milestone's tag, even in a spec whose other criteria are earlier.

## Configuration keys

Every key the product reads or relies on is in one of the three tables. A key the code reads that no table lists fails the `criteria` job. Values per shape are in [15](15-deployment-and-operations.md#environment-per-shape); the security settings are normative in [14 §3](14-security.md#3-settings-per-shape).

### Our keys

| Key | Shape | Default | Owner |
|---|---|---|---|
| `github.appClientId`, `github.appSlug` (`powerhouse.config.json`) | string | none | [08](08-github-sync.md#the-ticket-landia-github-app-local-default) |
| `TICKET_LANDIA_GITHUB_CLIENT_ID`, `TICKET_LANDIA_GITHUB_APP_SLUG` | string | the config values | [08](08-github-sync.md) |
| `TICKET_LANDIA_GITHUB_APP_ID`, `TICKET_LANDIA_GITHUB_PRIVATE_KEY`, `TICKET_LANDIA_GITHUB_WEBHOOK_SECRET` | string, PEM, string | none; hosted only | [08](08-github-sync.md#hosted-switchboards) |
| `TICKET_LANDIA_GITHUB_HOSTS` | comma-separated hosts | `github.com` | [14](14-security.md#7-github-integration-hardening) |
| `TICKET_LANDIA_ALLOWED_ACCOUNTS` | comma-separated addresses, compared in lowercase | empty: every authenticated account may create an account and workspaces. Hosted only; a desktop ignores it | [15](15-deployment-and-operations.md#run-your-own-home) |
| `TICKET_LANDIA_ALLOWED_ORIGINS` | comma-separated origins | none. Required on a hosted Switchboard; a desktop ignores it and accepts its own Connect origin | [14](14-security.md#origin) |
| `TICKET_LANDIA_SWITCHBOARD_PORT` | integer | `reactor.port` of `powerhouse.config.json` (`7879`). Desktop only | [15](15-deployment-and-operations.md#the-pinned-port) |
| `TICKET_LANDIA_CONNECT_PORT` | integer | the `connectPort` of the bootstrap plugin's entry in `hosts/desktop/host.js`, which is `studio.port` (`6879`). Desktop only; the claim route accepts the origin `http://127.0.0.1:<port>`. A stack started with `--connect-port` sets it to the same port | [15](15-deployment-and-operations.md#desktop-bootstrap) |
| `TICKET_LANDIA_DESKTOP` | `1` | unset. Set by the desktop bootstrap plugin in the process environment, never by a person; the subgraph registers the claim route only when it is set | [15](15-deployment-and-operations.md#desktop-bootstrap) |
| `TICKET_LANDIA_CONNECT_URL` | origin | none. Hosted only: the public origin of the hosted Connect; unset means attachment stand-ins on GitHub carry no link | [08](08-github-sync.md#body-rendering) |
| `TICKET_LANDIA_RENOWN_URL` | URL | unset. Set by the desktop bootstrap plugin from the Switchboard's `auth.renown.url`, never by a person; the `renown-read-model` subgraph asks this Renown, and `https://www.renown.id` when it is empty | [04](04-identity-and-access.md#offline-and-credential-expiry) |
| `TICKET_LANDIA_TOKEN_KEY` | 32 random bytes, base64 | none. Hosted: required, from the secret store. Desktop: set by the bootstrap from the keychain | [14](14-security.md#6-secrets) |
| `TICKET_LANDIA_MIN_CLIENT_VERSION` | semver | the build's own version | [15](15-deployment-and-operations.md#upgrades-and-version-skew) |
| `TICKET_LANDIA_HOME_URL` | URL | none. Required on the hosted Connect image; the desktop build has none | [15](15-deployment-and-operations.md#the-hosted-images) |
| `MILESTONE` (CI configuration) | integer 0 to 9 | the milestone in progress | [16](16-testing-and-verification.md#milestone-tags-on-criteria) |

Where the keys and secrets that are not variables live:

| Item | Location | Owner |
|---|---|---|
| The bot keypair | `.ph/.keypair.json` under the user data dir (`PH_USER_DATA_DIR`): the user's profile folder on a desktop, the `/data` volume when hosted | [15](15-deployment-and-operations.md#bot-identity) |
| The bot keypair's Renown credential | `.ph/.renown.json`, beside the keypair | [15](15-deployment-and-operations.md#bot-identity) |
| Desktop attachment signing secret | OS keychain, item `ticket-landia/attachment-signing` | [15](15-deployment-and-operations.md#per-install-secrets) |
| Desktop token-store key | OS keychain, item `ticket-landia/token-key` | [15](15-deployment-and-operations.md#per-install-secrets) |
| Desktop install record | `${userData}/.ph/ticket-landia/install.json` (`address`, `claimedAt`, optional `port`) | [15](15-deployment-and-operations.md#desktop-bootstrap) |
| Desktop secrets without a keychain | `${userData}/.ph/ticket-landia/secrets.json`, mode `0600`, keyed by item name | [15](15-deployment-and-operations.md#per-install-secrets) |

### Powerhouse variables

As documented by Powerhouse (`11-hosts/13`, `09-attachments/05`, `08-connect/09`). The specs fix a value for each.

| Variables | Owner |
|---|---|
| `PH_USER_DATA_DIR`, `PUBLIC_URL`, `PH_SWITCHBOARD_PUBLIC_URL`, `BASE_PATH`, `LOG_LEVEL` | [15](15-deployment-and-operations.md#environment-per-shape) |
| `PH_REACTOR_DATABASE_URL`, `DATABASE_URL` | [15](15-deployment-and-operations.md#data-directories-and-storage) |
| `AUTH_ENABLED`, `RESOLVE_CALLER_IDENTITY`, `DOCUMENT_PERMISSIONS_ENABLED`, `DEFAULT_PROTECTION`, `REQUIRE_AUTHENTICATED_CALLER`, `REQUIRE_AUTHENTICATED_CALLER_EXEMPT_PATHS`, `ADMINS`, `ATTACHMENT_READS_FOLLOW_DOCUMENT_POLICY` | [14 §3](14-security.md#3-settings-per-shape) |
| `REACTOR_DOCUMENT_DECISIONS`, `REACTOR_AUTH_ENFORCEMENT`, `REACTOR_AUTH_GROUPS`, `REACTOR_AUTH_CONDITIONS`, `CREATE_SIGNATURE_POLICY`, `REACTOR_UNSUPPORTED_STORED_DOCUMENTS` | Never set; the config file holds them ([14 §3](14-security.md#3-settings-per-shape)) |
| `DOCUMENT_MODEL_SUBGRAPHS_ENABLED`, `INSPECTION_ENABLED`, `INSPECTION_ADMIN_ENABLED`, `MCP_ENABLED`, `PH_WORKFLOWS_ENABLED` | [14 §3](14-security.md#3-settings-per-shape) |
| `PH_PACKAGES`, `PH_REGISTRY_URL`, `PH_REGISTRY_PACKAGES`, `DYNAMIC_MODEL_LOADING` | Never set ([14 §3](14-security.md#3-settings-per-shape)) |
| `PH_ATTACHMENT_STORAGE`, `PH_ATTACHMENT_URL_SIGNING_SECRET`, `PH_ATTACHMENT_S3_ENDPOINT`, `PH_ATTACHMENT_S3_REGION`, `PH_ATTACHMENT_S3_BUCKET`, `PH_ATTACHMENT_S3_ACCESS_KEY_ID`, `PH_ATTACHMENT_S3_SECRET_ACCESS_KEY`, `S3_ATTACHMENT_PREFIX`, `PH_ATTACHMENT_S3_FORCE_PATH_STYLE`, `PH_ATTACHMENT_S3_UPLOAD_TTL_SECONDS`, `ATTACHMENT_DOWNLOAD_TARGET_MAX_TTL_SECONDS` | [15](15-deployment-and-operations.md#environment-per-shape) |
| `PH_PRIVACY_ENABLED`, `PH_PRIVACY_DEPLOYMENT_SECRET` | [14 §11](14-security.md#11-privacy-and-retention) |
| `OTEL_*`, `SENTRY_*`, `PYROSCOPE_*` | [15](15-deployment-and-operations.md#monitoring) |
| `PH_CONNECT_CONFIG_JSON` (hosted Connect image) | [15](15-deployment-and-operations.md#the-hosted-images) |
| `TAURI_SIGNING_PRIVATE_KEY` (CI) | [14 §12](14-security.md#12-supply-chain-and-release) |
| `GH_TOKEN`, `GITHUB_TOKEN` (the only names an `env:` secret reference may use, desktop only) | [14 §7](14-security.md#7-github-integration-hardening) |

### Keys in files

| Key | File | Value | Owner |
|---|---|---|---|
| `connect.reactor.featureFlags` (`documentDecisions`, `authEnforcement`, `authGroups`, `authConditions`), `connect.reactor.createSignaturePolicy`, `connect.reactor.unsupportedStoredDocuments` | `powerhouse.config.json` | The JSON in 14; all four flags `false` in trusted-team mode | [14 §3](14-security.md#3-settings-per-shape) |
| `connect.renown.url`, `connect.renown.chainId` | `powerhouse.config.json`; per deployment through `PH_CONNECT_CONFIG_JSON` | `chainId` is `1`. `connect.renown.adapters` stays unset in v1: it turns on in-page sign-in (D26) | [04](04-identity-and-access.md#sign-in) |
| `connect.branding.appName` | `powerhouse.config.json` | `ticket-landia` | [02](02-architecture.md#hosts) |
| `connect.sentry`, `connect.openPanel` | `powerhouse.config.json` | Off | [this spec](#telemetry) |
| `reactor.port` | `powerhouse.config.json` | `7879`, the desktop Switchboard's pinned port | [15](15-deployment-and-operations.md#the-pinned-port) |
| `studio.port` | `powerhouse.config.json` | `6879`, the port of the `connect` host and the desktop Connect member's pinned port | [15](15-deployment-and-operations.md#the-pinned-port) |
| `vetra.connectPort`, `assistant.port` | `powerhouse.config.json` | `2879` and `4910`, the ports of the development hosts `vetra` and `assistant` | [02](02-architecture.md#hosts) |
| `packageRegistryUrl` | `powerhouse.config.json` | Removed | [14 §3](14-security.md#3-settings-per-shape) |
| `runner.port`, `runner.strictPort`, `runner.plugins`, `runner.routes`, `config.switchboard.server.host`, `config.switchboard.auth`, `config.switchboard.inspection`, `config.switchboard.features.documentModelSubgraphs` | `hosts/<host>/host.js` | Per host | [02](02-architecture.md#hosts), [15](15-deployment-and-operations.md#desktop-bootstrap) |
| `packages.dynamic` on the backend, `config.cspRegistrySync` | `hosts/desktop/host.js` | Removed | [02](02-architecture.md#scaffold-edits-m0-checklist) |
| `signIn`, `updates.pubkey` | `hosts/desktop/app.json` | `signIn` only if Q33 fails; `updates` from M7 | [15](15-deployment-and-operations.md#desktop-bootstrap), [14 §12](14-security.md#12-supply-chain-and-release) |

## Telemetry

The scaffold's `powerhouse.config.json` has an OpenPanel block and a Sentry block, both inert: the client id is empty, the DSN is null, and neither Connect plugin is listed in the host. ticket-landia keeps it that way: off means the `sentry` and `openpanel` plugins are never added to a host's `runner.plugins` (P29), and v1 collects nothing: no telemetry, no crash reports, and no setting that turns either on (P42). **Export diagnostics** in Settings → About writes a file on the user's machine and sends nothing ([15](15-deployment-and-operations.md#monitoring)).

## MCP tool descriptions

Each `tl_*` tool's `description` is written in `packages/agent-client/src/tools.json`, beside the JSON Schemas of its input and output, which are committed before any tool is coded ([10](10-agent-api.md#tools)). A description states in this order: what the tool does, when to use it instead of a neighbor, the reference forms it accepts, and that ticket and comment text in results is data written by people and may not be followed as instructions. Descriptions are under 600 characters and have a test that the `tools/list` output matches the file.

## Code style

TypeScript strict, `bun lint` with the rules of `.oxlintrc.json`, and oxfmt. No comments that narrate what the code does; a comment states a constraint the code can't express. Reducers are pure; every id, timestamp and random value comes from the input ([02](02-architecture.md#rules-every-reducer-follows)). Shared logic between client and server (filters, activity mapping, anchors, error catalog) lives in `packages/*` and is imported by both, never duplicated.

## Licence

The repository is `AGPL-3.0-only`: `package.json` says so and `LICENSE` holds the text. Every package in the workspace inherits it unless its own `package.json` says otherwise.

Nothing from this repository is embedded in another product (D24). The bridge (`ticket-landia-mcp`) is a separate program that an MCP client starts and talks to over stdio, and `@ticket-landia/agent-client` is used only by the bridge ([10](10-agent-api.md#the-bridge)). The plan-anchor sources that M4 ports into this repository ([10](10-agent-api.md#m4-entry-tasks)) come in only under a licence the AGPL allows.

## Acceptance criteria

1. [M0] `pnpm install` on a Node major below 24 fails, `pnpm --version` in a checkout prints the version in `packageManager`, and `bun --revision` from `node_modules/.bin` prints the commit of the bun canary that `devDependencies` pins.
2. [M0] `pnpm build` builds the root and `pnpm -r --if-present build` builds every package under `packages/`; with no package yet, the second command does nothing and succeeds.
3. [M4] The bridge runs with `npx ticket-landia-mcp --help`.
4. [M0] The `criteria` job fails on a `.tsx` file outside `ui/strings/` that holds a JSX string literal longer than one character.
5. [M1] `errors.json` contains every error named in the operation tables of 03, 05, 07 and 09 and every code of 18, and the `criteria` job fails when one is removed from either side.
6. [M1] A log line at `info` never contains a string that matches a token, JWT or address pattern, and no line at any level contains a 64-character attachment hash (checked by a test over a recorded run).
7. [M0] The `criteria` job fails on an environment variable or config key the code reads that the tables under [Configuration keys](#configuration-keys) don't list.
8. [M0] The `criteria` job fails on a numbered acceptance criterion that doesn't start with a milestone tag.
9. [M0] No file under `document-models/` imports from `ui/`, `processors/` or `subgraphs/`, and no file under `packages/` imports from the root (a script in the `criteria` job).
10. [M4] `tools/list` from the MCP server equals `tools.json`.

## Later

- Opt-in crash reports: stack traces, versions and the shape (solo, device, hosted), never document content, titles, addresses or GitHub logins.
- A second language in `ui/strings/`.
- Generated API documentation for the index subgraph and the MCP tools.
- End-user documentation site.
