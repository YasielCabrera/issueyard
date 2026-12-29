// @ts-check
// The desktop bootstrap (spec 15 "Desktop bootstrap"): per-install secrets,
// the admin from the install record, the ISSUEYARD_DESKTOP signal the
// issueyard subgraph registers its claim route on, and the Switchboard's
// own Renown instance, which that subgraph's host-key route signs in.
//
// Powerhouse parses the Switchboard config from the environment before any
// plugin runs, and `transformServerOptions` returns the options view only, so
// a variable set here never reaches the attachment signer or the auth
// services. The hook writes the admins and the signing secret into
// `ctx.config`, and the attachment service URL into `ctx.options`, which are
// the objects the Switchboard reads after this hook (docs/spikes/q33).
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import {
  backupSources,
  makeBackup,
  matchesDigests,
  runRequestedBackup,
} from "./backup.js";
import { runRequestedRestore } from "./restore.js";

/**
 * Where the plugin publishes the Switchboard's own Renown instance (the host
 * keypair and its credential). A subgraph gets no handle on it, and only a
 * login on this instance changes the user its signer signs as while the
 * Switchboard runs (spec 15 "Desktop bootstrap", step 8).
 */
export const HOST_RENOWN = Symbol.for("issueyard.host-renown");

/** The two per-install secrets, by keychain item. */
export const SECRETS = {
  attachmentSigning: { item: "issueyard/attachment-signing", bytes: 48 },
  tokenKey: { item: "issueyard/token-key", bytes: 32 },
};

/**
 * @typedef {object} SecretStore
 * @property {"keychain" | "file"} kind
 * @property {(item: string) => string | null} get
 * @property {(item: string, value: string) => void} set
 */

/**
 * @typedef {object} InstallRecord
 * @property {string} [address]
 * @property {string} [claimedAt]
 * @property {number} [port]
 */

/**
 * `${userData}/.ph/issueyard/version.json`: which release last started
 * on these stores, kept apart from the install record because the claim
 * route creates that file exclusively.
 * @typedef {object} ReleaseRecord
 * @property {string} [version] The release that last opened the stores.
 * @property {string} [lastGoodVersion] The last release that reached `onDrivesReady`.
 * @property {{ from: string, to: string }} [pendingUpgrade] Set when the stores were copied, until the new release is ready.
 */

/**
 * @typedef {object} BootstrapLogger
 * @property {(message: string) => void} info
 * @property {(message: string) => void} warn
 */

/** `${userData}/.ph/issueyard`, the folder of the install record and the fallback secrets file. */
export function installDir(env = process.env) {
  return path.join(env.PH_USER_DATA_DIR || process.cwd(), ".ph", "issueyard");
}

/**
 * @param {string} dir
 * @returns {InstallRecord | null}
 */
export function readInstallRecord(dir) {
  const file = path.join(dir, "install.json");
  if (!existsSync(file)) return null;
  const parsed = JSON.parse(readFileSync(file, "utf8"));
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error(`${file} is not a JSON object`);
  }
  return parsed;
}

/**
 * Writes `value` as JSON readable by its owner only, through a rename so a
 * crash never leaves half a file.
 * @param {string} file
 * @param {unknown} value
 */
export function writePrivateJson(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  writeFileSync(temporary, `${JSON.stringify(value, null, 2)}\n`, {
    mode: 0o600,
  });
  chmodSync(temporary, 0o600);
  renameSync(temporary, file);
}

/**
 * @typedef {SecretStore & { remove: (item: string) => void }} FileSecretStore
 */

/**
 * The fallback for a machine without an OS keychain: one JSON file, mode 0600.
 * Removing its last item deletes the file.
 * @param {string} dir
 * @returns {FileSecretStore}
 */
export function fileSecretStore(dir) {
  const file = path.join(dir, "secrets.json");
  /** @returns {Record<string, string>} */
  const read = () =>
    existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  return {
    kind: "file",
    get: (item) => read()[item] ?? null,
    set: (item, value) => writePrivateJson(file, { ...read(), [item]: value }),
    remove: (item) => {
      const rest = read();
      delete rest[item];
      if (Object.keys(rest).length === 0) rmSync(file, { force: true });
      else writePrivateJson(file, rest);
    },
  };
}

/**
 * Moves each secret that `secrets.json` holds and the keychain lacks into the
 * keychain: it writes the item, reads it back, and only then removes it from
 * the file, so a crash between two steps leaves the value in at least one
 * store, and the next start, which finds the same value in both, finishes the
 * move. When both hold an item with different values, the keychain's wins
 * and the file is left as it is. Logs item names, never values.
 * @param {{ file: FileSecretStore, keychain: SecretStore, logger: BootstrapLogger }} input
 * @returns {Set<string>} The items the move failed for, whose value stays in the file.
 */
export function moveSecretsToKeychain({ file, keychain, logger }) {
  /** @type {Set<string>} */
  const failed = new Set();
  for (const { item } of Object.values(SECRETS)) {
    const value = file.get(item);
    if (!value) continue;
    try {
      const existing = keychain.get(item);
      if (existing && existing !== value) {
        log(logger, "warn", "secret_conflict", { item, kept: "keychain" });
        continue;
      }
      if (!existing) {
        keychain.set(item, value);
        if (keychain.get(item) !== value) {
          throw new Error("the keychain returned another value on read-back");
        }
      }
      file.remove(item);
      log(logger, "info", "secret_moved_to_keychain", { item });
    } catch (error) {
      failed.add(item);
      log(logger, "warn", "secret_move_failed", {
        item,
        error: {
          code: "SECRET_MOVE_FAILED",
          message: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }
  return failed;
}

/**
 * The store this start keeps the secrets in. Without a keychain it is
 * `secrets.json`. With one, an install that is not fresh first moves what the
 * file holds into the keychain; an item whose move failed is read from the
 * file until a later start moves it.
 * @param {{ dir: string, keychain: SecretStore | null, fresh: boolean, logger: BootstrapLogger }} input
 * @returns {SecretStore}
 */
export function secretStore({ dir, keychain, fresh, logger }) {
  const file = fileSecretStore(dir);
  if (!keychain) return file;
  if (fresh) return keychain;
  const failed = moveSecretsToKeychain({ file, keychain, logger });
  if (failed.size === 0) return keychain;
  return {
    kind: "file",
    get: (item) => (failed.has(item) ? file.get(item) : keychain.get(item)),
    set: keychain.set,
  };
}

/**
 * The OS keychain, or null when it is unavailable. On Linux the store is
 * pinned to the Secret Service: the binding's silent fallback, the kernel
 * keyring, forgets every secret at reboot.
 * @param {string} dir
 * @returns {Promise<SecretStore | null>}
 */
export async function keychainSecretStore(dir) {
  /** @type {typeof import("@napi-rs/keyring")} */
  let keyring;
  try {
    keyring = await import("@napi-rs/keyring");
  } catch {
    return null;
  }
  const account = `install-${createHash("sha256").update(path.resolve(dir)).digest("hex").slice(0, 16)}`;
  /** @param {string} item */
  const entry = (item) =>
    new keyring.Entry(item, account, { linux: { store: "secret-service" } });
  try {
    entry(SECRETS.tokenKey.item).getPassword();
  } catch {
    return null;
  }
  return {
    kind: "keychain",
    get: (item) => entry(item).getPassword(),
    set: (item, value) => entry(item).setPassword(value),
  };
}

/**
 * Powerhouse writes the host keypair and its credential with the process
 * umask, 0664 on a default Linux account. Spec 15 keeps them owner-only.
 * @param {string} phDir
 */
export function restrictIdentityFiles(phDir) {
  for (const name of [".keypair.json", ".renown.json"]) {
    const file = path.join(phDir, name);
    if (existsSync(file)) chmodSync(file, 0o600);
  }
}

/** The stores a release migrates at its first start, under `${userData}/.ph`. */
const STORES = ["reactor-storage", "read-storage"];

/**
 * @param {string} dir
 * @returns {ReleaseRecord | null}
 */
export function readReleaseRecord(dir) {
  const file = path.join(dir, "version.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : null;
}

/**
 * The release version of the running build, from the project's
 * `package.json`, or null when no readable one is near.
 * @returns {string | null}
 */
export function runningVersion() {
  for (const file of [
    fileURLToPath(new URL("../../../package.json", import.meta.url)),
    path.join(process.cwd(), "package.json"),
  ]) {
    try {
      const { version } = JSON.parse(readFileSync(file, "utf8"));
      if (typeof version === "string") return version;
    } catch {
      // Try the next place.
    }
  }
  return null;
}

const SEMVER =
  /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Whether release `a` is below release `b` by semver precedence. A string
 * that isn't a version is never lower. The same order as `compareVersions` in
 * `packages/agent-client/src/version.ts`, which this plain-JS plugin can't
 * import; the bootstrap test holds them equal.
 * @param {string} a
 * @param {string} b
 */
export function isLowerVersion(a, b) {
  const left = SEMVER.exec(a.trim());
  const right = SEMVER.exec(b.trim());
  if (!left || !right) return false;
  for (let i = 1; i <= 3; i++) {
    const diff = Number(left[i]) - Number(right[i]);
    if (diff !== 0) return diff < 0;
  }
  const preA = left[4]?.split(".");
  const preB = right[4]?.split(".");
  if (!preA || !preB) return Boolean(preA);
  for (let i = 0; i < Math.min(preA.length, preB.length); i++) {
    const x = preA[i];
    const y = preB[i];
    if (x === y) continue;
    const numX = /^\d+$/.test(x);
    const numY = /^\d+$/.test(y);
    if (numX && numY) return Number(x) < Number(y);
    if (numX !== numY) return numX;
    return x < y;
  }
  return preA.length < preB.length;
}

const RECEIPT = ".issueyard-recovery.json";
/** In `issueyard-recovery/`: which backups there an upgrade made, not a person. */
const CHECKPOINTS = "upgrades.json";

/** @param {string} target @param {string} recovery */
function recoveryReceipt(target, recovery) {
  try {
    const receipt = JSON.parse(
      readFileSync(path.join(target, RECEIPT), "utf8"),
    );
    const name = receipt.backup;
    if (
      typeof name === "string" &&
      path.basename(name) === name &&
      name.startsWith("issueyard-backup-") &&
      existsSync(path.join(recovery, name, "backup.json")) &&
      STORES.every(
        (store) =>
          !existsSync(path.join(target, store)) ||
          existsSync(path.join(recovery, name, ".ph", store)),
      )
    ) {
      const copy = path.join(recovery, name, ".ph");
      const manifest = JSON.parse(
        readFileSync(path.join(recovery, name, "backup.json"), "utf8"),
      );
      const { files, bytes } = backupSources(copy);
      if (
        bytes === manifest.bytes &&
        files.size === manifest.files &&
        matchesDigests(copy, files, manifest.sha256)
      )
        return { sameStores: receipt.sameStores === true };
    }
  } catch {
    // Earlier desktop releases had no independent recovery point.
  }
  return undefined;
}

/** Whether this start's upgrade made `copy` and could make no recovery point. @param {string} copy */
function madeAlone(copy) {
  try {
    const receipt = JSON.parse(readFileSync(path.join(copy, RECEIPT), "utf8"));
    return receipt.backup === null && receipt.sameStores === true;
  } catch {
    return false;
  }
}

/**
 * Keep the last clean files from an interrupted older release. The live
 * stores in its replacement's full checkpoint may already be different.
 * @param {string} previous @param {string} recovery
 */
function retireCopies(previous, recovery) {
  for (const name of readdirSync(previous)) {
    const copy = path.join(previous, name);
    if (recoveryReceipt(copy, recovery)?.sameStores || madeAlone(copy))
      continue;
    mkdirSync(recovery, { recursive: true, mode: 0o700 });
    const saved = mkdtempSync(path.join(recovery, "previous-"));
    renameSync(copy, path.join(saved, name));
  }
  rmSync(previous, { recursive: true, force: true });
}

/** @param {string} recovery @returns {string[]} The recovery points upgrades made, oldest first. */
function readCheckpoints(recovery) {
  try {
    const names = JSON.parse(
      readFileSync(path.join(recovery, CHECKPOINTS), "utf8"),
    );
    return Array.isArray(names)
      ? names.filter(
          (name) =>
            typeof name === "string" &&
            path.basename(name) === name &&
            name.startsWith("issueyard-backup-"),
        )
      : [];
  } catch {
    return [];
  }
}

/**
 * A full, verifiable restore point outside `.ph`, with the identity and the
 * attachments. It is an extra beside `previous/`: when it can't be made, as
 * on a full disk, the app still starts.
 * @param {{ phDir: string, recovery: string, from: string, running: string, logger: BootstrapLogger }} input
 * @returns {string | null} The folder's name in `recovery`.
 */
function makeCheckpoint({ phDir, recovery, from, running, logger }) {
  const version = from === "unknown" ? null : from;
  try {
    mkdirSync(recovery, { recursive: true, mode: 0o700 });
    const {
      path: made,
      files,
      bytes,
    } = makeBackup({
      phDir,
      destination: recovery,
      now: new Date(),
      version,
      storesVersion: version,
    });
    const name = path.basename(made);
    writePrivateJson(path.join(recovery, CHECKPOINTS), [
      ...readCheckpoints(recovery),
      name,
    ]);
    log(logger, "info", "upgrade_checkpoint_verified", {
      from,
      to: running,
      files,
      bytes,
    });
    return name;
  } catch (error) {
    log(logger, "warn", "upgrade_checkpoint_skipped", {
      from,
      to: running,
      reason: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

/** Keeps the two newest recovery points that upgrades made. @param {string} recovery */
function pruneCheckpoints(recovery) {
  const made = readCheckpoints(recovery).filter((name) =>
    existsSync(path.join(recovery, name)),
  );
  if (made.length <= 2) return;
  for (const name of made.slice(0, -2))
    rmSync(path.join(recovery, name), { recursive: true, force: true });
  writePrivateJson(path.join(recovery, CHECKPOINTS), made.slice(-2));
}

/**
 * Before any store opens: when the stores were last opened by another
 * release (or by one that left no record), keeps a copy of them in
 * `previous/<from>/`, and removes that copy at the first start after the
 * new release reached ready. A copy whose upgrade never reached ready stays
 * while the old release runs again. Each step converges after a crash: a
 * copy is built in a `.partial` folder and renamed, a finished copy is never
 * made again (the failed start may have changed the stores since), and
 * deleting is repeatable. A separate full recovery point survives cleanup.
 * @param {{ dir: string, running: string, logger: BootstrapLogger }} input
 */
export function prepareUpgrade({ dir, running, logger }) {
  const previousDir = path.join(dir, "previous");
  const phDir = path.dirname(dir);
  const recovery = path.join(path.dirname(phDir), "issueyard-recovery");
  if (existsSync(previousDir)) {
    for (const name of readdirSync(previousDir)) {
      if (name.endsWith(".partial")) {
        rmSync(path.join(previousDir, name), { recursive: true, force: true });
      }
    }
  }
  const record = readReleaseRecord(dir) ?? {};
  const pending = record.pendingUpgrade;
  if (
    pending &&
    pending.to !== running &&
    (record.version === running || isLowerVersion(running, pending.to))
  ) {
    // An older release is back after a newer one started on its stores: the
    // release that was there, or an even older one. The copy is the last
    // clean state, so it stays until a release reaches ready.
    log(logger, "warn", "upgrade_abandoned", pending);
    return;
  }
  if (
    record.version === running &&
    record.lastGoodVersion === running &&
    !record.pendingUpgrade
  ) {
    if (existsSync(previousDir)) {
      retireCopies(previousDir, recovery);
      pruneCheckpoints(recovery);
      log(logger, "info", "previous_stores_removed", {});
    }
    return;
  }
  // The runner may create an empty store folder before the plugins run.
  const stores = STORES.filter((name) => {
    const store = path.join(phDir, name);
    return existsSync(store) && readdirSync(store).length > 0;
  });
  if (record.version === running || stores.length === 0) return;

  const from = record.version ?? "unknown";
  const directory = from.replace(/[^\w.+-]/g, "_");
  if (!directory || directory === "." || directory === "..") {
    throw new Error(
      "Cannot prepare a rollback copy for an invalid stored version.",
    );
  }
  const target = path.join(previousDir, directory);
  const copied = !existsSync(target);
  if (copied) {
    const partial = `${target}.partial`;
    mkdirSync(partial, { recursive: true, mode: 0o700 });
    for (const name of stores) {
      cpSync(path.join(phDir, name), path.join(partial, name), {
        recursive: true,
      });
    }
    renameSync(partial, target);
  }
  // Before the recovery point, which can take minutes: a start that dies
  // during it must still count as a started upgrade.
  writePrivateJson(path.join(dir, "version.json"), {
    ...record,
    pendingUpgrade: { from, to: running },
  });
  if (copied)
    log(logger, "info", "stores_copied", { from, to: running, stores });
  if (!recoveryReceipt(target, recovery)) {
    writePrivateJson(path.join(target, RECEIPT), {
      backup: makeCheckpoint({ phDir, recovery, from, running, logger }),
      sameStores: copied,
    });
  }
}

/**
 * At `onDrivesReady`: the stores opened and migrated on this release.
 * @param {{ dir: string, running: string, logger: BootstrapLogger }} input
 */
export function recordReady({ dir, running, logger }) {
  const pending = readReleaseRecord(dir)?.pendingUpgrade;
  if (pending && pending.to !== running) return;
  writePrivateJson(path.join(dir, "version.json"), {
    version: running,
    lastGoodVersion: running,
  });
  if (pending) {
    log(logger, "info", "upgrade_succeeded", pending);
  }
}

/**
 * Reads both secrets, creating each one that is absent. A fresh install
 * folder means the user data dir was reset, so its old items are replaced.
 * @param {SecretStore} store
 * @param {boolean} fresh
 */
export function ensureSecrets(store, fresh) {
  /** @param {{ item: string, bytes: number }} secret */
  const ensure = ({ item, bytes }) => {
    const existing = fresh ? null : store.get(item);
    if (existing) return existing;
    const created = randomBytes(bytes).toString("base64");
    store.set(item, created);
    return created;
  };
  return {
    attachmentSigning: ensure(SECRETS.attachmentSigning),
    tokenKey: ensure(SECRETS.tokenKey),
  };
}

/**
 * The port an override asks for: `ISSUEYARD_SWITCHBOARD_PORT`, else
 * `port` in the install record.
 * @param {NodeJS.ProcessEnv} env
 * @param {InstallRecord | null} record
 * @returns {number | undefined}
 */
export function requestedPort(env, record) {
  const fromEnv = env.ISSUEYARD_SWITCHBOARD_PORT;
  if (fromEnv !== undefined && fromEnv !== "") {
    const port = Number(fromEnv);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new Error(
        `ISSUEYARD_SWITCHBOARD_PORT must be a port number, not "${fromEnv}"`,
      );
    }
    return port;
  }
  return record?.port;
}

/**
 * The Switchboard config fields the bootstrap writes.
 * @typedef {object} BootstrapConfig
 * @property {{ admins: string[], renown?: { url?: string | undefined } }} auth
 * @property {{ urlSigningSecret?: string | undefined }} attachments
 * @property {{ port?: number | undefined }} server
 */

/**
 * @typedef {object} BootstrapInput
 * @property {string} dir
 * @property {NodeJS.ProcessEnv} env
 * @property {SecretStore | null} keychain
 * @property {BootstrapConfig} config
 * @property {{ attachmentServiceUrl?: string | undefined }} options
 * @property {BootstrapLogger} logger
 * @property {string | null} version The running release; null skips the stores' copy.
 * @property {Date} [now]
 */

/**
 * Everything the bootstrap does at a start. Changes `config`, `options` and
 * `env` in place.
 * @param {BootstrapInput} input
 */
export function bootstrap({
  dir,
  env,
  keychain,
  config,
  options,
  logger,
  version,
  now = new Date(),
}) {
  const fresh = !existsSync(dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  restrictIdentityFiles(path.dirname(dir));
  const store = secretStore({ dir, keychain, fresh, logger });
  const secrets = ensureSecrets(store, fresh);
  log(logger, "info", "secrets_ready", { store: store.kind, fresh });

  // Before the pre-update copy, which may start a migration's bookkeeping:
  // the backup is of the stores as the last start closed them.
  runRequestedBackup({ dir, now, version, logger });

  if (version === null) {
    log(logger, "warn", "version_unknown", {});
  } else {
    prepareUpgrade({ dir, running: version, logger });
  }

  config.attachments.urlSigningSecret = secrets.attachmentSigning;
  env.ISSUEYARD_TOKEN_KEY = secrets.tokenKey;
  env.ISSUEYARD_DESKTOP = "1";
  // The Renown the read model asks before it falls back to the credentials
  // it kept (subgraphs/issueyard/renown-read-model.ts).
  env.ISSUEYARD_RENOWN_URL = config.auth.renown?.url ?? "";

  const record = readInstallRecord(dir);
  if (record?.address) {
    config.auth.admins = [record.address.toLowerCase()];
    log(logger, "info", "admin_from_install_record", { admins: 1 });
  } else {
    config.auth.admins = [];
    log(logger, "info", "unclaimed", { admins: 0 });
  }

  const port = requestedPort(env, record);
  const bound = config.server.port;
  if (port !== undefined && port !== bound) {
    log(logger, "warn", "port_override_not_applied", {
      requested: port,
      bound,
      error: {
        code: "PORT_OVERRIDE_NOT_APPLIED",
        message: `a plugin can't move the Switchboard; start the stack with --switchboard-port ${port}`,
      },
    });
  }
  if (bound !== undefined) {
    options.attachmentServiceUrl = `http://127.0.0.1:${bound}`;
  }
  return { store: store.kind, record, secrets };
}

/**
 * @param {BootstrapLogger} logger
 * @param {"info" | "warn"} level
 * @param {string} event
 * @param {Record<string, unknown>} fields
 */
function log(logger, level, event, fields) {
  logger[level](
    JSON.stringify({
      ts: new Date().toISOString(),
      level,
      component: "bootstrap",
      event,
      ...fields,
    }),
  );
}

/**
 * The context fields this plugin reads.
 * @typedef {object} BootstrapContext
 * @property {BootstrapLogger} logger
 * @property {BootstrapConfig} config
 * @property {{ attachmentServiceUrl?: string | undefined }} options
 * @property {unknown} [renown] The Switchboard's Renown instance, null when its identity failed to load.
 */

export const configSchema = z.strictObject({
  connectPort: z.number().int().min(1).max(65535),
});

/** @typedef {import("zod").infer<typeof configSchema>} BootstrapPluginConfig */

/**
 * The entry's `config.connectPort` is the Connect member's pinned port, the
 * origin the claim route accepts. `ISSUEYARD_CONNECT_PORT` wins, for a
 * stack started with `--connect-port`.
 *
 * The runner calls this factory before it starts the Switchboard, which
 * reads the host keypair before any hook runs. A requested restore happens
 * here, so the Switchboard signs with the restored key (spec 15 "Desktop
 * backup").
 * @param {BootstrapPluginConfig} config
 * @returns {import("@powerhousedao/host-core").HostPlugin<{ transformServerOptions: (options: unknown, ctx: BootstrapContext) => Promise<unknown>, onDrivesReady: (ctx: { logger: BootstrapLogger }) => Promise<void> }, BootstrapPluginConfig>}
 */
export default (config) => {
  runRequestedRestore({
    dir: installDir(),
    now: new Date(),
    version: runningVersion(),
    logger: { info: console.log, warn: console.warn },
  });
  return plugin(config);
};

/**
 * @param {BootstrapPluginConfig} config
 * @returns {import("@powerhousedao/host-core").HostPlugin<{ transformServerOptions: (options: unknown, ctx: BootstrapContext) => Promise<unknown>, onDrivesReady: (ctx: { logger: BootstrapLogger }) => Promise<void> }, BootstrapPluginConfig>}
 */
const plugin = (config) => ({
  name: "issueyard-bootstrap",
  appliesTo: "switchboard",
  enforce: "pre",
  configSchema,
  hooks: {
    transformServerOptions: async (options, ctx) => {
      const dir = installDir();
      process.env.ISSUEYARD_CONNECT_PORT ||= String(config.connectPort);
      bootstrap({
        dir,
        env: process.env,
        keychain: await keychainSecretStore(dir),
        config: ctx.config,
        options: ctx.options,
        logger: ctx.logger,
        version: runningVersion(),
      });
      if (ctx.renown) Reflect.set(globalThis, HOST_RENOWN, ctx.renown);
      return options;
    },
    onDrivesReady: async (ctx) => {
      const running = runningVersion();
      if (running !== null) {
        recordReady({ dir: installDir(), running, logger: ctx.logger });
      }
    },
  },
});
