import type {
  IProcessorHostModuleBase,
  IRelationalDb,
  ProcessorRecord,
} from "@powerhousedao/shared/processors";
import { RelationalDbProcessor } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";

/**
 * `lock+claim`: the lock row decides which instance works, and the claim by
 * operation id decides whether the work runs (02 "Processor instances").
 * `claim`: every instance tries every operation and the claim alone decides.
 */
export type Mode = "lock+claim" | "claim";

export type DB = {
  processor_locks: { name: string; holder: string; heartbeat: number };
  claims: { operation_id: string; holder: string };
  work: {
    operation_id: string;
    holder: string;
    document_id: string;
    action_type: string;
    drive_by_indexer: string | null;
    drive_by_read_client: string | null;
  };
};

const NAMESPACE = "Q31Work";
const LOCK_NAME = "q31";
const LOCK_TTL_MS = 2000;
const DRIVE_TYPES = ["child", "drive/child"];

async function up(db: IRelationalDb<DB>): Promise<void> {
  await db.schema
    .createTable("processor_locks")
    .addColumn("name", "varchar(64)", (col) => col.primaryKey())
    .addColumn("holder", "varchar(255)", (col) => col.notNull())
    .addColumn("heartbeat", "bigint", (col) => col.notNull())
    .ifNotExists()
    .execute();
  await db.schema
    .createTable("claims")
    .addColumn("operation_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("holder", "varchar(255)", (col) => col.notNull())
    .ifNotExists()
    .execute();
  // No unique constraint: a second row for one operation is the failure Q31
  // looks for, so the table must be able to hold it.
  await db.schema
    .createTable("work")
    .addColumn("operation_id", "varchar(255)", (col) => col.notNull())
    .addColumn("holder", "varchar(255)", (col) => col.notNull())
    .addColumn("document_id", "varchar(255)", (col) => col.notNull())
    .addColumn("action_type", "varchar(64)", (col) => col.notNull())
    .addColumn("drive_by_indexer", "varchar(255)")
    .addColumn("drive_by_read_client", "varchar(255)")
    .ifNotExists()
    .execute();
}

/** What each instance saw, kept process-wide for the spike script. */
export type InstanceLog = {
  calls: number;
  operations: number;
  skippedNotHolder: number;
  claimed: number;
  alreadyClaimed: number;
  errors: string[];
  disconnected: boolean;
};

const LOG_KEY = "__ticketLandiaQ31Instances";
const DB_KEY = "__ticketLandiaQ31Db";

/** The namespace handle the factory opened, for the spike script to read. */
export function namespaceHandle(): IRelationalDb<DB> | undefined {
  return (globalThis as unknown as Record<string, IRelationalDb<DB>>)[DB_KEY];
}

export function instanceLogs(): Record<string, InstanceLog> {
  const holder = globalThis as unknown as Record<
    string,
    Record<string, InstanceLog>
  >;
  holder[LOG_KEY] ??= {};
  return holder[LOG_KEY];
}

function logOf(driveId: string): InstanceLog {
  const logs = instanceLogs();
  logs[driveId] ??= {
    calls: 0,
    operations: 0,
    skippedNotHolder: 0,
    claimed: 0,
    alreadyClaimed: 0,
    errors: [],
    disconnected: false,
  };
  return logs[driveId];
}

type DocumentIndexer = {
  getIncoming(
    documentId: string,
    types?: string[],
  ): Promise<{ results: { sourceId: string; relationshipType: string }[] }>;
};
type RelationshipReader = {
  getIncomingRelationshipEdges(
    targetIdentifier: string,
  ): Promise<{ results: { sourceId: string; relationshipType: string }[] }>;
};

export class Q31Work extends RelationalDbProcessor<DB> {
  private readonly driveId: string;
  private readonly mode: Mode;
  private readonly indexer: DocumentIndexer;
  private readonly read: RelationshipReader;

  constructor(
    namespace: string,
    db: IRelationalDb<DB>,
    driveId: string,
    mode: Mode,
    indexer: DocumentIndexer,
    read: RelationshipReader,
  ) {
    super(
      namespace,
      { documentType: ["ticket-landia/spike"], branch: ["main"] },
      db,
      driveId,
    );
    this.driveId = driveId;
    this.mode = mode;
    this.indexer = indexer;
    this.read = read;
  }

  static override getNamespace(_driveId: string): string {
    return NAMESPACE;
  }

  override async initAndUpgrade(): Promise<void> {
    await up(this.relationalDb);
  }

  /** Takes or keeps the lock row; true when this instance holds it now. */
  private async holdsLock(): Promise<boolean> {
    const now = Date.now();
    const row = await this.relationalDb
      .insertInto("processor_locks")
      .values({ name: LOCK_NAME, holder: this.driveId, heartbeat: now })
      .onConflict((oc) =>
        oc
          .column("name")
          .doUpdateSet({ holder: this.driveId, heartbeat: now })
          .where((eb) =>
            eb.or([
              eb("processor_locks.holder", "=", this.driveId),
              eb("processor_locks.heartbeat", "<", now - LOCK_TTL_MS),
            ]),
          ),
      )
      .returning("holder")
      .executeTakeFirst();
    return row?.holder === this.driveId;
  }

  private async driveOf(documentId: string) {
    const byIndexer = await this.indexer
      .getIncoming(documentId, DRIVE_TYPES)
      .then((page) => page.results[0]?.sourceId ?? null)
      .catch((error: Error) => `error: ${error.message}`);
    const byRead = await this.read
      .getIncomingRelationshipEdges(documentId)
      .then(
        (page) =>
          page.results.find((edge) =>
            DRIVE_TYPES.includes(edge.relationshipType),
          )?.sourceId ?? null,
      )
      .catch((error: Error) => `error: ${error.message}`);
    return { byIndexer, byRead };
  }

  override async onOperations(
    operations: OperationWithContext[],
  ): Promise<void> {
    const log = logOf(this.driveId);
    log.calls += 1;
    log.operations += operations.length;
    try {
      if (this.mode === "lock+claim" && !(await this.holdsLock())) {
        log.skippedNotHolder += operations.length;
        return;
      }
      for (const { operation, context } of operations) {
        if (context.documentType !== "ticket-landia/spike") {
          continue;
        }
        const drive = await this.driveOf(context.documentId);
        const claimed = await this.relationalDb
          .transaction()
          .execute(async (trx) => {
            const claim = await trx
              .insertInto("claims")
              .values({ operation_id: operation.id, holder: this.driveId })
              .onConflict((oc) => oc.column("operation_id").doNothing())
              .returning("operation_id")
              .executeTakeFirst();
            if (!claim) {
              return false;
            }
            await trx
              .insertInto("work")
              .values({
                operation_id: operation.id,
                holder: this.driveId,
                document_id: context.documentId,
                action_type: operation.action.type,
                drive_by_indexer: drive.byIndexer,
                drive_by_read_client: drive.byRead,
              })
              .execute();
            return true;
          });
        if (claimed) {
          log.claimed += 1;
        } else {
          log.alreadyClaimed += 1;
        }
      }
    } catch (error) {
      // Never throw: an escaping error marks the processor errored for good.
      log.errors.push(error instanceof Error ? error.message : String(error));
    }
  }

  override onDisconnect(): Promise<void> {
    logOf(this.driveId).disconnected = true;
    return Promise.resolve();
  }
}

export const processorFactory = (module: IProcessorHostModuleBase) => {
  const mode: Mode = process.env.Q31_MODE === "claim" ? "claim" : "lock+claim";
  const indexer = module.getReadModel<DocumentIndexer>("document-indexer");
  // `read` is on the host module (docs, How processors work), not on the base type.
  const { read } = module as unknown as { read: RelationshipReader };
  return async (driveHeader: { id: string }): Promise<ProcessorRecord[]> => {
    const db = await module.relationalDb.createNamespace<DB>(NAMESPACE);
    const processor = new Q31Work(
      NAMESPACE,
      db,
      driveHeader.id,
      mode,
      indexer,
      read,
    );
    await processor.initAndUpgrade();
    (globalThis as unknown as Record<string, IRelationalDb<DB>>)[DB_KEY] = db;
    logOf(driveHeader.id);
    return [
      {
        processor,
        filter: processor.filter,
        startFrom: "beginning",
        replayState: "operations",
        id: "q31-work",
      },
    ];
  };
};
