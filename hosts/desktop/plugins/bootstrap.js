// @ts-check
// The desktop bootstrap (spec 15 "Desktop bootstrap"): per-install secrets,
// the admin from the install record, the TICKET_LANDIA_DESKTOP signal the
// ticket-landia subgraph registers its claim route on, and the Switchboard's
// own Renown instance, which that subgraph's host-key route signs in.
//
// Powerhouse parses the Switchboard config from the environment before any
// plugin runs, and `transformServerOptions` returns the options view only, so
// a variable set here never reaches the attachment signer or the auth
// services. The hook writes the admins and the signing secret into
// `ctx.config`, and the attachment service URL into `ctx.options`, which are
// the objects the Switchboard reads after this hook (spikes/q33).
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { z } from "zod";

/**
 * Where the plugin publishes the Switchboard's own Renown instance (the host
 * keypair and its credential). A subgraph gets no handle on it, and only a
 * login on this instance changes the user its signer signs as while the
 * Switchboard runs (spec 15 "Desktop bootstrap", step 8).
 */
export const HOST_RENOWN = Symbol.for("ticket-landia.host-renown");

/** The two per-install secrets, by keychain item. */
export const SECRETS = {
  attachmentSigning: { item: "ticket-landia/attachment-signing", bytes: 48 },
  tokenKey: { item: "ticket-landia/token-key", bytes: 32 },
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
 * @typedef {object} BootstrapLogger
 * @property {(message: string) => void} info
 * @property {(message: string) => void} warn
 */

/** `${userData}/.ph/ticket-landia`, the folder of the install record and the fallback secrets file. */
export function installDir(env = process.env) {
  return path.join(
    env.PH_USER_DATA_DIR || process.cwd(),
    ".ph",
    "ticket-landia",
  );
}

/**
 * @param {string} dir
 * @returns {InstallRecord | null}
 */
export function readInstallRecord(dir) {
  const file = path.join(dir, "install.json");
  if (!existsSync(file)) {
    return null;
  }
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
 * The fallback for a machine without an OS keychain: one JSON file, mode 0600.
 * @param {string} dir
 * @returns {SecretStore}
 */
export function fileSecretStore(dir) {
  const file = path.join(dir, "secrets.json");
  /** @returns {Record<string, string>} */
  const read = () =>
    existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  return {
    kind: "file",
    get: (item) => read()[item] ?? null,
    set: (item, value) => {
      writePrivateJson(file, { ...read(), [item]: value });
    },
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
    set: (item, value) => {
      entry(item).setPassword(value);
    },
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
    if (existsSync(file)) {
      chmodSync(file, 0o600);
    }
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
    if (existing) {
      return existing;
    }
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
 * The port an override asks for: `TICKET_LANDIA_SWITCHBOARD_PORT`, else
 * `port` in the install record.
 * @param {NodeJS.ProcessEnv} env
 * @param {InstallRecord | null} record
 * @returns {number | undefined}
 */
export function requestedPort(env, record) {
  const fromEnv = env.TICKET_LANDIA_SWITCHBOARD_PORT;
  if (fromEnv !== undefined && fromEnv !== "") {
    const port = Number(fromEnv);
    if (!Number.isInteger(port) || port < 1 || port > 65_535) {
      throw new Error(
        `TICKET_LANDIA_SWITCHBOARD_PORT must be a port number, not "${fromEnv}"`,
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
 */

/**
 * Everything the bootstrap does at a start. Changes `config`, `options` and
 * `env` in place.
 * @param {BootstrapInput} input
 */
export function bootstrap({ dir, env, keychain, config, options, logger }) {
  const fresh = !existsSync(dir);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  restrictIdentityFiles(path.dirname(dir));
  const store = keychain ?? fileSecretStore(dir);
  const secrets = ensureSecrets(store, fresh);
  log(logger, "info", "secrets_ready", { store: store.kind, fresh });

  config.attachments.urlSigningSecret = secrets.attachmentSigning;
  env.TICKET_LANDIA_TOKEN_KEY = secrets.tokenKey;
  env.TICKET_LANDIA_DESKTOP = "1";
  // The Renown the read model asks before it falls back to the credentials
  // it kept (subgraphs/ticket-landia/renown-read-model.ts).
  env.TICKET_LANDIA_RENOWN_URL = config.auth.renown?.url ?? "";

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
  connectPort: z.number().int().min(1).max(65_535),
});

/** @typedef {import("zod").infer<typeof configSchema>} BootstrapPluginConfig */

/**
 * The entry's `config.connectPort` is the Connect member's pinned port, the
 * origin the claim route accepts. `TICKET_LANDIA_CONNECT_PORT` wins, for a
 * stack started with `--connect-port`.
 * @param {BootstrapPluginConfig} config
 * @returns {import("@powerhousedao/host-core").HostPlugin<{ transformServerOptions: (options: unknown, ctx: BootstrapContext) => Promise<unknown> }, BootstrapPluginConfig>}
 */
export default (config) => ({
  name: "ticket-landia-bootstrap",
  appliesTo: "switchboard",
  enforce: "pre",
  configSchema,
  hooks: {
    transformServerOptions: async (options, ctx) => {
      const dir = installDir();
      process.env.TICKET_LANDIA_CONNECT_PORT ||= String(config.connectPort);
      bootstrap({
        dir,
        env: process.env,
        keychain: await keychainSecretStore(dir),
        config: ctx.config,
        options: ctx.options,
        logger: ctx.logger,
      });
      if (ctx.renown) {
        Reflect.set(globalThis, HOST_RENOWN, ctx.renown);
      }
      return options;
    },
  },
});
