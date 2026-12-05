// Shared by the chunk-5 window probes (window-*.ts): the paths of the
// generated Tauri shell, its per-user folders on Windows, and cleanup. The
// probes run only with the scaffold's dev identifier, because the shell
// writes to the real profile and the Windows Credential Manager.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
export const shellDir = path.join(root, "hosts", "desktop", "tauri-shell");
export const DEV_IDENTIFIER = "inc.powerhouse.desktop.ticket-landia";

const appJson = JSON.parse(
  readFileSync(path.join(root, "hosts", "desktop", "app.json"), "utf8"),
) as { identifier: string };

/** Stops the probe before it touches a profile that may hold real data. */
export function requireDevIdentifier() {
  if (process.platform !== "win32") fail("these probes run on Windows");
  if (appJson.identifier !== DEV_IDENTIFIER) {
    fail(
      `app.json identifier is ${appJson.identifier}, not the dev identifier ${DEV_IDENTIFIER}`,
    );
  }
}

/** `%APPDATA%\<identifier>`: the shell's `app_data_dir`, which it sets as PH_USER_DATA_DIR. */
export const userData = path.join(process.env.APPDATA ?? "", DEV_IDENTIFIER);
/** `%LOCALAPPDATA%\<identifier>`: the shell's log and WebView2 folders. */
export const localData = path.join(
  process.env.LOCALAPPDATA ?? "",
  DEV_IDENTIFIER,
);
/** Where the per-user NSIS installer puts the app. */
export const installedDir = path.join(
  process.env.LOCALAPPDATA ?? "",
  "ticket-landia",
);
export const installerPath = path.join(
  shellDir,
  "target",
  "release",
  "bundle",
  "nsis",
  "ticket-landia_1.0.0_x64-setup.exe",
);
export const phDir = path.join(userData, ".ph", "ticket-landia");
export const shellLog = path.join(localData, "logs", "ph-win.log");

export function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(2);
}

export function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function waitFor<T>(
  what: string,
  probe: () => Promise<T | undefined | false> | T | undefined | false,
  timeoutMs: number,
  everyMs = 1000,
): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value) return value;
    if (Date.now() > until) throw new Error(`timed out waiting for ${what}`);
    await sleep(everyMs);
  }
}

export async function httpStatus(url: string, init?: RequestInit) {
  try {
    const response = await fetch(url, {
      ...init,
      signal: AbortSignal.timeout(3000),
    });
    return response.status;
  } catch {
    return undefined;
  }
}

/** Kills a process and its children. */
export function killTree(pid: number | undefined) {
  if (pid === undefined) return;
  spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore" });
}

export function killByImage(image: string) {
  spawnSync("taskkill", ["/IM", image, "/T", "/F"], { stdio: "ignore" });
}

/**
 * The two Credential Manager targets the bootstrap writes for the install
 * record folder (`keychainSecretStore` in hosts/desktop/plugins/bootstrap.js):
 * the account is a hash of that folder's path.
 */
export function keychainTargets(dir = phDir) {
  const account = `install-${createHash("sha256").update(path.resolve(dir)).digest("hex").slice(0, 16)}`;
  return [
    `LegacyGeneric:target=${account}.ticket-landia/attachment-signing`,
    `LegacyGeneric:target=${account}.ticket-landia/token-key`,
  ];
}

export function listedCredentials(): string[] {
  const out = spawnSync("cmdkey", ["/list"], { encoding: "utf8" }).stdout;
  return out
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("Target:"))
    .map((line) => line.slice("Target:".length).trim());
}

export function keychainEntriesPresent(dir = phDir) {
  const listed = new Set(listedCredentials());
  return keychainTargets(dir).filter((target) => listed.has(target));
}

export type CleanupReport = {
  uninstalled: boolean;
  removedFolders: string[];
  removedCredentials: string[];
  leftovers: string[];
};

/** Uninstalls the app and deletes the data folders and both credentials. */
export async function cleanup({
  keepInstall = false,
} = {}): Promise<CleanupReport> {
  killByImage("ticket-landia.exe");
  const uninstaller = path.join(installedDir, "uninstall.exe");
  let uninstalled = false;
  if (!keepInstall && existsSync(uninstaller)) {
    spawnSync(uninstaller, ["/S"], { stdio: "ignore", timeout: 180_000 });
    // NSIS copies its uninstaller aside and returns at once; the files go later.
    for (
      let waited = 0;
      existsSync(installedDir) && waited < 300;
      waited += 2
    ) {
      await sleep(2000);
    }
    uninstalled = true;
  }
  const removedFolders: string[] = [];
  const folders = keepInstall
    ? [userData, localData]
    : [userData, localData, installedDir];
  for (const folder of folders) {
    if (existsSync(folder)) {
      try {
        rmSync(folder, { recursive: true, force: true });
        removedFolders.push(folder);
      } catch {
        // reported below as a leftover
      }
    }
  }
  const removedCredentials: string[] = [];
  for (const target of keychainEntriesPresent()) {
    spawnSync("cmdkey", [`/delete:${target}`], { stdio: "ignore" });
    removedCredentials.push(target);
  }
  const leftovers = [
    ...folders.filter((folder) => existsSync(folder)),
    ...keychainEntriesPresent(),
  ];
  return { uninstalled, removedFolders, removedCredentials, leftovers };
}

export type Probe = {
  probe: string;
  pass: boolean;
  [key: string]: unknown;
};

/** Prints the result as JSON and sets a non-zero exit code on failure. */
export function report(result: Probe) {
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (!result.pass) process.exitCode = 1;
}
