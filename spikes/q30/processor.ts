import type {
  IProcessorHostModuleBase,
  IRelationalDb,
  ProcessorRecord,
} from "@powerhousedao/shared/processors";
import { RelationalDbProcessor } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";

export type Reservation = {
  key: string;
  source: string;
  reserved_at: string;
};
export type DB = { q30_reservations: Reservation };

const NAMESPACE = "Q30Reservations";

async function up(db: IRelationalDb<DB>): Promise<void> {
  await db.schema
    .createTable("q30_reservations")
    .addColumn("key", "varchar(255)", (col) => col.primaryKey())
    .addColumn("source", "varchar(64)", (col) => col.notNull())
    .addColumn("reserved_at", "varchar(64)", (col) => col.notNull())
    .ifNotExists()
    .execute();
}

/**
 * The processor whose namespace holds the table. It writes nothing in
 * `onOperations`: every row comes from `reserve`, which other code calls.
 */
export class Q30Reservations extends RelationalDbProcessor<DB> {
  static override getNamespace(_driveId: string): string {
    return NAMESPACE;
  }

  override async initAndUpgrade(): Promise<void> {
    await up(this.relationalDb);
  }

  override async onOperations(_ops: OperationWithContext[]): Promise<void> {}

  override async onDisconnect(): Promise<void> {}
}

/**
 * The write handle the factory opened. Module scope, so a subgraph that
 * imports this module in the same process reaches the same handle.
 */
let handle: IRelationalDb<DB> | undefined;

export type ReserveResult =
  | { ok: true; key: string; source: string }
  | { ok: false; key: string; error: string };

/**
 * Inserts a reservation in one transaction: refuses a taken key, as the
 * allocator's `reserveKey` and `reserveSlug` would.
 */
export async function reserve(
  key: string,
  source: string,
): Promise<ReserveResult> {
  if (!handle) {
    return { ok: false, key, error: "the factory hasn't opened the namespace" };
  }
  try {
    await handle.transaction().execute(async (trx) => {
      const taken = await trx
        .selectFrom("q30_reservations")
        .select("key")
        .where("key", "=", key)
        .executeTakeFirst();
      if (taken) {
        throw new Error(`Key ${key} is taken.`);
      }
      await trx
        .insertInto("q30_reservations")
        .values({ key, source, reserved_at: new Date().toISOString() })
        .execute();
    });
    return { ok: true, key, source };
  } catch (error) {
    return {
      ok: false,
      key,
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/** Whether the factory ran in this module instance. */
export function factoryOpened(): boolean {
  return handle !== undefined;
}

/**
 * The outer function runs once per process with the host module: it opens
 * the shared namespace, runs the migration, keeps the handle and mounts one
 * route. The inner function runs once per drive and only returns the record.
 */
export const processorFactory = (module: IProcessorHostModuleBase) => {
  const opened = (async () => {
    const db = await module.relationalDb.createNamespace<DB>(NAMESPACE);
    await up(db);
    handle = db;
    return db;
  })();
  // A failure surfaces in `reserve` and the record; never as an unhandled rejection.
  opened.catch(() => undefined);
  module.http?.post("q30/reservations", { auth: "public" }, async (request) => {
    await opened;
    const body = (await request.json()) as { key: string };
    const result = await reserve(body.key, "route");
    return Response.json(result, { status: result.ok ? 201 : 409 });
  });
  return async (driveHeader: { id: string }): Promise<ProcessorRecord[]> => {
    const db = await opened;
    const processor = new Q30Reservations(
      NAMESPACE,
      { documentType: ["ticket-landia/spike"], branch: ["main"] },
      db,
      driveHeader.id,
    );
    await processor.initAndUpgrade();
    return [
      {
        processor,
        filter: processor.filter,
        startFrom: "current",
        id: "q30-reservations",
      },
    ];
  };
};
