// Runs in the backup container. The Switchboard never imports this module.
import {
  createPrivateKey,
  createPublicKey,
  timingSafeEqual,
} from "node:crypto";
import {
  mkdir,
  readFile,
  writeFile,
  readdir,
  rename,
  rm,
  copyFile,
  stat,
  chown,
  chmod,
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { MemoryKeyStorage, RenownCryptoBuilder } from "@renown/sdk/node";
import { attachments, checksum } from "./attachments.ts";
import {
  connect,
  dropStages,
  dump,
  frozen,
  promote,
  stage,
  type Pair,
} from "./databases.ts";

process.umask(0o077);
const env = process.env;
const root = env.BACKUP_ROOT || "/backups",
  data = env.PH_USER_DATA_DIR || "/data";
const ph = join(data, ".ph");
const journal = join(data, ".issueyard-restore");
const names = (env.BACKUP_DATABASES || "reactor readmodel").trim().split(/\s+/);
const keys = [".keypair.json", ".renown.json"];
const begin = /^20\d{6}T\d{9}Z$/;
const store = attachments(data);
const read = async <T>(file: string): Promise<T> =>
  JSON.parse(await readFile(file, "utf8")) as T;
type Credential = {
  credentialSubject?: { id?: string };
  issuer?: { ethereumAddress?: string };
};
type KeyPair = NonNullable<ConstructorParameters<typeof MemoryKeyStorage>[0]>;
type Identity = { appKey: string; address: string; checksums: string[] };

function complete(pair?: Partial<KeyPair>): pair is KeyPair {
  return !!pair?.publicKey && !!pair.privateKey?.d;
}

async function identity(dir: string): Promise<Identity> {
  const { keyPair } = await read<{ keyPair?: Partial<KeyPair> }>(
    join(dir, keys[0]),
  );
  const account = await read<{
    user?: { credential?: Credential };
    credential?: Credential;
  }>(join(dir, keys[1]));
  const credential = account.user?.credential ?? account.credential;
  if (
    !complete(keyPair) ||
    !credential?.credentialSubject?.id ||
    !credential.issuer?.ethereumAddress
  )
    throw new Error("Incomplete Switchboard identity");
  const pub = createPublicKey({ format: "jwk", key: { ...keyPair.publicKey } });
  const actual = createPublicKey(
    createPrivateKey({ format: "jwk", key: { ...keyPair.privateKey } }),
  );
  if (
    !timingSafeEqual(
      pub.export({ format: "der", type: "spki" }),
      actual.export({ format: "der", type: "spki" }),
    )
  )
    throw new Error("The bot keypair does not match");
  const { did } = await new RenownCryptoBuilder()
    .withKeyPairStorage(new MemoryKeyStorage(keyPair))
    .build();
  if (
    did !== credential.credentialSubject.id ||
    (env.ISSUEYARD_HOME_APP_KEY && did !== env.ISSUEYARD_HOME_APP_KEY)
  )
    throw new Error("Wrong Switchboard app key");
  return {
    appKey: did,
    address: credential.issuer.ethereumAddress.toLowerCase(),
    checksums: await Promise.all(keys.map((key) => checksum(join(dir, key)))),
  };
}

function equal(actual: unknown, expected: unknown, message: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected))
    throw new Error(message);
}

type Manifest = {
  version: 1;
  created: string;
  identity: Identity;
  dumps: Awaited<ReturnType<typeof dump>>[];
  objects: Awaited<ReturnType<typeof store.inventory>>;
};

async function readManifest(dir: string): Promise<Manifest> {
  const file = join(dir, "manifest.json");
  equal(
    await checksum(file),
    (await readFile(file + ".sha256", "utf8")).trim(),
    "Bad manifest checksum",
  );
  const manifest = await read<Partial<Manifest> | null>(file);
  if (manifest?.version !== 1) throw new Error("Unsupported backup version");
  if (
    !Array.isArray(manifest.dumps) ||
    !manifest.objects ||
    !manifest.identity ||
    typeof manifest.created !== "string"
  )
    throw new Error("Incomplete backup manifest");
  equal(
    manifest.dumps.map((d) => d.name),
    names,
    "The backup must contain both expected databases",
  );
  return {
    version: 1,
    created: manifest.created,
    identity: manifest.identity,
    dumps: manifest.dumps,
    objects: manifest.objects,
  };
}

async function verify(
  admin: Awaited<ReturnType<typeof connect>>,
  dir: string,
  after?: (manifest: Manifest, pairs: Pair[]) => Promise<void>,
) {
  const manifest = await readManifest(dir);
  equal(await identity(dir), manifest.identity, "Invalid identity archive");
  await stage(admin, dir, manifest.dumps, async (required, pairs) => {
    await store.verify(dir, manifest.objects, required);
    await after?.(manifest, pairs);
  });
}
async function completed() {
  return (await readdir(root)).filter((stamp) => begin.test(stamp)).sort();
}

/** What a run that was killed left behind. The caller holds the lock and no
 * restore is unfinished, so nothing uses these. */
async function tidy(admin: Awaited<ReturnType<typeof connect>>) {
  await dropStages(admin, names);
  for (const name of await readdir(root))
    if (name.endsWith(".partial") && begin.test(name.slice(0, -8)))
      await rm(join(root, name), { recursive: true, force: true });
}

async function backup(admin: Awaited<ReturnType<typeof connect>>) {
  if (existsSync(journal)) throw new Error("A restore is in progress");
  await tidy(admin);
  const stamp = new Date().toISOString().replaceAll(/[-:.]/g, "");
  const dir = join(root, stamp + ".partial");
  await mkdir(dir);
  try {
    const owner = await identity(ph);
    for (const key of keys) await copyFile(join(ph, key), join(dir, key));
    // Most bytes are copied before the databases stop taking writes.
    const last = (await completed()).at(-1);
    await store.copy(dir, await store.inventory(), last && join(root, last));
    const manifest = await frozen(names, async (dbs) => {
      const objects = await store.inventory();
      const dumps = [];
      for (const [i, name] of names.entries())
        dumps.push(await dump(dbs[i], name, dir));
      await store.copy(dir, objects);
      equal(
        await store.inventory(),
        objects,
        "Uploads changed during backup. Retry at a quiet time.",
      );
      equal(await identity(ph), owner, "Bot identity changed during backup");
      return {
        version: 1,
        created: new Date().toISOString(),
        dumps,
        objects,
        identity: owner,
      };
    });
    const file = join(dir, "manifest.json");
    await writeFile(file, JSON.stringify(manifest, null, 2));
    await writeFile(file + ".sha256", await checksum(file));
    // A dump that cannot be read back is never published.
    await verify(admin, dir);
    await rename(dir, join(root, stamp));
    console.log("backup: " + stamp);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  const days = Number(env.BACKUP_KEEP_DAYS ?? 30);
  if (!Number.isInteger(days) || days < 1) return;
  // Keep the two newest verified sets even after a long outage.
  for (const old of (await completed()).slice(0, -2)) {
    const path = join(root, old);
    if (
      (await stat(path)).mtimeMs < Date.now() - days * 86400000 &&
      existsSync(join(path, "manifest.json.sha256"))
    )
      await rm(path, { recursive: true });
  }
}

async function prepareDataDir(path: string) {
  await mkdir(path, { recursive: true, mode: 0o700 });
  if (process.getuid?.() === 0) await chown(path, 1000, 1000);
}
async function installIdentity(from: string) {
  await prepareDataDir(ph);
  for (const key of keys) {
    const dest = join(ph, key);
    const tmp = dest + "." + crypto.randomUUID();
    await copyFile(join(from, key), tmp);
    await chmod(tmp, 0o600);
    if (process.getuid?.() === 0) await chown(tmp, 1000, 1000);
    await rename(tmp, dest);
  }
}

type Intent = { stamp: string; pairs: Pair[]; skipIdentity: boolean };
// A crash between the database commit and either identity rename leaves
// startup fenced. PostgreSQL object IDs tell the retry which side committed.
async function finish(admin: Awaited<ReturnType<typeof connect>>) {
  const { stamp, pairs, skipIdentity }: Intent = await read(journal);
  if (!begin.test(stamp)) throw new Error("Invalid restore marker");
  const current = await admin.query<{ oid: number; datname: string }>(
    "SELECT oid,datname FROM pg_database WHERE datname=ANY($1::text[])",
    [names],
  );
  const promoted = pairs.filter((p) =>
    current.rows.some((row) => row.oid === p.oid && row.datname === p.name),
  ).length;
  if (promoted !== 0 && promoted !== names.length)
    throw new Error("Ambiguous database promotion. Keep Switchboard stopped.");
  if (promoted) {
    if (!skipIdentity) {
      const dir = join(root, stamp);
      const manifest = await readManifest(dir);
      equal(
        await identity(dir),
        manifest.identity,
        "Identity mismatch after restart",
      );
      await installIdentity(dir);
      equal(
        await identity(ph),
        manifest.identity,
        "Identity installation failed",
      );
    }
    console.log(
      "restore: " +
        stamp +
        " (previous databases retained as " +
        pairs.map((pair) => pair.previous).join(", ") +
        ")",
    );
  }
  await rm(journal);
  return promoted > 0;
}

async function restore(
  admin: Awaited<ReturnType<typeof connect>>,
  requested: string,
  skipIdentity: boolean,
) {
  if (existsSync(journal) && (await finish(admin))) return;
  await tidy(admin);
  const stamp = requested === "latest" ? (await completed()).at(-1) : requested;
  if (!stamp || !begin.test(stamp))
    throw new Error(
      "No verified backup. Legacy archives are never promoted automatically.",
    );
  const dir = join(root, stamp);
  await verify(admin, dir, async (manifest, pairs) => {
    if (skipIdentity) await identity(ph);
    const active = await admin.query(
      "SELECT 1 FROM pg_stat_activity WHERE datname=ANY($1::text[]) LIMIT 1",
      [names],
    );
    if (active.rowCount)
      throw new Error(
        "Stop the Switchboard and all other database clients before restore",
      );
    await prepareDataDir(ph);
    await store.restore(dir, manifest.objects);
    const before = join(data, pairs[0].previous);
    await mkdir(before);
    for (const key of keys)
      if (existsSync(join(ph, key)))
        await copyFile(join(ph, key), join(before, key));
    const marker = journal + "." + crypto.randomUUID();
    await writeFile(marker, JSON.stringify({ stamp, pairs, skipIdentity }), {
      flush: true,
    });
    await rename(marker, journal);
    await promote(admin, pairs);
    await finish(admin);
  });
}

async function main() {
  const [action, requested = "latest", option, ...extra] =
    process.argv.slice(2);
  if (
    names.length !== 2 ||
    new Set(names).size !== 2 ||
    names.some(
      (name) =>
        !/^[a-z][a-z0-9_]{0,31}$/.test(name) ||
        ["postgres", "template0", "template1"].includes(name),
    )
  )
    throw new Error("Expected two distinct application databases");
  if (extra.length || (option && option !== "--without-identity"))
    throw new Error("Invalid restore options");
  await mkdir(root, { recursive: true });
  const db = await connect("postgres");
  try {
    const lock = await db.query<{ ok: boolean }>(
      "SELECT pg_try_advisory_lock(74829414) AS ok",
    );
    if (!lock.rows[0].ok)
      throw new Error("Another backup or restore is running");
    if (action === "backup") await backup(db);
    else if (action === "restore")
      await restore(db, requested, option === "--without-identity");
    else throw new Error("Expected backup or restore");
  } finally {
    await db.end();
    store.close();
  }
}
main().catch((error: unknown) => {
  console.error(
    "Issueyard recovery failed",
    error instanceof Error ? error.message : "unknown error",
  );
  process.exitCode = 1;
});
