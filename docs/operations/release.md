# Releasing the desktop app

`.github/workflows/desktop-release.yml` builds Issueyard on Windows, macOS and Linux. Run with **Publish**, it publishes one GitHub release; without it, it only builds. Installed apps read that release's feed files and update themselves. The design and its guarantees are in [15, Releasing the desktop app](../specs/15-deployment-and-operations.md#releasing-the-desktop-app) and [14 §12](../specs/14-security.md#12-supply-chain-and-release).

## The GitHub secrets

The workflow signs every update with the Tauri update key. Its public half is `updates.pubkey` in `hosts/desktop/app.json`. The private half is `~/.tauri/ticket-landia.key` on the lead's Mac, and its password is in `ticket-landia.key.password` beside it, both mode 600 and outside the repository. The files keep the project's old name: the key was made before the rename to Issueyard. The key pair was made on 2026-12-08, before the first release, and the two repository secrets were set from those files the same day:

```sh
gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/ticket-landia.key
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD < ~/.tauri/ticket-landia.key.password
```

Run the same two commands to set them again, for example in a new repository. Reading the files from stdin keeps the values out of the shell history and the terminal. Without both secrets, every run of the workflow stops in its first job and names the missing secret. Only the step that builds the desktop app receives them; `pnpm install` and the other steps don't.

Keep the private key out of the repository and out of messages. A lost key strands every installed app: they accept updates signed by this key only, so their users would have to download a new installer by hand.

## Build without publishing

Run the workflow without **Publish** to build the installers of any branch, for example to try a change to the release itself or to install a build before releasing it:

```sh
gh workflow run desktop-release.yml --ref <branch>
```

Each system's files, the installers and the feed, are uploaded as the run artifact `desktop-<system>` and kept for 7 days. Nothing is published, and no version is claimed. The feed in the artifact points at the release the next published run would create, so an installed build of it can't update until that release exists.

To build the installers of this computer's system instead, run the workflow's steps in its order:

```sh
pnpm run build
pnpm bridge:build
node scripts/build-desktop.mjs
```

`pnpm bridge:build` bundles the `issueyard-mcp` agent bridge into `hosts/desktop/bridge/issueyard-mcp.mjs`. The desktop build stages `hosts/` into the app, so the app carries the bridge and runs it with its own Node. A build without that step has no bridge: Settings → Your agents then shows the `issueyard-mcp` command without the app's paths, and can't connect Claude Code itself.

The desktop runner builds the Switchboard and Connect members before staging them. A separate Connect build would run twice on each platform. The workflow checks for the staged Connect entry page before uploading installers.

Use the [desktop build script](../../scripts/build-desktop.mjs) for the last step. It passes the patched `reactor-api` package to Powerhouse through `PH_DESKTOP_LOCAL_PACKAGES`. The desktop runner runs npm in the staged app, where pnpm's workspace settings no longer apply. The script checks every staged copy against the files used in local tests. Discard the installers if this command fails. Running the desktop build verb directly can ship an unpatched server under the same version number.

## Cut a release

1. Merge what ships to `main`. Optional: build `main` without publishing first, and install each system's build.
2. Optional: raise the version to start a minor or major line, for example `1.1.0` or `2.0.0`, with `node scripts/stamp-version.ts 1.1.0`, a plain `X.Y.Z` version as the workflow requires. It writes the root `package.json` `version` and `CLIENT_VERSION` in `packages/agent-client/src/version.ts`, which a test holds equal. Without that, the release is the patch after the highest published `vX.Y.Z` release. The first release is `1.0.0`.
3. Start the workflow on `main` with **Publish** on, either from the Actions tab (**desktop release**, **Run workflow**, tick **Publish**) or with:

   ```sh
   gh workflow run desktop-release.yml --ref main -f publish=true
   ```

   With **Publish** on, the workflow refuses any other branch.
4. Wait for the run. It takes as long as the slowest of the three builds, up to the 60-minute timeout. When every build passes, the last job publishes release `v<version>`, tagged at the commit that was built. It holds each installer and one `latest-<os>-<arch>.json` per system.
5. Installed apps find the update at their next check: 20 seconds after they start, then every 4 hours while they stay open.

The workflow stamps the release's version with the same script before it builds, so the installers, Connect and the agent bridge all carry it. Connect and the bridge send it in the `X-Issueyard-Client-Version` header. A server refuses a client below its minimum: Connect can't write, and the bridge's every call fails, reads included.

If any build fails, nothing is published and no version is used, so fix the cause and run the workflow again.

GitHub's macOS arm64 runners are sometimes all busy. The macOS job then fails after about 15 minutes with "The job was not acquired by Runner of type hosted even after multiple attempts", and nothing is published. Rerun only that job, from the run's page (**Re-run failed jobs**) or with `gh run rerun <run id> --failed`. The rerun keeps the version and the other builds, and it publishes when the macOS build passes. Don't create a `vX.Y.Z` release or tag by hand: the next run would number its release after it. A draft release doesn't count.

## The minimum client version

The minimum is `MIN_CLIENT_VERSION` in `packages/agent-client/src/version.ts`, not the release's own version, so a release that doesn't raise it refuses no one. A server's `ISSUEYARD_MIN_CLIENT_VERSION` overrides it ([15, Upgrades and version skew](../specs/15-deployment-and-operations.md#upgrades-and-version-skew)). It is 1.0.12, the first release that reads version 2 of the Issue model, which keeps every agent session on an issue; v1.0.0 to v1.0.11 can't read it. Before that it was 1.0.7, the first release that reads version 3 of the Account model.

Raise it in the release whose server older clients can't use: a tool or route that needs new bridge behavior, as sign-many did, a request older Connects send that the server no longer accepts, or a change older clients would misread. The workflow numbers a release when it runs, so fix the number in the change that needs it: run `node scripts/stamp-version.ts <version>` with the next release's version (the patch after the highest published release, or a minor or major line), and set `MIN_CLIENT_VERSION` to the same version. `packages/agent-client/src/version.test.ts` fails when `MIN_CLIENT_VERSION` is above the root `package.json` version, so both move together. If another release ships first, its number is taken: stamp the next one and raise the minimum again. Don't raise it for a change older clients can live with.

After a release that raises it, an agent whose MCP client still runs an older bridge is refused until the client restarts the `issueyard` MCP server. A bridge from 1.0.5 on tells the agent "The server needs a newer issueyard-mcp". Bridges up to v1.0.4 all report `1.0.0`, so 1.0.5 refuses them, and they answer the refusal as `unavailable`, "Update the app to make changes.", with a retry. Every Connect up to v1.0.4 reports `1.0.0` too, so a 1.0.5 server refuses its writes, including a teammate's older desktop that uses a 1.0.5 home and its device registration, until that desktop updates.

## Unsigned installers

Until the Apple Developer ID and the Windows signing certificate exist, the macOS and Windows installers carry no OS signature, so the operating system warns about the first install. Updates come signed with the Tauri key, and the app checks that signature before it installs one. Tell users the following.

### macOS

The release has a build for Apple silicon Macs only.

1. Open the `.dmg` and drag Issueyard to Applications.
2. Open Issueyard. macOS refuses it with "Apple could not verify “Issueyard” is free of malware". Select **Done**.
3. Open **System Settings** › **Privacy & Security**. Under Security, next to "“Issueyard” was blocked", select **Open Anyway**, then confirm with your password or Touch ID.

If macOS instead says the app "is damaged and can't be opened", it is reacting to the browser's quarantine mark on an unsigned app. Run this once in Terminal, then open the app:

```sh
xattr -dr com.apple.quarantine /Applications/Issueyard.app
```

### Windows

1. Run the `-setup.exe` installer.
2. SmartScreen shows "Windows protected your PC". Select **More info**, then **Run anyway**.

### Linux

Linux checks no OS signature. Install the `.deb` with `sudo apt install ./<file>.deb`, or make the `.AppImage` executable with `chmod +x` and run it.

### Updates

The app downloads an update itself, not through a browser, so the update carries no browser quarantine or download mark. The warnings above usually appear only at the first install.

## Turning on OS signing

`scripts/ci/desktop-signing.sh` turns signing on for each platform once its secrets exist: `APPLE_CERTIFICATE`, `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_ID`, `APPLE_PASSWORD` and `APPLE_TEAM_ID` for macOS, and `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `TRUSTED_SIGNING_ENDPOINT`, `TRUSTED_SIGNING_ACCOUNT` and `TRUSTED_SIGNING_PROFILE` for Windows. That path has never run against a real certificate. Criterion 14-23 stays open on the release checklist until it has.
