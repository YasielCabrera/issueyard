#!/usr/bin/env bash
# Writes the platform signing configuration of the desktop build, only when
# that platform's secrets exist, and reports `signed=true|false` to the
# workflow. `cargo tauri build` merges tauri.<os>.conf.json over the
# generated tauri.conf.json by itself (`tauri build --help`), and the desktop
# runner's projection leaves such a file alone, so writing it before
# `ph run desktop build` is enough. Without secrets nothing is written and
# the build stays unsigned.
#
# UNTESTED until the secrets exist (docs/roadmap.md, "What the product owner
# provides"): the macOS entitlements for the Node sidecar and the Windows
# signing service have never run against a real certificate.
#
# Usage: scripts/ci/desktop-signing.sh <windows|macos|linux>
set -euo pipefail

os="${1:?usage: desktop-signing.sh <windows|macos|linux>}"
shell_dir="hosts/desktop/tauri-shell"
signed=false
mkdir -p "$shell_dir"

case "$os" in
  macos)
    # Tauri skips notarization with only a warning when its credentials are
    # missing, so "signed" needs all of them: a signed but unnotarized dmg
    # is blocked by Gatekeeper on the user's Mac.
    if [ -n "${APPLE_CERTIFICATE:-}" ] && [ -n "${APPLE_SIGNING_IDENTITY:-}" ] \
      && [ -n "${APPLE_ID:-}" ] && [ -n "${APPLE_PASSWORD:-}" ] && [ -n "${APPLE_TEAM_ID:-}" ]; then
      # The Node sidecar needs JIT and executable memory, and loads its own
      # unsigned addons, under the hardened runtime that notarization requires.
      cat > "$shell_dir/entitlements.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.cs.allow-jit</key>
  <true/>
  <key>com.apple.security.cs.allow-unsigned-executable-memory</key>
  <true/>
  <key>com.apple.security.cs.disable-library-validation</key>
  <true/>
</dict>
</plist>
PLIST
      node -e '
        const identity = process.env.APPLE_SIGNING_IDENTITY;
        const conf = { bundle: { macOS: { signingIdentity: identity, hardenedRuntime: true, entitlements: "./entitlements.plist" } } };
        require("fs").writeFileSync(process.argv[1], JSON.stringify(conf, null, 2) + "\n");
      ' "$shell_dir/tauri.macos.conf.json"
      signed=true
    fi
    ;;
  windows)
    # Azure Trusted Signing through trusted-signing-cli, which the workflow
    # installs when AZURE_CLIENT_SECRET exists. Another service replaces this
    # block (docs/roadmap.md, B5).
    if [ -n "${AZURE_CLIENT_SECRET:-}" ] && [ -n "${TRUSTED_SIGNING_ENDPOINT:-}" ] \
      && [ -n "${TRUSTED_SIGNING_ACCOUNT:-}" ] && [ -n "${TRUSTED_SIGNING_PROFILE:-}" ]; then
      node -e '
        const e = process.env;
        const conf = { bundle: { windows: { signCommand: { cmd: "trusted-signing-cli", args: [
          "-e", e.TRUSTED_SIGNING_ENDPOINT, "-a", e.TRUSTED_SIGNING_ACCOUNT, "-c", e.TRUSTED_SIGNING_PROFILE, "-d", "ticket-landia", "%1",
        ] } } } };
        require("fs").writeFileSync(process.argv[1], JSON.stringify(conf, null, 2) + "\n");
      ' "$shell_dir/tauri.windows.conf.json"
      signed=true
    fi
    ;;
  linux)
    # Linux has no OS signature check, so its installers are always releasable.
    signed=true
    ;;
  *) echo "unknown platform: $os" >&2; exit 2 ;;
esac

echo "$os signing: $signed"
echo "signed=$signed" >> "${GITHUB_OUTPUT:-/dev/null}"
