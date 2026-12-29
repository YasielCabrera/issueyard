# Run one Issueyard organization on desktop, standalone and Connect

An organization is an existing `issueyard/workspace` document in one primary drive. Its workspace ID, drive ID and signed history stay the same on every client. The Switchboard that owns that drive assigns numbers, stores shared data, checks membership and runs integrations. The account home keeps the user's organization list and can be on a different Switchboard.

| Where you work | Where the data lives | How to add another organization |
| --- | --- | --- |
| Desktop | The existing local Switchboard for local organizations. For a hosted organization it also keeps a local replica. | Use the organization switcher. |
| Standalone cloud | The owner Switchboard and an offline browser copy for the signed-in user. | Use the organization switcher. |
| Installed Connect app | The owner Switchboard and an offline copy in Connect's browser Reactor. | Use Connect’s own **Add Drive** with the drive address. Install the package once. |

Each client sends signed operations through Reactor. Changing which drive is open never transfers ownership. Two organizations named Sales, each with an issue named APP-1, still have independent IDs and histories. A legacy link that matches several drives prompts for a choice.

## Open an organization

1. On the client that already has the hosted organization, open **Settings → General → Sync on another device** and select **Copy address**. The same Renown account needs access to the organization on both clients.
2. **Desktop to Connect** — In Connect, install **Issueyard** once under **Settings → Packages → Available**. Sign in from Connect’s account button. Select **+**, then **Add Drive**, paste the address and add the drive. Open its icon. The first drive from a server asks for **Approve connection**. Compare the address with the one you copied. A server with a configured or remembered key opens straight away.
3. **Connect to desktop or standalone** — Open the workspace switcher at the top left. If the organization is already listed, select it. Otherwise choose **Join workspace** or open `/w/join`, paste the address and select **Find workspaces**. Approve the server if asked. **Cancel** returns to the form without sending your sign-in to that server.
4. **Sign in before adding a drive.** Connect asks the server for the drive as you paste the address. The server answers a signed-out person, or an account without access, as if the drive does not exist, and Connect shows an HTTP 404.
5. **Create an organization from Connect** — Select **+**, then **Create Drive** with the **Issueyard** app. The empty drive offers to open or create a workspace on a server. The organization gets a drive of its own, so you can delete the empty one. If setup is interrupted, find the organizations again and check the list before retrying. The account home stays in place.
6. Check the organization name, drive and project before editing. The installed editor is scoped to its primary drive. Open standalone or desktop for restricted projects. They keep their own protected drives. A generic empty Connect drive has no Issueyard owner or rosters and is left untouched.

**How approval works.** Renown signs you in. Connect sends your sign-in to the address you paste in Add Drive, as it does for a drive of any package. Paste only addresses you trust. Issueyard then checks the server separately and, once you approve it, syncs the drive only with that server. On first use, approving the exact HTTPS address trusts the public identity it presents. If you need independent confirmation, obtain the expected public key from the operator and choose **Check the server’s key (advanced)** in Join workspace, or compare it under **Server details** on the approval screen. A mismatched configured or saved key blocks the connection. Keep the existing copy and contact the operator if that happens. Never enter a wallet secret.

**If an organization is missing**, check the account and owner address, then select **Find workspaces** again once the owner has finished syncing. The owner skips organizations whose drive links or rosters it cannot confirm. Other organizations remain available. If an invitation succeeded but the home was unavailable, reopen the original desktop or standalone profile with the same account. It will retry registration at startup. Keep the original drive and avoid creating a replacement.

## Workspace and drive icon

Desktop, standalone and the installed app use the same Issueyard workspace. Home opens the last project or My issues. Inbox, All issues, project boards, search, issue details, comments, plans, initiatives and dashboards use the same screens and commands. Connect keeps its own outer navigation. Inside the workspace, the organization row links to Home. To change organizations, select a different drive in Connect.

New Issueyard drives use the Issueyard mark. To use an organization logo, open **Settings → General** and upload the logo. After the owner receives the change, it updates that drive’s icon in Connect. Removing the logo restores the mark. A text or emoji icon does not replace the drive image. The organization tile uses the local copy, so it can update while offline. The Connect rail catches up after sync. An older drive with an empty icon gets its initial image when the installed app first reaches its owner. Starting desktop alone leaves its history intact.

The installed app stores personal view preferences in this browser, separately for each account, owner, organization and drive. Use standalone or desktop for account-wide settings and restricted projects. Device management and native backup stay on desktop. The owner’s Switchboard runs integrations even while clients are closed.

**Keep local-only organizations on desktop.** Use the same owner and drive on every client that needs to sync. Creating a second organization with the same name creates a separate history. The existing desktop **Move** flow changes which server owns the organization. Its [transfer and cancellation checks](../../tests/topology/move.test.ts) still have expected failures. Keep it out of this rollout. Opening or joining a hosted drive does not invoke it.

## Work offline and reconnect

- Open the organization online at least once. Wait for the app files and the desired documents to finish downloading. An owner preview is read-only. Open the cloud icon in the header. **App files available offline** confirms the executable files. Documents and attachments have separate availability checks.
- If an issue appears in the online list before its document arrives, standalone shows **Syncing** with its key. Keep the page open. Editing becomes available when the local copy arrives. During the first sync the order of the list can differ from the order in which documents arrive.
- In the installed editor, **Can’t reach the server** means membership and server commands could not be confirmed. The Reactor connection may still be moving documents. Check the server’s address, sign-in and the operator's allowed origins, then choose **Retry connection**. Keep the existing drive and browser storage.
- Keep the same origin, browser profile and signed-in account. If offered, request persistent storage. A user or browser can still remove local data. The owner can recover acknowledged history onto a fresh device. It cannot recover unsent edits from a deleted profile.
- If Connect shows **Connect could not start**, restore access to the matching app files and select **Reload**. Use the same browser profile so pending changes can resume.
- Check the credential expiry before a long offline period. The app can reopen from its saved files after the navigation cache has expired. A credential that has expired still requires a connection to sign in again. Reuse the original account and profile.
- Offline boards and lists use previously synced issue documents. The search field matches issue keys, project names, titles and descriptions. A missing result may still be on the owner. Reconnect to complete the copy.
- If the editor shows **Unsent drafts from an earlier version**, copy any text you need into the current form before discarding a draft. The app keeps the original draft until you explicitly discard it.
- With a valid credential, open previously synced documents, create issues, edit titles and statuses or comment offline. Keep the profile until pending changes have been confirmed. A provisional issue keeps its document ID when the owner assigns its final number. The header says how many changes have not synced when you are offline or a change has waited ten seconds. Resume an interrupted creation with **Resume** to reuse its original ID. **Discard** deletes its text after you confirm.
- Text in the comment box is a draft. In either browser app, reopen the same issue with the same account after an interruption. If the comment already appears in the thread, its saved ID lets the editor clear that specific draft. Otherwise review the draft and submit it when ready. Retrying without changing the text or its visibility reuses its ID. If the editor warns that text is only in this tab, copy it before leaving.
- Reconnect to the same owner. A local save and a confirmed change are distinct. Keep a refused draft for reconciliation. Renew an expired credential with the original account. A different account cannot resume the previous user's queue.
- Do not uninstall, clear site data, change the host origin or rotate the owner's identity while edits are pending. If an owner is unreachable or its key changes, preserve the local replica and investigate with the operator. Creating a new organization will give it a different history.

## Install a dedicated owner

Use the [hosted deployment instructions](../specs/15-deployment-and-operations.md#run-your-own-home) with [the Compose file](../../deploy/compose.yaml) and [the environment example](../../deploy/.env.example). The supported starting point is a dedicated Issueyard Switchboard. An unrelated application's multi-tenant Switchboard requires its own integration and isolation rehearsal.

1. Configure TLS, persistent Postgres for both stores, the data volume, bot identity, authorized administrators, attachment storage and separate backup storage. Keep account and document permission checks enabled. Do not set `ISSUEYARD_DEV` on a hosted deployment.
2. Set `PUBLIC_URL` and `PH_SWITCHBOARD_PUBLIC_URL` to the public Switchboard origin. Set `ISSUEYARD_CONNECT_URL` to the standalone site's origin. Include both the standalone and external Connect origins in `ISSUEYARD_ALLOWED_ORIGINS`. Keep the host's public identity, token and privacy secrets backed up.
3. Use the same Renown endpoints, network, chain and protocol settings on the owner and Connect. Verify the app key with the operator. Set `ISSUEYARD_HOME_APP_KEY` to pin it for standalone. Compose serves `/home.json` on the standalone origin with `homeUrl` and the configured key. The client reads it before onboarding. Keep the established account home when one exists.
4. Start the service with the configured public URL, verify `/ready`, create a disposable organization and try it from a second browser. Confirm a new issue and its number survive a restart. Test [backup and recovery](../../deploy/backup/README.md) before inviting users.

For an operator integrating the npm archive, `issueyard/hosts/switchboard` exports the server composition and resolves its plugins from the same package. Use the matching pinned Powerhouse packages and the protocol, environment, migrations and storage of the reference deployment. Check both `ph-cli host check switchboard` and a real startup. Installing the browser editor alone does not provision these services.


## Prepare a Connect host

The browser package works in an unmodified Connect on Powerhouse `6.3.18`. Our own hosts carry two small patches to Powerhouse. The [patch notes](../../patches/README.md) say what each one prevents. Before you run the packaged server on another Switchboard, apply the `reactor-api` patch to it.

These limits come from Connect. Issueyard doesn't work around them:

- **A second tab stays blocked** with "Waiting for another Connect tab" until the first one closes. Our own cloud build has the fix.
- **An added drive appears after a reload** when the account is a member and not the owner.
- **An offline reload needs an address the browser has opened online.** A link followed only inside Connect doesn't count. Open the drive's address once while online.
- **Two drives with the same name from different servers share one address.** Connect opens only one of them. Rename one.
- **Accounts on one browser share a store.** A second account sees "Loading editor" on a drive it can't read, and no content. Use a separate browser profile for each person.

1. Keep the host's own interface and package list. Enable external packages and offline operation. Use the persistent worker backend and the same four protocol flags as [the reference config](../../powerhouse.config.json), with `createSignaturePolicy` set to `v2-required` and `unsupportedStoredDocuments` set to `refuse`. Use a secure browser context with service workers, Cache Storage, Web Locks and persistent browser storage. A private window may discard the copy on exit.
2. Configure the host's registry, worker, content policy, server routes and origin permissions. If the registry or CDN is on another origin, allow that exact origin in the host's script and connection policies and enable cross-origin requests for the public package files. A relative path such as `/registry` cannot authorize an external script origin. Serve the registry's versioned CDN files at their original paths, including `offline-assets.json`, the published manifest and both browser entries. Serve the SPA shell for direct navigation to `/d/<drive-id>`. An operator can supply a trusted `/home.json` with the public Switchboard origin and key. Users can also pair explicitly.
3. Keep exact published versions immutable and available while any client is using them. Retain the last qualified host and archive. A compatible external Connect can install or upgrade Issueyard through **Settings → Packages**. The standalone build keeps external package installation disabled.
4. To roll back a compatible browser release, retain the profile and sign in with its original account. Confirm that the older editor and worker support every stored model and pending action. Reinstall the exact previously qualified version through **Settings → Packages**, reload and check offline files, issue history and owner receipts before retiring the other release. Keep the owner and databases in place. A package rollback cannot make old code understand a newer model.
5. Use [the independent host fixture](../../tests/connect/build-host.ts) as a minimal example of the host settings. It builds a generic Connect with no local Issueyard editor. It uses stock Powerhouse packages.

### Existing browser profiles and host rollback

Connect keeps the package files in the browser's cache and the organization's data in IndexedDB. Clearing site data removes both and destroys edits that have yet to reach the owner. Keep the original profile while you recover.

Unpublished test builds of Issueyard's own Connect, made before the move to 6.3.18, stored new browser profiles in a different format. The stock worker can't open those. Check that their edits reached the owner, then use a fresh profile. No published release wrote that format.

A package rollback keeps the browser store. Close older tabs before you switch host builds. A fresh browser can then verify each organization on its own.

## Produce and qualify a release

See the [verification record](three-hosts-verification.md) for the tested versions, fixtures and remaining release checks.

Use the pinned CLI from this checkout, a clean build directory and the release version selected by the operator. The repository's development version can differ from the latest installer. Do not reuse an already published version. Run `node scripts/stamp-version.ts X.Y.Z` in the release checkout to set both the package and client versions. Resolve directory symlinks before building so that declaration maps use checkout-relative paths.

```sh
cd -P .
pnpm install --frozen-lockfile
pnpm run tsc
pnpm lint
pnpm exec ph-cli run connect build
pnpm run build:release
artifacts="$(mktemp -d)"
npm pack --ignore-scripts --pack-destination "$artifacts"
pnpm exec ph-cli model check --prepack
```

Keep the packed archive outside the checkout so the approval check sees the same build inputs. The Connect build runs first because it replaces `dist/`. The release build adds the historical Issue and Account models, worker entry and integrity manifest **before** Powerhouse installs and validates the packed files. For development, use `pnpm run build` after the Connect build. A bare CLI build omits the package preparation step.

### Short checks during development

Use Playwright Chromium and the same pinned dependencies as the release build. Run one timing or upgrade job at a time. A cold run prepares the app and independent Connect. Focused runs reuse only the independent shell after checking its inputs and file digests. The local registry, signed records, owner, browser profiles and desktop data are fresh each time.

| Command | What it checks |
| --- | --- |
| `pnpm exec vitest run tests/sync/poll-page.test.ts tests/sync/first-sync.test.ts tests/connect/scale-budget.test.ts tests/connect/host-cache.test.ts` | Page contents, lost responses, a cut queue, stall detection and build cache integrity. |
| `pnpm verify:connect:quick` | Install from the registry fixture, join the same drive on all three clients, edit offline, reconnect, compare signed actions and check the unrelated organization. |
| `pnpm verify:connect:scale` | Sign 64 issues on one owner. Check both browser copies, restart offline, edit locally, restart again and check the queued actions. |
| `ISSUEYARD_DESKTOP_SCALE=1 pnpm verify:connect:scale` | Check every desktop row and number, pause sync, restart and compare the complete index again. Uses ports 18987 and 18988. |

Set `ISSUEYARD_CONNECT_ARCHIVE` to an absolute archive path to exercise that build. For a native PostgreSQL owner in the scale test, set `ISSUEYARD_PG_BIN` to the directory containing `initdb`, `pg_ctl`, `createdb` and `psql`. The test creates a private cluster and socket. For a built desktop server set `ISSUEYARD_RELEASE_FIXTURES` to the upgrade fixture directory with a prepared `candidate`.

Use `ISSUEYARD_CONNECT_SCALE=500 pnpm verify:connect:scale` for a larger signed fixture. The two browser profiles share one 50 Mbit/s limit, so the shared transfer counters overlap. Desktop uses the same rate in a separate run. Signing, import, comparisons and restart share a single budget of three minutes up to 100 issues, eight minutes through 500 and fifteen minutes through 10,000. A pending count that stops improving for a minute fails the test. Cold builds and cleanup are timed separately. A timeout means the size failed qualification. Do not infer large-workspace readiness from the small fixture.

### Release checks

- Run `ISSUEYARD_CONNECT_ARCHIVE=/absolute/path/to/the.tgz pnpm verify:connect` for the full package suite. It builds fresh compatible and stock hosts and runs up to two independent files at a time. Adding a timed fixture or extended run serializes the files. Use the focused commands above when measuring one scenario.
- Run `ISSUEYARD_CONNECT_SOAK=1 pnpm verify:connect:quick` for 100 consecutive offline creations. The [three-client test](../../tests/connect/round-trip.test.ts) normally creates three. It compares the owner-assigned numbers, signers, action IDs, drive relationships and the other organization's history through reconnects and a restart.
- Build desktop installers using the [desktop release steps](release.md#build-without-publishing). The final script supplies the patched server dependency to the desktop runner and checks the resulting files.
- Run the regular, desktop, Playwright and [topology](../../tests/topology/run.sh) suites. Run the [deployment rehearsal](../../deploy/rehearsal/README.md) in an isolated environment. Its cleanup removes the rehearsal's volumes.
- Before publishing, repeat with real staging identities, production-equivalent database and object storage, the intended TLS domains, registry, external integrations and monitoring. Verify unrelated applications and the deployment's policy for trusted packages. Confirm control of the registry name `issueyard`. A change of package name also needs matching loader, cache and export changes.
- When publication is authorized, the operator uses `pnpm exec ph-cli publish --require-approval` against the intended Powerhouse registry from the same clean release directory. If any source or packed file changed, rerun the release build and qualify the resulting archive. No registry publication is part of the local checks.

## Preserve existing desktop data

Keep a verified off-device backup and the previous installer. On a version upgrade the desktop also creates a full format-1 recovery point in `issueyard-recovery` beside the profile's `.ph`. The previous runner's temporary rollback directory still has its existing lifecycle. The recovery point includes both stores, attachment files and the existing identity and install records. It survives subsequent starts. The desktop keeps the recovery points of the last two upgrades and removes older ones that it made. A backup you put in that folder stays. If the disk has no room for the recovery point, the desktop logs `upgrade_checkpoint_skipped`, keeps only the temporary copy of the stores and starts. Keep OS-backed credentials and the desktop webview profile available separately. New backup records include file digests. Existing format-1 backups remain readable.

The next successful start rechecks the recovery files before retiring the runner's temporary copy. If a checkpoint was moved or damaged, or an earlier installer left its own clean stores after an interrupted upgrade, look for a `previous-*` folder under `issueyard-recovery`. It contains raw rollback files. Keep that folder, the full backup and the current profile together. Only a full backup with `backup.json` is suitable for the restore dialog. Allow space for both copies during an upgrade. Keep the directory private because the full backup contains the installation identity.

No automatic split, merge, reparenting, account reset or new owner is required. If more than one workspace is found on one drive, a workspace belongs to several drives or an index and its relationships disagree, keep the original data and resolve the ambiguous graph on a copy. Never discard a second drive because it has the same name, slug or issue key. A temporary lookup failure leaves the local membership in place.

The two upgrade fixtures run concurrently on separate port pairs, 18973–18974 and 18975–18976. Each profile completes its checks in order.

For an upgrade rehearsal, build disposable source trees from tags `v1.0.12` and `v1.0.17` plus a newer `candidate` beneath one fixture directory. Stamp each with its actual version, install its own locked dependencies and run `node tests/desktop/stack.ts --build-only` in each. Run the [upgrade test](../../tests/desktop/released-upgrade.test.ts) from the new source. It creates its own profiles, checks repeated startups and opens separate copies with each previous release.

```sh
ISSUEYARD_RELEASE_FIXTURES=/absolute/fixture/directory \
  pnpm exec vitest run --no-file-parallelism tests/desktop/released-upgrade.test.ts
```

To retain the results, set `ISSUEYARD_RELEASE_REPORT_DIR` to an existing empty directory. Each passing profile writes a separate JSON file. Compare the counts and SHA-256 digests under `stages.original` with `upgrade`, `restart1`, `restart2`, `checkpoint`, `checkpointRollback`, `repairedPermissions` and `independentRollback` in the same file. Each fixture has its own generated keys, document IDs and timestamps. The test refuses to overwrite previous reports.

If an upgrade fails, stop the affected instance and preserve the current profile, unsent changes and verification logs. Restore a separate copy of the pre-upgrade checkpoint with the matching release in isolation. Compare document IDs, states, operation history, drive relationships, account memberships and attachment digests before reconnecting. Never run two restored writers for the same identity against a live owner. Follow the [host recovery guide](../../deploy/backup/README.md) for server failure. Promoting an existing solo organization to a different owner is a [separate operation](../three-hosts.md#separate-ownership-transfer-milestone) with its own drain, backup, verification and handover steps.

### Rehearse the macOS bundle

After a [local desktop build](release.md#build-without-publishing), repeat the upgrade rehearsal with the packaged server. Set `previous` to the directory containing the two built releases. Run this in the checkout used to build the app. The launcher adapts the test's command name to the packaged `ph-run`. It writes only to a new fixture directory. The test uses the bundled Node executable without opening the desktop window.

```sh
(
  set -eu
  previous=/absolute/fixture/directory
  app="$PWD/hosts/desktop/tauri-shell/target/release/bundle/macos/Issueyard.app"
  test -x "$app/Contents/MacOS/node"
  root=$(mktemp -d)
  printf 'Rehearsal directory %s\n' "$root"
  for tag in v1.0.12 v1.0.17; do
    ln -s "$previous/$tag" "$root/$tag"
  done
  cp -R "$app/Contents/Resources/stack" "$root/candidate"
  bin="$root/candidate/node_modules/.bin"
  mkdir -p "$bin" "$root/reports"
  test ! -e "$bin/ph-cli" && test ! -L "$bin/ph-cli" || exit 1
  cat > "$bin/ph-cli" <<'SH'
#!/bin/sh
exec "$ISSUEYARD_TEST_NODE" "$PWD/node_modules/@powerhousedao/ph-run/dist/cli.mjs" "$@"
SH
  chmod 700 "$bin/ph-cli"
  ISSUEYARD_TEST_NODE="$app/Contents/MacOS/node" \
    ISSUEYARD_RELEASE_FIXTURES="$root" ISSUEYARD_RELEASE_REPORT_DIR="$root/reports" \
    pnpm exec vitest run --no-file-parallelism tests/desktop/released-upgrade.test.ts
)
```

Review the two inventory files in the printed directory's `reports` folder. Run the signed installer and native window checks separately.

### Check a desktop backup without starting a client

Use a trusted backup folder that contains `backup.json` and `.ph`. Use the checked-out release with its pinned dependencies. The comparison is most useful on a quiet fixture, with one backup from immediately before the upgrade and the other taken after the candidate has restarted.

```sh
node scripts/check-desktop-backup.mjs "/path/to/issueyard-backup-before"
node scripts/check-desktop-backup.mjs "/path/to/issueyard-backup-before" "/path/to/issueyard-backup-after"
```

The [checker](../../scripts/check-desktop-backup.mjs) verifies the format-1 manifest. Old backups with no file digests get the legacy size and count check. It copies each store into a private temporary directory and opens only that copy with PGlite. It never starts a Switchboard, sends operations, alters the account registry or reconnects a remote. Allow free space for a copy of the larger store and temporary database files. Keep reports private because they contain document IDs.

- A single report lists the primary drive pairs, current and previous membership counts, inconsistencies with the index and table counts. A membership on a drive not present locally is listed separately. It may be a valid remote organization.
- The `attachmentIndex` section shows the last operation processed by the attachment index, the last plan operation and the latest operation in the store. A lag can be temporary. If it persists after the upgrade, check the owner logs for an attachment schema error. Index progress is excluded from the history comparison.
- A comparison reports the names of changed tables and whether the app key file, installation record or attachment bytes changed. The [inventory](../../scripts/desktop-inventory.ts) compares signed operations, including their IDs, scopes, branches and outcomes, along with snapshots, relationships, permissions, remote destinations, sync holds, dead letters and private records. It omits volatile activity such as connection health and attachment access timestamps.
- Exit code 0 means these checks matched. Exit code 1 requires review of differences or conflicting IDs. Exit code 2 means inspection could not finish. Legitimate new edits and normal sync can produce differences. No result authorizes deleting a copy. The report does not inspect OS credentials, WebView settings, drafts outside the backup or another machine's unsent operations.
- If a graph check fails, retain both backups, leave unaffected organizations alone and review the reported workspace and drive IDs on an isolated copy with the previous supported release. Do not attach the ambiguous drive to a new owner.
