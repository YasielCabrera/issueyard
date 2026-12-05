// Q33 item 2: the stack the shell bundles carries the desktop bootstrap and
// the OS keychain binding. Reads `hosts/desktop/tauri-shell/dist-stack/`, the
// folder `ph run desktop build` stages and the installer packs as resources/stack.
//
//   node spikes/q33/window-staged.ts
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { report, root, shellDir } from "./window-lib.ts";

const stack = path.join(shellDir, "dist-stack");
const keyringBinaries = {
  "win32-x64-msvc": "@napi-rs/keyring-win32-x64-msvc",
  "darwin-arm64": "@napi-rs/keyring-darwin-arm64",
  "darwin-x64": "@napi-rs/keyring-darwin-x64",
  "linux-x64-gnu": "@napi-rs/keyring-linux-x64-gnu",
} as const;

function nativeFiles(pkg: string) {
  const dir = path.join(stack, "node_modules", pkg);
  return existsSync(dir)
    ? readdirSync(dir).filter((file) => file.endsWith(".node"))
    : [];
}

const stagedPackage = JSON.parse(
  readFileSync(path.join(stack, "package.json"), "utf8"),
) as { dependencies?: Record<string, string> };
const projectPackage = JSON.parse(
  readFileSync(path.join(root, "package.json"), "utf8"),
) as {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
};

const bootstrap = existsSync(
  path.join(stack, "hosts", "desktop", "plugins", "bootstrap.js"),
);
const keyringPackage = existsSync(
  path.join(stack, "node_modules", "@napi-rs", "keyring"),
);
const binaries = Object.fromEntries(
  Object.entries(keyringBinaries).map(([platform, pkg]) => [
    platform,
    nativeFiles(pkg),
  ]),
);

report({
  probe: "q33-window-staged",
  pass: bootstrap && keyringPackage && binaries["win32-x64-msvc"].length > 0,
  stack,
  bootstrapPlugin: bootstrap,
  keyringPackageStaged: keyringPackage,
  keyringBinariesStaged: binaries,
  stagedPackageDependencies: Object.keys(stagedPackage.dependencies ?? {}),
  projectKeyring: {
    inDependencies: projectPackage.dependencies?.["@napi-rs/keyring"] ?? null,
    inDevDependencies:
      projectPackage.devDependencies?.["@napi-rs/keyring"] ?? null,
  },
  stagedPackageCount: readdirSync(path.join(stack, "node_modules")).length,
});
