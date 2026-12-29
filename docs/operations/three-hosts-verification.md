# Verification of desktop, standalone and Connect

## Current candidate on Powerhouse 6.3.18

Local checks on 28 December 2026 used Powerhouse `6.3.18` with two patches instead of seven. The [patch notes](../../patches/README.md) say what each patch prevents and list the gaps that we no longer patch. The browser checks used a Connect built from the stock packages. Nothing was published.

- **Sync:** all 54 tests passed. First syncs of 9 to 80 issues completed with no repeated creation, including with lost responses and with a queue limit of 100.
- **Desktop upgrade:** generated profiles from `v1.0.12` and `v1.0.17` kept identical data after the upgrade, two restarts and a rollback.
- **Connect and standalone:** every test in `tests/connect` passed.
- **Packaging:** `scripts/build-desktop.mjs` built and signed the macOS app with the patched server. The disk image step failed on this machine, because Finder didn't answer the script in time.

The [signed browser check](../../tests/connect/scale.test.ts) used 100 issues on one local run.

| Browser | First list | Editable issue | All 100 verified | Offline reopening |
| --- | ---: | ---: | ---: | ---: |
| Connect app | 9.3 s | 9.5 s | 32.5 s | 2.4 s |
| Standalone | 1.4 s | 3.4 s | 30.6 s | 2.0 s |

A first sync is slower than on the earlier candidates, because the stock client waits 2 seconds between pages. We didn't run a sync of more than 10,000 operations, the Docker rehearsal, or the Windows and Linux installers.

## Earlier candidate 1.0.22

Local checks on 28 December 2026 used `issueyard-1.0.22.tgz`, SHA-256 `54f029de9e843ea8b166814d8ec0853e84c919e69982c18665dce3273ca0bf3a`. It is not published. It adds no route, sidebar entry or dialog to Connect. A person adds an organization with Connect's **Add drive** and approves its server inside the drive.

- Every test in `tests/connect` passed on this archive, including the scale check with 100 issues and the unpatched Connect check. The slow released-upgrade checks below were not repeated.
- Approval keeps the connection that Connect made. The worker gives an approved drive a 15 second retry limit and lets it start offline. An earlier build replaced the connection, which sent the drive's history back to the owner. [The removal check](../../tests/connect/package-removal.test.ts) caught it.
- A person must sign in to Connect before adding the drive. Without a session, or without access, the server answers 404 and Connect cannot add it.

## Earlier candidate 1.0.21

Local checks on 28 December 2026 used Chromium, a test identity provider, real Reactor stores, temporary owners and separate profiles. The local files are under `.verify/three-hosts/1.0.21/`. The directory includes checksums, `qualification.json` and `desktop-source-upgrades.json`. Neither archive has been published.

- The installable archive `issueyard-1.0.21.tgz` has SHA-256 `ad3b977f2bd249aeb905364edec005a4085da451762bc7f88250607451950bbe`. The Powerhouse CLI release checks passed. All 3,102 file digests and all 100 offline assets matched. The [operator test](../../tests/connect/owner-package.test.ts) also loaded the packaged Switchboard composition with only the declared peers.
- The standalone archive `issueyard-standalone-1.0.21.tgz` contains the custom Connect site and its Node server. A local check extracted it, started that server and checked Home configuration, the join route, the font, the service worker and all 98 browser files against the manifest. It requires a separate owner Switchboard.
- The [three-client run](../../tests/connect/round-trip.test.ts) compared navigation, sidebar, board cards and the issue panel across the installed editor, standalone and desktop. It checked computed dimensions, colors, padding, borders, shadows and type. It also checked edits from all three clients, three offline creations, a desktop pause and restart, concurrent edits, signed action IDs, numbering and two separate organizations with the same issue key. It finished in 152 seconds including setup and teardown.
- The [workspace check](../../tests/connect/workspace-parity.test.ts) created an initiative and posted an update, edited a dashboard, reopened both after reload and checked their parent drive on the owner. The Connect rail and pinned organization row showed the Issueyard mark, the uploaded logo and then the mark again after removal.
- The [offline install](../../tests/connect/package-install.test.ts) exercised creation, statuses, comments, plan revisions and reconnect. Other checks covered an interrupted creation, temporary membership loss, profile changes across tabs, a failed package update, rollback, an expired credential, an owner restart and recovery from a fresh browser.
- The [upgrade checks](../../tests/desktop/released-upgrade.test.ts) found no data loss on generated profiles from `v1.0.12` and `v1.0.17`. Each included two organizations, a restricted project, an unrelated drive and 269 operations. Counts and digests matched for all 67 categories at eight checkpoints, including two restarts and rollback. The compiled model schemas also matched. The report contains counts and digests only. Both full upgrade rehearsals passed. The final run took 137 seconds for the two profiles together.

The fast UI suite passed 1,451 tests in 190 files. TypeScript, formatting and the desktop build output checks passed. Lint completed with warnings. The final Connect checks ran in separate groups. The combined recovery run hit its time limit after five cases passed. The remaining two-tab account isolation check passed separately in 67 seconds.

The [signed browser check](../../tests/connect/scale.test.ts) took 70.59 seconds including setup, signing and cleanup. Each browser verified all 64 issues, opened a previously unvisited issue offline and retained its pending write through a second offline restart. The timings below come from one local run. The first three timings start at organization selection. The first list can include a read-only preview.

| Browser | First list | Editable issue | All 64 verified | Offline reopening |
| --- | ---: | ---: | ---: | ---: |
| Connect app | 0.31 s | 2.92 s | 7.41 s | 2.14 s |
| Standalone | 0.60 s | 3.24 s | 16.23 s | 1.91 s |

The [10,000-row test](../../ui/screens/views/model/local-rows.test.ts) uses in-memory documents to test local search, grouping and sorting. It excludes signing, transport, storage and rendering. A full signed import at that size, a production deployment, new native installers and a customer profile upgrade remain unverified for this build. Keep an independent backup and follow the [operator guide](three-hosts.md) before deployment.

## Previous candidate 1.0.19

The local package `.verify/three-hosts/1.0.19/issueyard-1.0.19.tgz` has SHA-256 `92b02f139645eab9b10d60279b938afc1fa54f99ec99e5eb540f6ad6c92a77e1`. Powerhouse approved the build. Each of its 2,965 files matched the approval digest for that path. An independent read of the finished archive verified all 37 offline asset digests and compared the six runtime patches byte for byte with the checkout. The package, checksum, `qualification.json` and `desktop-source-upgrades.json` are together in the versioned directory. Nothing was published.

The Reactor patch requests the next page when the received ordinal advances, the server reports more data and the inbox has at most twelve queued jobs. It uses the existing poll timer and executor queue checks. A paused channel, a repeated page or an empty reply cannot start a fast loop. The acknowledgment still tracks applied operations. Host operators need to rebuild with the updated compatibility files to get this change.

**The desktop upgrade checks found no loss in the generated profiles.** Both `v1.0.12` and `v1.0.17` retained matching counts and digests across 67 categories at eight checkpoints on the source stack. Each had two organizations, 269 stored operations, 145 snapshots, 23 relationships, a restricted drive, an unrelated drive, an attachment and pending work. The [three-client test](../../tests/connect/round-trip.test.ts) passed with the actual package, a separate desktop and standalone. It checked three offline creations, retention of signed actions, reconnects and separation of the other organization.

### Short signed checks on 28 December 2026

| Signed issues | Surface | First list | Editable detail | Verified all | Offline reopen |
| ---: | --- | ---: | ---: | ---: | ---: |
| 64 | Connect app | 0.16 s | 4.80 s | 10.08 s | 1.88 s |
| 64 | Standalone | 0.20 s | 5.94 s | 10.17 s | 1.51 s |
| 64 | Desktop | 15.48 s | 15.56 s | 21.34 s | 5.15 s |
| 500 | Connect app | 0.19 s | 4.85 s | 56.77 s | 5.94 s |
| 500 | Standalone | 0.23 s | 5.87 s | 60.19 s | 5.01 s |
| 500 | Desktop | 8.41 s | 8.50 s | 131.74 s | 13.99 s |

Browser timing starts at organization selection. Desktop timing starts at attachment, includes sign-in and measures a paused restart to the list. Desktop compared every row again after restart. Each browser reopened an unvisited issue offline, made a change, restarted offline again and matched the pending action and drive. Both browsers shared a 50 Mbit/s limit on a local PostgreSQL 18 owner. These are single runs on macOS arm64 with Playwright Chromium. For comparable checks, use the [short commands](three-hosts.md#short-checks-during-development) with prepared builds.

- The 64-issue two-browser test took 79.76 s on 1.0.18 with the original sequential harness, 45.48 s on 1.0.18 with the parallel harness, and 34.70 s on 1.0.19. These Vitest durations include signing and cleanup. The 64-issue desktop test took 45.77 s.
- The 500-issue browser test took 98.76 s including signing, both profiles and their restarts. On 1.0.18 those browser copies took about 160 s each before restart. The earlier 500-issue tests ran separately.
- Desktop rechecked all 500 rows after a paused restart. The run took 176.55 s including signing and startup. The earlier 1.0.18 run took 214.57 s. The earlier run used the bundled macOS server and the new run used the source stack. The 1.0.19 result does not measure the native window.
- Two independent desktop upgrade rehearsals passed on the new build. Running the release profiles together and keeping the backup comparisons asynchronous took 106.07 s on the final run. An earlier sequential rehearsal took 204.99 s. A run overlapping a host build and a separate sync suite took 221.59 s. Avoid that overlap when measuring performance.
- A channel regression test delivered 10,000 operations over 100 pages. It used a simulated transport and clock with one held operation. The last acknowledgment advanced only after that operation completed.
- All 65 sync and harness checks across 22 files passed in 143.46 s with two workers. An earlier run reached the 210 s cutoff while competing with a build and desktop tests. Run timing checks separately from builds and other suites.
- The two focused scale commands also passed with four signed issues using the default embedded database. The browser test took 26.88 s and desktop took 25.30 s.

The short checks leave the full 10,000-issue import, production deployment, complete release suite and packaged desktop installers unverified on 1.0.19. A signed 10,000-issue run would need to finish within the new fifteen-minute test budget. The results below describe the previous build and its original timings.

## Previous candidate 1.0.18

All six desktop upgrade fixtures retained their data. The comparison covered 67 categories on two previous releases in three desktop configurations. The three clients recovered the same hosted organization after disconnects and restarts. Both browsers and the desktop replica completed the 10,000-issue check in 54–57 minutes. Other runs took longer. See [release limits](#what-remains-a-release-decision) before rollout.

Local qualification on 27–28 December 2026 (UTC), from `f4bb2b23` plus the three-host changes. The candidate uses Powerhouse `6.3.0-dev.20` with the host compatibility changes. The packaging and upgrade rehearsals use the unpublished version `1.0.18` in isolated build directories. See the [operator guide](three-hosts.md) for installation, version selection and commands to repeat the checks.

The local `issueyard-1.0.18.tgz` has SHA-256 `63cbb4a17c5dd2bce8a092c0e5c2de0d0725725b1c4952819a6a86d2e9ea8f2d`. A separate check read the finished archive, compared all 37 offline assets with the manifest and compared the six bundled runtime patches byte for byte with the host source. Independent clean builds produced byte-identical archives, including the rebuild after the desktop shell fix. The approval check detected a file list change when a large test fixture was present in the build directory. After the test removed its fixture, the original approval matched again and a fresh pack produced the same archive. All 2,957 files matched the SHA-256 values in each Powerhouse approval. The development version in the checkout is unchanged.

The package declares one app, `workspace-app`, for both `powerhouse/reactor-drive` and `powerhouse/document-drive`. Connect loads it through the browser package’s `editors` list. The packaged browser entry for `issueyard/editors` also exports `WorkspaceApp`. The independent host exercised the Package Manager installation. An operator needs to supply the compatible host and registry described in the [installation guide](three-hosts.md#prepare-a-connect-host).

For this run, the local package, its checksum and the evidence files are in `.verify/three-hosts/`. `qualification.json` records the build and test results. The three upgrade files contain counts and digests, with no document contents. `three-client.json` records a separate timed run. `browser-measurements.json` and `desktop-measurements.json` record the scale checks. The evidence directory is outside version control.

## Test coverage

These runs overlap. The general suite includes unit tests also exercised by the desktop suite. Each environment ran against disposable data. The signed upgrade fixtures and the browser tests used separate profiles.

| Run | What passed |
| --- | --- |
| General Vitest run | 4,202 tests in 420 files. The 60 conditional cases were 32 desktop, 19 Connect including scale, eight multi-server and one native PostgreSQL case. The Docker image checks ran separately. |
| [Desktop](../../tests/desktop) | 91 tests on macOS, two Linux-only checks in a Linux container and four released-build checks per desktop configuration. The latter ran against the development stack, the staged server and the server from a macOS app bundle. The two Linux checks covered binding to loopback and startup without a system keychain. |
| [Playwright](../../tests/e2e) | All 60 desktop and 24 Connect tests in Chromium on Linux, including slow cases and the existing screenshot comparisons. The desktop project opened the desktop stack's web interface in Chromium. This run did not exercise a signed installer or native WebView. |
| [Installed package and standalone](../../tests/connect) | All 18 release checks. The [browser measurements](#browser-storage) used a separate signed fixture for each size. |
| [Two desktops and a PostgreSQL owner](../../tests/topology/run.sh) | Six sync and replica tests passed. The two pre-existing [ownership transfer tests](../../tests/topology/move.test.ts) still reported expected failures. They do not count as verified transfers. |
| [Recovery](#recovery-on-the-owner) | Three image checks, 26 deployment rehearsal checks and the separate PostgreSQL 18 fault-injection test. |

The main integration runs used one test worker and longer time limits on the shared machine. The general run used a four-minute default test timeout and five-minute hook timeout. Playwright used a five-minute default test timeout and four hours for the complete project. The screenshot references and per-assertion tolerances are unchanged.

Earlier runs under load hit setup limits for the bridge and GitHub, a batch creation deadline and timing limits for browser navigation, subscriptions and [webhooks](../../tests/api/github-webhooks.test.ts). One webhook reached both organizations after 6.48 seconds, above the 5.5-second test limit. The isolated repeat on this candidate took 2.34 seconds. A later [pairing fixture](../../tests/api/agent-pairing.test.ts) missed its 60-second setup limit, leaving two tests unrun. A fresh full run passed both with the same limit. The webhook case took 2.30 seconds in the final general run. These measurements describe this machine under varying load.

The document-model suite passed 679 tests in 48 files, covering 100% of lines and functions and 98.19% of branches. TypeScript, formatting, link checks and the six host checks passed. All 442 enforced criteria had tests. Two future criteria were pending. Lint reported 435 warnings. None were on new files or added lines.

## What survived an upgrade

The [released desktop test](../../tests/desktop/released-upgrade.test.ts) built each previous release from its tag and lockfile. It seeded separate disposable profiles, opened each again on its original version, and captured that result as the baseline. It compared the new build on the first start and two further starts. It then used the original version to open separate copies of the automatic recovery checkpoint and the independent pre-upgrade snapshot.

| Original desktop | Candidate and two restarts | Automatic rollback | Independent rollback |
| --- | --- | --- | --- |
| v1.0.12 | Matched | Matched | Matched |
| v1.0.17 | Matched | Matched | Matched |

The test also compares the state schemas and action names, scopes and inputs from the actual built packages. All 12 model versions and 206 action definitions matched both releases. The candidate can add a version while keeping every version used in those histories.

The [inventory](../../scripts/desktop-inventory.ts) checks stored records in addition to what the API returns. The fixtures include two active organizations, an inactive membership, a restricted project on its own drive, an unrelated drive and group with another editor, Issue v1 and v2, a signed plan, issue and plan numbers, comments, attachment bytes, identities, grants and protections. The database comparisons include operation history and pending work such as the polling peer, cursor, dead letter, prepared write and push queue. Startup must leave those records intact, including their IDs. A profile that cannot prove its recovery checkpoint retains the previous stores for manual recovery.

After both rollback checks, the test changed one pending entry in the disposable upgraded profile so its operation context could no longer be read. Both versions' profiles started again with the candidate. Its startup preserved the changed entry, the peer, cursors, pending push queue and documents. The two backup copies remained unmodified by this fault.

In all three desktop configurations, for each release, all 67 categories matched at eight points. These covered the original start, the upgrade, two further starts, the untouched automatic checkpoint, a rollback from that checkpoint, repair of an out-of-date permission index in a separate copy and a rollback from the independent copy. Each generated profile had 44 populated categories, including 269 stored operations, 145 snapshots, 23 relationships, four issue numbers, one plan number, 14 grants and an attachment. The second organization had an active invitation. The fixtures also retained an agent call, a completed import reference, a stopped GitHub issue link and an attachment link. The other 23 categories stayed empty. These checks used no real agent pairing, GitHub account or repository. The [test](../../tests/desktop/released-upgrade.test.ts) can [save the counts and digests](three-hosts.md#preserve-existing-desktop-data) for each point.

The [offline checker](../../scripts/check-desktop-backup.mjs) returned 0 for matching backups. To check that it can detect differences, the test changed only the installation claim in a disposable copy. A new valid backup then returned 1 with only `install` changed. After restoring the claim, removing a queued record and creating another valid backup returned 1 with only `sync_dead_letters` changed, from one record to zero. Finally, changing one byte in a file without changing its length after backup returned 2 with `BACKUP_INCOMPLETE`.

The comparison used generated data. No personal or customer profile was opened. Before upgrading a particular installation, [compare offline copies of that profile](three-hosts.md#check-a-desktop-backup-without-starting-a-client). Retain a backup independent of the automatic checkpoint.

On one earlier [agent test](../../tests/desktop/agent-port.test.ts) the desktop process exited during restart after a deliberate port collision. The test runner recorded the exit code but no cause. Five fresh repeats with startup logging and the same ports passed. In a separate run the [backup ordering test](../../tests/desktop/backup.test.js) exceeded its 30-second timeout during concurrent work. Three standalone repeats took 5.2, 6.8 and 6.1 seconds. The complete desktop suite passed on a subsequent run with the original deadlines.

### Distinguishing a stale read index from a permission change

The first run against the staged desktop server found a difference after upgrading v1.0.12. One projected grant and nine document visibility rows appeared. The stored permissions, operation histories and document states matched. The v1.0.17 comparison passed.

A separate v1.0.12 fixture reproduced an incomplete projection. There were 13 permission pairs in the source table and 12 in its index. Two more starts with the old release left the mismatch intact. On a copy of that profile, the candidate rebuilt all 13 pairs. A separate check followed the original drive relationships. The only new visibility rows were for the registered device that already held the missing grant, on that drive and its 11 children. No source permission changed and no visibility row disappeared. These observations concern two different generated profiles.

The [upgrade test](../../tests/desktop/released-upgrade.test.ts) now waits for the old owner to report write access for the registered device on both organizations and the separate restricted drive. It requires the original grant count to match the permission table before taking the comparison snapshot. On an extra copy, the test replaces the device ID only in two derived tables. The counts stay constant and both digests change. After startup it compares all 67 categories with the original, including both derived tables and the unchanged source permissions.

## Desktop installer dependencies

The desktop runner installs its own server dependencies with npm when it stages an installer. Staging without overrides fetched the expected versions from the registry. All seven files changed by the Reactor, Reactor API and Reactor Attachments patches differed from the tested files. The [desktop build](../../scripts/build-desktop.mjs) now gives Powerhouse local tarballs of those three packages. In a fresh stage, all seven files matched. The [regression test](../../scripts/build-desktop.test.js) also rejected a nested registry copy, a modified file and a missing package.

A separate macOS arm64 build used the release workflow's order, a local Node 24.14.0 sidecar and ad hoc signing. The app and disk image built successfully. The app passed `codesign --verify --deep --strict`, and `hdiutil verify` verified the image. The packaged server had the same seven patched files. Its 1,233 files outside `node_modules`, including 1,098 Connect files, matched the staged copies byte for byte.

The [packaged-server rehearsal](three-hosts.md#rehearse-the-macos-bundle) used fresh fixtures and the app's own Node executable to run `ph-run`. Both previous releases passed all eight inventory comparisons. Installation, native window behavior, keychain integration, notarization and the updater still require platform testing.

### Retiring an old desktop service worker

The [update scenario](../../tests/e2e/desktop/updates.e2e.ts) initially left one cache after unregistering the previous worker. In five of 16 repeated cycles, a late write restored `powerhouse.config.json` in the old shell cache. A separate test showed that the old cleanup also deleted an unrelated cache.

The [desktop initialization script](../../hosts/desktop/shell/src/no-service-worker.js) now clears known Connect worker caches and checks once more after the new page loads. It skips cleanup on normal starts. The [two regression tests](../../tests/desktop/no-service-worker.test.js) failed on the earlier script and passed on the new one. All 32 subsequent browser cycles reloaded exactly once and ended with no worker registration, no controller and no remaining worker cache.

A repeat of the original update scenario queried the outgoing page during navigation. The trace showed that Chromium had discarded its execution context. The test now waits for the second page to load before reading its state. The checks still require two page navigations, zero registrations, zero caches and no controlling worker. Five fresh repetitions and the full Linux run passed.

The rebuilt macOS executable contains the updated initialization script byte for byte. The bundled Node executable and all installed module code matched those used for the desktop scale measurements. Of 30,870 file and symlink paths in each server bundle, 30,851 matched directly. The remaining differences were the shell change and its documentation, generated browser filenames and version markers, and npm records for the temporary local archives. The browser tests ran the shell script in Chromium. They did not launch the native WebView.

## Attachment indexing after a plan change

A signed plan could be edited, and an attachment could still be downloaded, while the reference index was stalled. The original Powerhouse reader did not recognize the `@equals` directive on plan author labels. With that reader, the [reference test](../../tests/api/attachments.test.ts) stopped at ordinal 84 with operations through 113 on the owner. The next entry was `INIT_PLAN`. The [model test](../../tests/sync/connect-models.test.ts) also reproduced the schema error. With the compatibility change, the same tests compiled all shipped model actions, downloaded the new attachment and verified that the background index advanced. Plan input validation, signed actions and stored document formats are unchanged.

The upgrade test now includes a signed plan with an author label. On the two original releases the index stayed behind the plan after restart. On the candidate it caught up. A first attempt at recovery rewrote the dispatch timestamp of an existing plan number. That failed the strict stored-record comparison even though the API still returned the correct plan. [Replaying the assignment](../../processors/allocator/store.ts) now keeps the original timestamp and rejects a different plan claiming the same number. Both upgrade and rollback paths retained the entire record.

## What was exercised

All 18 [package and browser checks](../../tests/connect/verify.ts) passed against the release archive and an independent Connect. They used a local registry. The documented `pnpm verify:connect` command repeated all 18 successfully in the second build directory. The Powerhouse approval matched before and after that run. The scale fixture runs separately when a size is supplied. The [package check](../../tests/connect/owner-package.test.ts) resolved the owner entry and verified the page and worker assets. The unmodified host check confirmed that an incompatible host explains the missing features before contacting the owner.

### Interrupted changes and recovery

| Interruption | Observed result |
| --- | --- |
| [A file existed but issue initialization had not finished](../../tests/connect/interrupted-creation.test.ts) | After a cold offline restart, the original document ID, action ID and author survived. The owner accepted one initialization with the expected project and issued number 1. |
| [A required file was absent or returned the wrong bytes](../../tests/connect/package-recovery.test.ts) | The old release remained installed. The browser repaired the evicted file online. The test then upgraded and rolled back with a different unconfirmed title edit at each step. |
| [Navigation cache expired](../../tests/connect/standalone.test.ts) | After removing the seven-day navigation cache and advancing the page clock eight days, both apps reopened offline with a valid 30-day test credential. Standalone still opened authorized restricted issues. Connect opened a previously unvisited issue. |
| [The credential expired while offline](../../tests/connect/credential.test.ts) | Standalone required sign-in and hid the restricted issue. Connect kept the draft and refused to save it. The owner recorded one change after renewal and an explicit save. |
| [A member lost access while an offline edit was pending](../../tests/connect/membership-loss.test.ts) | Connect closed access to the local drive and retained the action under the original identity. Regrant reopened the same link. The test permits a single acceptance of that action or a recoverable refusal. |

The extended upgrade and rollback test passed three consecutive runs. It served the same browser code and model fingerprints under two test versions. With the owner unreachable, it switched versions, restarted offline and verified the selected version, cached assets and original action IDs. After each reconnect the owner's active history included each signed change exactly once under the original author. Reactor can keep a superseded row and replay the same signed action during a reorder. The test checks all signed IDs and uses Reactor's `positionalOperations` to count applications after those rewinds. This covers the package loader and queue across compatible versions. Rollback across a model change needs its own qualification.

The storage tests exercised Chromium and WebKit. Both kept existing PG16 and PG17 files unchanged during store selection, recovered after a deliberately interrupted write, and rejected a store with a missing block. The current worker can open an older version 21 store. A fresh version 22 store requires a compatible worker during rollback. See [browser profiles and rollback](three-hosts.md#existing-browser-profiles-and-host-rollback).

One earlier WebKit sign-in failed when a canceled module preload triggered a reload during navigation to the identity provider. The host now skips that reload during departure. A [controlled reproduction](../../tests/connect/standalone.test.ts) failed before the fix and passed afterward. All ten WebKit handoffs with a canceled preload completed on the new build. The additional WebKit standalone check disconnected the local servers to exercise offline reopening. A separate run reached the account retry prompt. The complete multi-client suite used Chromium.

### Sync, isolation and owner services

On an earlier build, two desktop reads missed the 60-second test deadline for an offline creation after the owner had assigned a number and standalone showed the issue. Four diagnostic runs then delivered 148 issues within the deadline. Another build passed a 100-creation run and ten fresh three-client runs of three creations each. Those runs provide earlier comparisons. They do not establish an upper bound or explain every delayed delivery.

We also reproduced a stale browser list after a disconnection. The index could change after the initial query and before its subscription connected. The [owner feed](../../subgraphs/issueyard/index.ts) now confirms the authorized scope at subscription and the [browser](../../ui/lib/index-api.ts) refreshes that list. A repeat that deliberately delayed subscription observed the new row. Existing desktop subscriptions keep their original behavior.

In one rerun, the subscription test sampled the feed between creation and number assignment. The [test](../../tests/api/index-changes.test.ts) now waits for the new issue ID and number before comparing the exact cursor. Ten independent runs passed with this change.

The release archive passed the [documented command](three-hosts.md#produce-and-qualify-a-release) with 100 offline creations. A separate timed run used another 100 cycles. The median desktop read took 2.55 seconds after reconnection, the 95th percentile took 6.22 seconds and the longest took 7.69 seconds. These times include waiting for owner numbering and checking both browsers before the desktop read.

The tests checked the issue titles, numbers, parent drives and creation and numbering action IDs on all three clients after a desktop restart. The other organization's issue history stayed unchanged.

Two earlier Connect sessions failed to load a host component while navigating to setup or opening a second tab. Later diagnostics passed 12 online and 12 offline switches, then 72 separate second tabs. The original intermittent errors did not reproduce reliably.

The loader retries a same-origin module fetch once before mounting. A [controlled outage](../../tests/connect/package-recovery.test.ts) also failed the retry. The browser offered **Reload**. After restoring the original bytes the link reopened offline with its signed edit intact. Both edits in the upgrade and rollback sequence reached the owner exactly once.

- The [three-client test](../../tests/connect/round-trip.test.ts) used a non-admin member, separate browser profiles and a desktop stack. It exercised edits in each direction, disconnects, queued changes and a second organization. An offline title change survived a reload while another user session edited the same field in standalone. After reconnection all clients displayed the later title and retained the same six distinct signed title actions, including the earlier one. The [drive checks](../../tests/sync/workspace-isolation.test.ts) use identical issue keys in independent organizations. A list preview is insufficient evidence of a working replica.
- The [standalone test](../../tests/connect/standalone.test.ts) restarted the owner and recovered data in a fresh browser. The [installed app test](../../tests/connect/package-install.test.ts) reopened twice with the network unavailable. The test created an issue, changed an existing issue’s status on the board and edited a plan through revision 2. The owner received the changes after reconnect. A change saved only in a browser remains at risk if the user deletes that browser's storage before the owner acknowledges it.
- The [account isolation test](../../tests/connect/profile-isolation.test.ts) removed the preference for the first browser account while leaving its database intact. An earlier build lost track of the original drive. Connect now also records the association in IndexedDB. The second account could not read the first account's documents. When the original user returned, their offline edit reached the owner exactly once under their own address.
- The [owner selection test](../../tests/connect/owner-selection.test.ts) exercised two owners with the same workspace slug and issue key. After a browser restart and a queued edit, only the selected organization's history changed. The [pending detail test](../../tests/connect/pending-detail.test.ts) delayed document sync after the list arrived. A panel and a direct link both waited for the correct local document to become editable. A missing key still gave a missing issue.
- The [package removal test](../../tests/connect/package-removal.test.ts) kept a pending edit through removal and reinstallation. A fresh standalone profile could still open the original issue on the owner. The owner history gained exactly one title change after the original browser reconnected.
- The [multi-server tests](../../tests/topology/replica.test.ts) ran a hosted Switchboard and two desktop stacks. A disconnected issue initially had no permanent number. A desktop replica served its own index without signing owner operations. An [attachment uploaded on a replica](../../tests/topology/replica-attachments.test.ts) could be downloaded from both the owner and the other desktop.
- The [owner API outage test](../../tests/connect/owner-availability.test.ts) denied access from the Connect origin to the Issueyard API while keeping the Reactor endpoint online. The editor reported the failure and disabled owner-only actions. A new issue arrived through Reactor, remained accessible locally and the owner controls recovered after retry.
- The [owner jobs test](../../tests/connect/owner-jobs.test.ts) exercised a scheduled archive and duplicate deliveries of a simulated GitHub event while the clients were closed. The test aged the closed status row by 35 days. All three clients observed one effect from each job when they returned.

### Incomplete organization lists

The [three-organization fixture](../../tests/api/workspace-creation.test.ts) used a Switchboard with three signed workspaces and varied the data visible to a read. A missing link left two choices. A shared root or an extra parent left only the unaffected drive. A stale workspace and drive pair returned `UNKNOWN`. Restoring all reads made the original choices available again. All six operation histories for the drives and workspaces matched their initial contents.

Before the fix, one unavailable role roster interrupted the whole list. An unreadable reverse link on North also hid South and West. The [owner](../../subgraphs/issueyard/members.ts) now isolates an incomplete membership. When the reverse lookup cannot finish, the [drive check](../../subgraphs/issueyard/drive-graph.ts) reads the selected drive’s complete list of child relationships. Only a confirmed removal or deletion can retire a membership. A suite process launched before this fix reported an empty result on the new link-loss assertion. Five fresh instances of the three-organization test and a fresh full run passed.

Two [startup checks](../../ui/lib/start/memberships.test.ts) also reproduced a lost reminder for an accepted invitation. The first owner listing was empty in one case. In the other, the session ended during registration. The pending owner survives both interruptions and the next start registers the organization exactly once.

### Recovery on the owner

The [image checks](../../tests/topology/images.test.ts) passed on the three built targets. The desktop, hosted Switchboard and Connect used matching Reactor settings. Standalone received the host configuration and desktop retained its own startup. Switchboard started on a read-only filesystem as a non-root user. A separate comparison extracted the files from the built images. All 2,954 installed owner files matched the archive. All 57 files under the standalone site’s `/dist/` path matched their archive counterparts. This includes the 35 offline manifest entries under `browser/`. The full package also includes `powerhouse.manifest.json` and `style.css`.

The [deployment rehearsal](../../deploy/rehearsal/README.md) passed 12 [deployment checks](../../tests/staging/deployment.staging.test.ts), 12 [monitoring checks](../../tests/staging/monitoring.staging.test.ts) and two [restore drills](../../tests/staging/backup.staging.test.ts) behind Caddy with TLS, PostgreSQL 16, a test identity provider and S3Mock. On an earlier run a cold Docker invocation timed out on the first image check. The first rehearsal also hit a reset on Docker's local HTTPS port before the restore test could start. Repeating the image check and recreating the isolated services resolved both without changing the assertions.

1. With the original owner key, the snapshot had one issue. The test removed the stored attachment object and recovered the original bytes from the backup. After reconnection, a client supplied 25 newer issues. The index matched all 26 IDs and titles. Its keys covered DR-1 through DR-26, and the original issue kept DR-1.
2. With a replacement key, a new issue remained unnumbered until the organization owner confirmed the key. After confirmation the index accounted for all 27 issues and keys. The test compared the attachment again and checked the processors.

The [backup fault tests](../../deploy/backup/snapshot.test.ts) also exercise failed snapshots and interrupted restores using separate target databases.

## Desktop performance

The [server suite](../../tests/perf/server) passed all 15 tests and met all 14 timing targets. At 10,000 issues, the 95th percentile was 22.3 ms for the first page of All issues and 28.2 ms for full-text search. The 2,000-issue project board query took 16.4 ms at the 95th percentile.

The [UI suite](../../tests/perf/ui) ran on v1.0.17 and the candidate in succession, with one earlier large sync test still running. Each build met all eight targets on the first attempt. Both showed a 16.8 ms longest frame while scrolling through the 1,500-card Done column, with at most 19 cards mounted. First board cards appeared after 86 ms on v1.0.17 and 90 ms on the candidate. An earlier comparison during heavy concurrent sync missed the 32 ms scroll target on both builds. These observations vary with machine load.

### Desktop replica scale

The [desktop scale run](../../tests/connect/scale.test.ts) used the bundled macOS server, its Node executable and a Chromium window. Its clock starts at attach and includes sign-in. The browser tests below start from an already signed-in account. All three sizes used a fresh PostgreSQL 18 owner with a 50 Mbit/s limit on its HTTP responses. The desktop check waited for the complete index and all numbers, paused sync, restarted and compared every issue again. Owner MB measures data transferred, including the initial import.

| Issues | First list | Editable | Verified all | Restart to list | Owner MB | Index rows on restart |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 500 | 10.63 s | 10.70 s | 2 min 40 s | 14.85 s | 26.1 | 500 |
| 2,000 | 10.96 s | 11.05 s | 11 min 3 s | 36.80 s | 104.0 | 2,000 |
| 10,000 | 5.16 s | 8.49 s | 53 min 40 s | 2 min 49 s | 518.2 | 10,000 |

A second build with the statistics refresh verified all 10,000 records after restart. Its full import took 72 min 18 s. A diagnostic build from before the refresh reported 8,601 indexed issues at 9 h 10 min. We stopped the older comparison and removed its disposable stores. That checkpoint is only a progress reading. The candidate results above require full comparison with the owner and a restart with the channel paused. Machine load and sync order varied between runs.

The resource samples below were taken during import. The row count is the most recent progress report before each sample. The desktop window visited a blank page while the server finished importing. RSS is resident memory at that instant, summed across the browser processes for the window. File sizes are logical bytes in the separate data directories, including database files. All sizes use decimal MB. The browser origin storage target applies to the standalone and installed browsers.

| Issues | Last reported rows | Server RSS | Window RSS | Server files | Browser files |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 500 | 500 | 795.6 | 819.0 | 225.2 | 25.8 |
| 2,000 | 1,526 | 1030.5 | 677.7 | 944.9 | 25.6 |
| 10,000 | 9,740 | 1588.7 | 677.9 | 2684.1 | 25.6 |

### Keeping the sync query responsive

The bundled PGlite database has no background job to update planner statistics. On a disposable copy taken during a 10,000-issue import, a single 501-row outbox page took 24.53 seconds. Updating the join and filter statistics took 150 ms. The same page took 101 ms afterward. All 501 returned rows and all 119,577 stored operation, membership and cursor rows had matching digests before and after two refreshes.

The [desktop replica](../../hosts/desktop/plugins/replica-sync.js) refreshes these columns on first use and during large imports. A read-only inspection of another disposable copy confirmed that the macOS app updated the nine intended columns. The [shutdown test](../../tests/desktop/replica-statistics.test.js) covers a failed refresh during shutdown. The browser worker performs similar maintenance on compatible stores. Neither operation changes document models, signed operations or sync cursors.

## First offline write on a long drive

On an earlier build with a copy of a 10,000-issue test profile, editing a title survived a restart. Creating an issue made Connect report that its worker had stopped responding. After reopening offline, **Resume** recovered the original draft. Another restart confirmed the same issue ID, one initialization action and one parent drive.

A worker trace showed Reactor replaying the drive's document history on the first link addition. That history held 18,542 operations, including 5,005 rewinds as peers reordered concurrent links. The Reactor patch still runs the drive reducer on each accepted link. It keeps the effective history separately to avoid replaying the whole prefix on each rewind. Only contiguous, accepted additions on a v1 drive after its creation qualify. Mixed histories still use the ordinary path and may be slower.

Replaying that same captured history in Node took 166.633 seconds with the earlier implementation and 0.116 seconds with this change. The serialized results matched byte for byte, with 10,015 effective links. These timings exclude storage reads, network transfer and UI work. A further 181 comparisons covered partial reads, reordered links and fallback cases. The [regression test](../../tests/sync/workspace-isolation.test.ts) compares a nested series of rewinds with ordinary replay and checks that the input rows stay intact.

## Browser storage

The [scale test](../../tests/connect/scale.test.ts) checks every signed issue against the owner and reopens a previously unvisited issue after a browser restart with the network blocked. Timings start when the signed-in user selects the organization. The first page can come from the authorized owner index. Editing waits for the selected document to arrive. The offline timing includes status filtering and opening the issue. The storage reading covers the entire origin, including the cached shell, at the larger of the two samples. See [Q25](../spikes/q25/README.md) for the measurement method.

| Issues | Browser | First list | Editable selection | Verified all issues | Offline reopen | Offline write | Origin storage |
| ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 500 | Connect app | 0.17 s | 3.59 s | 2 min 40 s | 8.42 s | 2.07 s | 96.9 MB |
| 500 | Standalone | 0.23 s | 6.06 s | 2 min 42 s | 10.02 s | 0.40 s | 109.2 MB |
| 2,000 | Connect app | 0.16 s | 4.51 s | 11 min 02 s | 6.92 s | 2.39 s | 158.0 MB |
| 2,000 | Standalone | 0.22 s | 8 min 34 s | 10 min 56 s | 12.77 s | 0.24 s | 173.8 MB |
| 10,000 | Connect app | 0.16 s | 13.81 s | 56 min 24 s | 33.74 s | 5.48 s | 471.2 MB |
| 10,000 | Standalone | 0.23 s | 8.28 s | 56 min 57 s | 26.70 s | 0.65 s | 440.5 MB |

Timings include the active browser session and exclude workspace seeding. PostgreSQL 18 ran in a disposable local cluster. The fixture limited owner HTTP responses to 50 Mbit/s. The 500-issue clients ran separately. At larger sizes they shared the limit. Other tests and builds were active on the same machine. Each entry represents one run on this candidate. Another build using the same browser storage implementation took 93 min 20 s in Connect and 92 min 57 s in standalone for the full 10,000-issue copy. The highest origin reading across both builds was 481.8 MB.

The 2,000-issue organization has one project and six statuses, with 1,500 issues marked Done. List order can differ from local sync order. A first selected issue near the end of the sync queue takes longer to become editable. The offline write creates an issue in Connect and changes an existing title in standalone. Each browser restarts offline a second time and verifies the title, original action ID and sole parent drive. The selection in the 2,000-issue standalone run waited 8 min 34 s for its document. The [pending detail check](../../tests/connect/pending-detail.test.ts) verifies that a synced index row cannot enable editing until the local document arrives. Both 10,000-issue browsers met the first-list and storage targets. A first list can appear long before the full offline copy is ready.

Memory readings are in decimal MB. Each pair shows the end of verification followed by the offline restart. These are separate Chromium readings and do not measure peak process memory. The last column counts one-MiB recovery log files.

| Issues | Browser | Page heap | Worker heap | Worker buffers and strings | Recovery log files |
| ---: | --- | ---: | ---: | ---: | ---: |
| 500 | Connect app | 46.0 / 25.3 | 35.2 / 88.7 | 119.8 / 121.9 | 34 / 34 |
| 500 | Standalone | 58.5 / 30.0 | 69.4 / 66.3 | 132.3 / 129.4 | 44 / 44 |
| 2,000 | Connect app | 82.2 / 41.1 | 85.3 / 79.0 | 274.8 / 265.4 | 44 / 44 |
| 2,000 | Standalone | 88.8 / 63.6 | 75.7 / 131.6 | 270.0 / 272.6 | 44 / 44 |
| 10,000 | Connect app | 460.6 / 121.1 | 167.6 / 64.0 | 1044.3 / 958.5 | 47 / 47 |
| 10,000 | Standalone | 463.4 / 143.6 | 197.0 / 128.8 | 1040.5 / 968.8 | 47 / 47 |

One earlier run with 2,000 issues retained 218 one-MiB PostgreSQL recovery log files in the installed browser. On a disposable copy, storing just those files in Chromium's IndexedDB used 72 MB. In a separate 144,000-row experiment, PostgreSQL used 43 log files with periodic checkpoints and 249 without. In both runs the row count and contents matched after reopening. The worker now requests checkpoints through Reactor's SQL queue and lets PostgreSQL reuse its own log files.

## What remains a release decision

The rehearsal used a local Renown double and S3Mock. Repeat the release checks with the intended domains, browser policies, registry, real identities and object storage. Test the native installers and signed-in upgrade on each shipping operating system. A dedicated owner is the tested deployment. A shared Switchboard with unrelated tenants needs its own coexistence tests.

Linking an organization reuses its existing owner and never cuts over ownership. An existing solo desktop organization remains on that desktop. Keep [ownership transfer](../three-hosts.md#separate-ownership-transfer-milestone) separate until its end-to-end acceptance tests can prove complete transfer of histories, private rows, attachments and authority. Do not expose a loopback port to share a local profile.
