# Releasing the desktop app

`.github/workflows/desktop-release.yml` builds TicketLandia on Windows, macOS and Linux and publishes one GitHub release. Installed apps read that release's feed files and update themselves. The design and its guarantees are in [15, Releasing the desktop app](../specs/15-deployment-and-operations.md#releasing-the-desktop-app) and [14 §12](../specs/14-security.md#12-supply-chain-and-release).

## The GitHub secrets

The workflow signs every update with the Tauri update key. Its public half is `updates.pubkey` in `hosts/desktop/app.json`. The private half is `~/.tauri/ticket-landia.key` on the lead's Mac, and its password is in `ticket-landia.key.password` beside it, both mode 600 and outside the repository. The key pair was made on 2026-12-08, before the first release, and the two repository secrets were set from those files the same day:

```sh
gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/ticket-landia.key
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD < ~/.tauri/ticket-landia.key.password
```

Run the same two commands to set them again, for example in a new repository. Reading the files from stdin keeps the values out of the shell history and the terminal. Without both secrets, every run of the workflow, the nightly one included, stops in its first job and names the missing secret.

Keep the private key out of the repository and out of messages. A lost key strands every installed app: they accept updates signed by this key only, so their users would have to download a new installer by hand.

## Cut a release

1. Merge what ships to `main`.
2. Optional: raise `version` in the root `package.json` to start a minor or major line, for example `1.1.0` or `2.0.0`. Without that, the release is the patch after the highest published `vX.Y.Z` release. The first release is `1.0.0`.
3. Start the workflow on `main`, either from the Actions tab (**desktop release**, **Run workflow**) or with:

   ```sh
   gh workflow run desktop-release.yml --ref main
   ```

   The workflow refuses any other branch.
4. Wait for the run. It takes as long as the slowest of the three builds, up to the 60-minute timeout. When every build passes, the last job publishes release `v<version>`, tagged at the commit that was built. It holds each installer and one `latest-<os>-<arch>.json` per system.
5. Installed apps find the update at their next check, at start and daily.

If any build fails, nothing is published and no version is used, so fix the cause and run the workflow again. Don't create a `vX.Y.Z` release or tag by hand: the next run would number its release after it. A draft release doesn't count.

The same workflow runs every night without publishing. A failed night means the next release would fail too.

## Unsigned installers

Until the Apple Developer ID and the Windows signing certificate exist, the macOS and Windows installers carry no OS signature, so the operating system warns about the first install. Updates come signed with the Tauri key, and the app checks that signature before it installs one. Tell users the following.

### macOS

The release has a build for Apple silicon Macs only.

1. Open the `.dmg` and drag TicketLandia to Applications.
2. Open TicketLandia. macOS refuses it with "Apple could not verify “TicketLandia” is free of malware". Select **Done**.
3. Open **System Settings** › **Privacy & Security**. Under Security, next to "“TicketLandia” was blocked", select **Open Anyway**, then confirm with your password or Touch ID.

If macOS instead says the app "is damaged and can't be opened", it is reacting to the browser's quarantine mark on an unsigned app. Run this once in Terminal, then open the app:

```sh
xattr -dr com.apple.quarantine /Applications/TicketLandia.app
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
