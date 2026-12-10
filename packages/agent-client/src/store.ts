/**
 * Where the bridge keeps its agent (10 "The bridge"): one key per server,
 * in `<config>/servers/<server>.json` with mode 0600 and the workspaces the
 * key may work in, and the key itself in the OS keychain, or in that file
 * where there is no keychain or a config directory was named (tests never
 * touch the keychain). Files a bridge before account-level agents wrote,
 * one per workspace in `<config>/agents/<slug>.json`, keep working.
 */
import {
  chmodSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import type * as keyringModule from "@napi-rs/keyring";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Access } from "./schema.js";

type Jwk = Record<string, unknown>;
export type KeyPair = { publicKey: Jwk; privateKey: Jwk };

/** A workspace the agent may work in, and its access level there. */
export type AgentWorkspace = {
  id: string;
  name: string;
  slug: string;
  access: Access;
  projects: { key: string; name: string }[];
};

export type Connection = {
  serverUrl: string;
  agentId: string;
  /** The member the agent acts for; the bearer token names this address. */
  address: string;
  /** What the server last said; `serve` asks again for a slug it doesn't list. */
  workspaces: AgentWorkspace[];
  /** "keychain", or the key pair itself. */
  key: "keychain" | KeyPair;
  /** The keychain entry's account name. */
  keyAccount: string;
  pairedAt: string;
  /** Where this connection is stored. */
  path: string;
};

/** A per-workspace file of a bridge before account-level agents. */
type LegacyConnection = Omit<
  Connection,
  "workspaces" | "keyAccount" | "path"
> & {
  workspace: { id: string; name: string; slug: string };
  access: Access;
  projects: { key: string; name: string }[];
};

export type StoreOptions = {
  /** Defaults to `~/.config/issueyard`. Naming one keeps keys in files. */
  configDir?: string;
};

const SERVICE = "issueyard-mcp";

export function configDir(options: StoreOptions): string {
  return options.configDir ?? join(homedir(), ".config", "issueyard");
}

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

function cacheFile(options: StoreOptions, slug: string): string {
  if (!SLUG.test(slug)) throw new Error(`"${slug}" isn't a workspace slug.`);
  return join(configDir(options), "agents", `${slug}.tools.json`);
}

/** `http://127.0.0.1:7879` → `127-0-0-1-7879`. */
function serverFile(options: StoreOptions, serverUrl: string): string {
  const { host } = new URL(serverUrl);
  const name = host.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return join(configDir(options), "servers", `${name}.json`);
}

function writePrivate(path: string, value: unknown): void {
  mkdirSync(join(path, ".."), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

function readJson(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

function listJson(dir: string): string[] {
  try {
    return readdirSync(dir)
      .filter((name) => name.endsWith(".json") && !name.endsWith(".tools.json"))
      .map((name) => join(dir, name));
  } catch {
    return [];
  }
}

type Keyring = typeof keyringModule;

async function keyring(options: StoreOptions): Promise<Keyring | undefined> {
  if (options.configDir) return undefined;
  try {
    return await import("@napi-rs/keyring");
  } catch {
    return undefined;
  }
}

/** Saves the agent paired with a server; the key goes to the keychain when there is one. */
export async function saveConnection(
  options: StoreOptions,
  connection: Omit<Connection, "key" | "keyAccount" | "path">,
  keys: KeyPair,
): Promise<{ path: string; keychain: boolean }> {
  const ring = await keyring(options);
  const keyAccount = `${new URL(connection.serverUrl).origin}#agent`;
  let key: Connection["key"] = keys;
  if (ring) {
    try {
      new ring.Entry(SERVICE, keyAccount).setPassword(JSON.stringify(keys));
      key = "keychain";
    } catch {
      key = keys;
    }
  }
  const path = serverFile(options, connection.serverUrl);
  writePrivate(path, { ...connection, key, keyAccount });
  return { path, keychain: key === "keychain" };
}

/** Stores the workspaces the server named for a connection's key; an older bridge's file stays as it is. */
export function saveWorkspaces(
  connection: Connection,
  workspaces: AgentWorkspace[],
): Connection {
  const next = { ...connection, workspaces };
  if (!isLegacy(readJson(connection.path))) {
    const { path, ...stored } = next;
    writePrivate(path, stored);
  }
  return next;
}

function isLegacy(value: unknown): value is LegacyConnection {
  return (
    typeof value === "object" &&
    value !== null &&
    "workspace" in value &&
    !("workspaces" in value)
  );
}

function fromLegacy(legacy: LegacyConnection, path: string): Connection {
  return {
    serverUrl: legacy.serverUrl,
    agentId: legacy.agentId,
    address: legacy.address,
    workspaces: [
      { ...legacy.workspace, access: legacy.access, projects: legacy.projects },
    ],
    key: legacy.key,
    keyAccount: `${new URL(legacy.serverUrl).origin}#${legacy.workspace.slug}`,
    pairedAt: legacy.pairedAt,
    path,
  };
}

/** Every agent this machine holds: one per server, then the per-workspace files of older bridges. */
export function loadConnections(options: StoreOptions): Connection[] {
  const servers = listJson(join(configDir(options), "servers")).flatMap(
    (path) => {
      const stored = readJson(path) as Omit<Connection, "path"> | undefined;
      return stored?.serverUrl ? [{ ...stored, path }] : [];
    },
  );
  const legacy = listJson(join(configDir(options), "agents")).flatMap(
    (path) => {
      const stored = readJson(path);
      return isLegacy(stored) ? [fromLegacy(stored, path)] : [];
    },
  );
  return [...servers, ...legacy];
}

/** The connection whose key works in `slug`, and that workspace. */
export function loadWorkspace(
  options: StoreOptions,
  slug: string,
): { connection: Connection; workspace: AgentWorkspace } | undefined {
  for (const connection of loadConnections(options)) {
    const workspace = connection.workspaces.find(
      (entry) => entry.slug === slug,
    );
    if (workspace) return { connection, workspace };
  }
  return undefined;
}

export async function loadKeys(
  options: StoreOptions,
  connection: Connection,
): Promise<KeyPair> {
  if (connection.key !== "keychain") return connection.key;
  const ring = await keyring(options);
  const stored = ring
    ? new ring.Entry(SERVICE, connection.keyAccount).getPassword()
    : null;
  if (!stored)
    throw new Error(
      `The agent key for ${new URL(connection.serverUrl).origin} isn't in the keychain. Pair this machine again.`,
    );
  return JSON.parse(stored) as KeyPair;
}

/** The workspaces this machine's agents may work in, by slug. */
export function pairedWorkspaces(options: StoreOptions): string[] {
  return [
    ...new Set(
      loadConnections(options).flatMap((connection) =>
        connection.workspaces.map((workspace) => workspace.slug),
      ),
    ),
  ];
}

/** The last `tools/list` the server answered, for when it is unreachable. */
export function saveToolCache(
  options: StoreOptions,
  slug: string,
  tools: unknown,
): void {
  writePrivate(cacheFile(options, slug), tools);
}

export function loadToolCache(options: StoreOptions, slug: string): unknown {
  try {
    return JSON.parse(readFileSync(cacheFile(options, slug), "utf8"));
  } catch {
    return undefined;
  }
}
