import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { join } from "node:path";
import { Client } from "pg";
import { checksum } from "./attachments.ts";

const run = promisify(execFile);
const quote = (name: string) => '"' + name.replaceAll('"', '""') + '"';
type Inventory = { name: string; rows: string; content: string }[];
type Dump = { name: string; sha256: string; inventory: Inventory };
type Table = { schema: string; name: string };
const tableName = (t: Table) => quote(t.schema) + "." + quote(t.name);

export async function connect(database: string) {
  const db = new Client({ database, connectionTimeoutMillis: 12000 });
  await db.connect();
  return db;
}

async function tables(db: Client) {
  const { rows } =
    await db.query<Table>(`SELECT schemaname AS schema,tablename AS name FROM pg_tables
    WHERE schemaname NOT IN ('pg_catalog','information_schema') AND schemaname NOT LIKE 'pg_%'
    ORDER BY schemaname,tablename`);
  if (!rows.length) throw new Error("A required database is empty");
  return rows;
}

async function inventory(db: Client, required: Map<string, number>) {
  await db.query("SET TIME ZONE 'UTC'");
  const counts: Inventory = [];
  for (const table of await tables(db)) {
    const name = tableName(table);
    // Order-independent sanity check after pg_restore, including private rows.
    // The archive itself has a separate SHA-256 checksum.
    const { rows } = await db.query<{
      rows: string;
      content: string;
    }>(`SELECT count(*)::text AS rows,
      coalesce(sum(hashtextextended(to_jsonb(t)::text,0)::numeric),0)::text AS content FROM ${name} t`);
    counts.push({ name, ...rows[0] });
    if (table.name === "attachment" || table.name.endsWith("_attachment")) {
      const columns = await db.query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns WHERE table_schema=$1 AND table_name=$2`,
        [table.schema, table.name],
      );
      if (
        ["hash", "size_bytes", "status"].every((c) =>
          columns.rows.some((row) => row.column_name === c),
        )
      ) {
        const available = await db.query<{ hash: string; size_bytes: string }>(
          `SELECT hash,size_bytes FROM ${name} WHERE status='available'`,
        );
        for (const row of available.rows)
          required.set(row.hash, Number(row.size_bytes));
      }
    }
  }
  return counts;
}

// SHARE permits pg_dump's reads and ordinary app reads. No app write can
// cross the interval in which both databases and the byte store are copied.
export async function frozen<T>(
  names: string[],
  copy: (stores: Client[]) => Promise<T>,
) {
  const stores: Client[] = [];
  try {
    for (const name of names) {
      const db = await connect(name);
      stores.push(db);
      await db.query("BEGIN");
      await db.query("SET LOCAL lock_timeout='5s'");
      await db.query(
        "LOCK TABLE " +
          (await tables(db)).map(tableName).join(",") +
          " IN SHARE MODE",
      );
    }
    const result = await copy(stores);
    for (const db of stores) await db.query("SELECT 1");
    return result;
  } finally {
    await Promise.all(stores.map((db) => db.end()));
  }
}

export async function dump(db: Client, name: string, dir: string) {
  const file = join(dir, name + ".dump");
  const contents = await inventory(db, new Map());
  await run("pg_dump", [
    "--format=custom",
    "--lock-wait-timeout=5s",
    "--file",
    file,
    name,
  ]);
  return { name, sha256: await checksum(file), inventory: contents };
}

/** Drops the staged databases a killed run left. Never a live or `_before_` one. */
export async function dropStages(admin: Client, names: string[]) {
  const { rows } = await admin.query<{ datname: string }>(
    "SELECT datname FROM pg_database WHERE datname ~ $1",
    ["^(" + names.join("|") + ")_stage_[0-9a-f]{16}$"],
  );
  for (const { datname } of rows)
    await admin.query("DROP DATABASE IF EXISTS " + quote(datname));
}

export type Pair = {
  name: string;
  staged: string;
  previous: string;
  oid: number;
};
export async function stage<T>(
  admin: Client,
  dir: string,
  dumps: Dump[],
  verify: (required: Map<string, number>, pairs: Pair[]) => Promise<T>,
) {
  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 16);
  const pairs: Pair[] = [];
  const required = new Map<string, number>();
  try {
    for (const item of dumps) {
      const name = item.name;
      const file = join(dir, name + ".dump");
      if ((await checksum(file)) !== item.sha256)
        throw new Error("Bad checksum for " + name);
      const staged = name + "_stage_" + suffix;
      const previous = name + "_before_" + suffix;
      await admin.query(
        "CREATE DATABASE " + quote(staged) + " TEMPLATE template0",
      );
      const { rows } = await admin.query<{ oid: number }>(
        "SELECT oid FROM pg_database WHERE datname=$1",
        [staged],
      );
      pairs.push({ name, staged, previous, oid: rows[0].oid });
      await run("pg_restore", [
        "--exit-on-error",
        "--no-owner",
        "--dbname",
        staged,
        file,
      ]);
      const db = await connect(staged);
      try {
        if (
          JSON.stringify(await inventory(db, required)) !==
          JSON.stringify(item.inventory)
        )
          throw new Error("Staged database contents differ for " + name);
      } finally {
        await db.end();
      }
    }
    return await verify(required, pairs);
  } finally {
    // Only remove databases this invocation created. A promoted database
    // has a different name. No live or pre-restore database is ever dropped.
    for (const { staged } of pairs)
      await admin.query("DROP DATABASE IF EXISTS " + quote(staged));
  }
}

export async function promote(db: Client, pairs: Pair[]) {
  await db.query("BEGIN");
  try {
    for (const { name, staged, previous } of pairs) {
      const exists = await db.query(
        "SELECT 1 FROM pg_database WHERE datname=$1",
        [name],
      );
      if (exists.rowCount)
        await db.query(
          "ALTER DATABASE " + quote(name) + " RENAME TO " + quote(previous),
        );
      await db.query(
        "ALTER DATABASE " + quote(staged) + " RENAME TO " + quote(name),
      );
    }
    await db.query("COMMIT");
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
}
