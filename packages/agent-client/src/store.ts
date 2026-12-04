/**
 * Where the bridge keeps a paired workspace (10 "The bridge"): the
 * connection in `<config>/agents/<workspace>.json`, mode 0600, and the
 * agent key in the OS keychain, or in that file where there is no keychain
 * or a config directory was named (tests never touch the keychain).
 */
import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Access } from "./schema.js";

type Jwk = Record<string, unknown>;
export type KeyPair = { publicKey: Jwk; privateKey: Jwk };

export type Connection = {
  serverUrl: string;
  workspace: { id: string; name: string; slug: string };
  agentId: string;
  /** The member the agent acts for; the bearer token names this address. */
  address: string;
  access: Access;
  projects: { key: string; name: string }[];
  /** "keychain", or the key pair itself. */
  key: "keychain" | KeyPair;
  pairedAt: string;
};

export type StoreOptions = {
  /** Defaults to `~/.config/ticket-landia`. Naming one keeps keys in files. */
  configDir?: string;
};

const SERVICE = "ticket-landia-mcp";

export function configDir(options: StoreOptions): string {
  return options.configDir ?? join(homedir(), ".config", "ticket-landia");
}

function agentsDir(options: StoreOptions): string {
  return join(configDir(options), "agents");
}

function fileOf(options: StoreOptions, slug: string, suffix = ".json"): string {
  if (!/^[a-z0-9][a-z0-9-]{0,62}$/.test(slug))
    throw new Error(`"${slug}" isn't a workspace slug.`);
  return join(agentsDir(options), `${slug}${suffix}`);
}

function writePrivate(path: string, value: unknown): void {
  mkdirSync(join(path, ".."), { recursive: true, mode: 0o700 });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  chmodSync(path, 0o600);
}

type Keyring = {
  Entry: new (
    service: string,
    account: string,
  ) => { setPassword(value: string): void; getPassword(): string | null };
};

async function keyring(options: StoreOptions): Promise<Keyring | undefined> {
  if (options.configDir) return undefined;
  try {
    return (await import("@napi-rs/keyring")) as unknown as Keyring;
  } catch {
    return undefined;
  }
}

const account = (serverUrl: string, slug: string) =>
  `${new URL(serverUrl).origin}#${slug}`;

/** Saves a paired workspace; the key goes to the keychain when there is one. */
export async function saveConnection(
  options: StoreOptions,
  connection: Omit<Connection, "key">,
  keys: KeyPair,
): Promise<{ path: string; keychain: boolean }> {
  const ring = await keyring(options);
  let key: Connection["key"] = keys;
  if (ring) {
    try {
      new ring.Entry(SERVICE, account(connection.serverUrl, connection.workspace.slug)).setPassword(
        JSON.stringify(keys),
      );
      key = "keychain";
    } catch {
      key = keys;
    }
  }
  const path = fileOf(options, connection.workspace.slug);
  writePrivate(path, { ...connection, key });
  return { path, keychain: key === "keychain" };
}

export function loadConnection(
  options: StoreOptions,
  slug: string,
): Connection | undefined {
  try {
    return JSON.parse(readFileSync(fileOf(options, slug), "utf8")) as Connection;
  } catch {
    return undefined;
  }
}

export async function loadKeys(
  options: StoreOptions,
  connection: Connection,
): Promise<KeyPair> {
  if (connection.key !== "keychain") return connection.key;
  const ring = await keyring(options);
  const stored = ring
    ? new ring.Entry(SERVICE, account(connection.serverUrl, connection.workspace.slug)).getPassword()
    : null;
  if (!stored)
    throw new Error(
      `The key for ${connection.workspace.slug} isn't in the keychain. Pair this machine again.`,
    );
  return JSON.parse(stored) as KeyPair;
}

/** The workspaces this machine is paired with. */
export function pairedWorkspaces(options: StoreOptions): string[] {
  try {
    return readdirSync(agentsDir(options))
      .filter((name) => name.endsWith(".json") && !name.endsWith(".tools.json"))
      .map((name) => name.slice(0, -".json".length));
  } catch {
    return [];
  }
}

/** The last `tools/list` the server answered, for when it is unreachable. */
export function saveToolCache(options: StoreOptions, slug: string, tools: unknown): void {
  writePrivate(fileOf(options, slug, ".tools.json"), tools);
}

export function loadToolCache(options: StoreOptions, slug: string): unknown {
  try {
    return JSON.parse(readFileSync(fileOf(options, slug, ".tools.json"), "utf8"));
  } catch {
    return undefined;
  }
}
