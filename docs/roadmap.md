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

The Criteria column counts the numbered acceptance criteria tagged with the chunk's milestones when the chunks were planned. The `criteria` check prints the count per milestone:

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

A chunk closes when the `criteria` check passes with `MILESTONE` set to its last milestone, the `[manual]` criteria on the checklist that check writes are ticked and the reference screenshots are approved.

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

Status on 2026-12-06: built against local stand-ins and not closed. `MILESTONE` is 9 in `ci.yml` and `MILESTONE=9 pnpm criteria` reports no missing test, so every automated criterion of M8 and M9 has one. The release shape is the first row of the table above, applied by default: replicas run on a reactor that a desktop plugin builds (S1 passed, [13](specs/13-open-questions.md#already-checked-on-630-dev17)), and the product owner has not yet confirmed it (B1 in the table below). Q36 passed. Q35 failed, and its fallback is built: a replica's attachment routes proxy to the owner. Q22 and Q25 were not run in this chunk and passed later, on 27 and 28 December. The cross-process half of the workspace move does not work on a Postgres-backed cloud, because of a platform defect ([13](specs/13-open-questions.md#platform-defects-found-on-630-dev17)); the in-process and jsdom halves pass, and `tests/topology/move.test.ts` stays `it.fails` until a release fixes it. The chunk closes when the seven `[manual]` and `[staging]` criteria of M8 and the three of M9 pass on a real deployment (the release checklist that the `criteria` check writes, [16](specs/16-testing-and-verification.md#milestone-tags-on-criteria), still lists the manual ones). [13](specs/13-open-questions.md#already-checked-on-630-dev17) holds what the local rehearsal showed. The staging job and its secrets are ready and have not run on GitHub.

## Tuning pass

Measures and tunes the budgets once every feature of the specification exists (a decision of 2026-12-02: features first, so that chunk 2 built every feature with its functional tests and left measuring for later). It is milestone M10, after M9, so the `criteria` check enforces its criteria only when `MILESTONE` is 10.

M10 holds only the criteria whose whole content is a time or size budget: [06 criterion 26](specs/06-views-and-navigation.md#acceptance-criteria), the `perf` job, and [16 criterion 1](specs/16-testing-and-verification.md#acceptance-criteria), the 10-minute `pnpm test`. A criterion that mixes a budget with behaviour keeps its own milestone.

Exit: the `perf` job passes every CI budget, `pnpm test` runs in under 10 minutes on the reference machine, and `MILESTONE` is 10.

Status on 2026-12-08: both criteria have tests, so `MILESTONE=10 pnpm criteria` reports none missing. `MILESTONE` stays 9 until the reference machine has run them.
- **06-26.** `tests/perf/server` times the index queries on PGlite snapshots of the 2,000 and 10,000-issue datasets, and `tests/perf/ui` times the browser rows. The `perf` job runs them as two shards. Every CI row passes on a 14-core laptop under load. On GitHub's 4-vCPU runners, some rows pass on one host and fail on a slower one. Since 2026-12-08, an overrun warns there instead of failing (16 "Reference machine"); tuning for the runners comes next.
- **What the tuning changed.** `issueGroups` answers in one windowed query instead of one query per group. The index analyzes its tables as it grows, because PGlite has no autovacuum. Full-text search ranks before it reads snippets. Live refresh coalesces on the leading edge, so one drop reaches another open view in about 0.7 s instead of 1.1 to 1.5 s.
- **A Connect bug the browser rows found.** Connect sent `Authorization` in the `indexChanges` connection payload, where reactor-api reads `authorization`. Live refresh and the inbox count had silently fallen back to polling.
- **16-1.** `pnpm test:duration` times a whole `pnpm test` in the `slow` job. On the same laptop the suite took 11.5 minutes on a quiet run and 15.7 minutes with other containers busy. The reference machine's numbers decide 16-1. Until the suite meets it, the product owner accepted on 2026-12-08 that a run over 10 minutes warns instead of failing; `ISSUEYARD_ENFORCE_BUDGETS=1` makes it fail again.

## What the product owner provides

The Status column repeats [13](specs/13-open-questions.md#prerequisites), with the chunk 5 items as of 2026-12-05. The wallet signatures are not in that table. The spike procedures of 16 require them.

| Needed at | Item | Status |
|---|---|---|
| During chunk 1 | A person with a browser wallet, for the spike steps on the real Renown | Not listed in 13 |
| Exit of chunks 1 and 2 | The approver of the reference screenshots | Open |
| Exit of chunk 1 | The four spike-outcome decisions | Recorded on 2026-12-02 ([13](specs/13-open-questions.md#spike-outcomes-and-what-ships)). The one on Q26 and Q27 waits for B1 |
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
