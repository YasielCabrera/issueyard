import { PGlite } from "@electric-sql/pglite";
import { Kysely } from "kysely";
import { PGliteDialect } from "kysely-pglite-dialect";
import { expect, it, vi } from "vitest";
import { replicaStatistics } from "../../hosts/desktop/plugins/replica-sync.js";

it("refreshes estimates during a large import without sampling payloads or changing rows", async () => {
  const pg = new PGlite();
  const db = new Kysely({ dialect: new PGliteDialect(pg) });
  const warn = vi.fn();
  const stats = replicaStatistics(db, { warn });
  try {
    await pg.exec(`
      CREATE SCHEMA reactor;
      CREATE TABLE reactor.document_collections AS
        SELECT n::text AS "documentId", 'drive' AS "collectionId",
          n AS "joinedOrdinal", null::bigint AS "leftOrdinal"
        FROM generate_series(1,512) AS n;
      CREATE TABLE reactor.operation_index_operations AS
        SELECT n AS ordinal, (n % 512 + 1)::text AS "documentId",
          CASE WHEN n % 8 = 0 THEN 'local' ELSE 'owner' END AS "sourceRemote",
          'main' AS branch, 'global' AS scope, 'edit-' || n AS action
        FROM generate_series(1,4096) AS n;
    `);
    const estimates = async () =>
      (
        await pg.query(`
        SELECT relname, reltuples::int AS rows FROM pg_class
        WHERE relnamespace = 'reactor'::regnamespace ORDER BY relname
      `)
      ).rows.map((r) => r.rows);
    const contents = async () =>
      Promise.all([
        pg.query("SELECT * FROM reactor.document_collections ORDER BY 1"),
        pg.query("SELECT * FROM reactor.operation_index_operations ORDER BY 1"),
      ]).then((results) => JSON.stringify(results.map((r) => r.rows)));
    await stats.received(0);
    expect(await estimates()).toEqual([512, 4096]);
    await pg.exec(`
      INSERT INTO reactor.operation_index_operations
        SELECT n, (n % 512 + 1)::text, 'owner', 'main', 'global', 'edit-' || n
        FROM generate_series(4097,24576) AS n;
    `);
    const before = await contents();
    await stats.received(1);
    expect(await estimates()).toEqual([512, 4096]);
    await stats.received(20479);
    expect(await estimates()).toEqual([512, 24576]);
    expect(await contents()).toBe(before);
    expect(
      (
        await pg.query(
          "SELECT attname FROM pg_stats WHERE schemaname = 'reactor' AND attname = 'action'",
        )
      ).rows,
    ).toEqual([]);
    expect(warn).not.toHaveBeenCalled();
  } finally {
    await stats.close();
    await db.destroy();
  }
});

it("coalesces concurrent imports and drains a failed refresh before closing", async () => {
  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  const db = {
    executeQuery: vi.fn(() => {
      started.resolve();
      return finish.promise;
    }),
  };
  const warn = vi.fn();
  const stats = replicaStatistics(db, { warn });
  void stats.received(0);
  await started.promise;
  void stats.received(20000);
  const drained = vi.fn();
  const closing = stats.close().then(drained);
  await Promise.resolve();
  expect(drained).not.toHaveBeenCalled();
  finish.reject(new Error("maintenance unavailable"));
  await closing;
  await stats.received(20000);
  expect(warn).toHaveBeenCalledOnce();
  expect(db.executeQuery).toHaveBeenCalledOnce();
  expect(drained).toHaveBeenCalledOnce();
});
