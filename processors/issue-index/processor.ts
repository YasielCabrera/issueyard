import {
  deletedDocumentId,
  RelationalDbProcessor,
  type IRelationalDb,
  type ProcessorFilter,
} from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { messageOf } from "../shared/index.js";
import { up } from "./migrations.js";
import {
  IndexDependencyPending,
  NO_RESOLVER,
  Projection,
  type IndexResolver,
} from "./projection.js";
import type { DB } from "./schema.js";
import { analyzeAfter } from "./statistics.js";

export type { DB } from "./schema.js";

const listeners = new Set<() => void>();

/**
 * Calls `listener` after each batch the index applies, in this process: the
 * index subgraph's `indexChanges` subscription wakes on it instead of
 * polling. Returns the function that removes the listener.
 */
export function onIndexChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** `index_changes` keeps a day of changes (03 "Index tables"). */
export const CHANGE_RETENTION_MS = 24 * 60 * 60 * 1000;

const chains = new Map<string, Promise<void>>();

/**
 * Every drive's instance receives the same operations at once, and the
 * projection reads a row's head before it rewrites the row's children, so two
 * instances on one document would both pass the head check and both insert.
 * One document's operations run one at a time across the instances.
 */
async function serially(documentId: string, run: () => Promise<void>) {
  const turn = (chains.get(documentId) ?? Promise.resolve()).then(run, run);
  chains.set(documentId, turn);
  try {
    await turn;
  } finally {
    if (chains.get(documentId) === turn) chains.delete(documentId);
  }
}

/**
 * Shared by every drive writing this index. A Reactor delivery can precede
 * the drive link, a project or its workspace. Preserve the exact snapshots
 * and their order even when the processor cursor advances before a restart.
 * The queue is private to this store. Its drive_id identifies the processor
 * that received the operation, never a source of membership or ownership.
 */
export class WaitingIndex {
  private readonly projection: Projection;
  private readonly db: IRelationalDb<DB>;
  private readonly blocked = new Set<string>();
  private loaded?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private stopped = false;
  private connected = 0;
  private retrying?: Promise<void>;
  private delay = 500;

  constructor(db: IRelationalDb<DB>, resolver: IndexResolver) {
    this.db = db;
    this.projection = new Projection(db, resolver);
  }

  start() {
    return (this.loaded ??= this.restore());
  }

  private async restore() {
    const rows = await this.db
      .selectFrom("index_waiting")
      .select("document_id")
      .distinct()
      .execute();
    for (const row of rows) this.blocked.add(row.document_id);
    this.schedule();
  }

  /** All drives share the queue. Only the last disconnect suspends it. */
  connect() {
    this.connected++;
    this.stopped = false;
    this.schedule();
    let released = false;
    return async () => {
      if (released) return;
      released = true;
      if (--this.connected === 0) {
        this.stop();
        await this.retrying;
      }
    };
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.timer);
    this.timer = undefined;
  }

  has(id: string) {
    return this.blocked.has(id);
  }

  async defer(entry: OperationWithContext, instance: string) {
    const document_id = entry.context.documentId;
    await this.db
      .insertInto("index_waiting")
      .values({
        document_id,
        operation_index: entry.operation.index,
        drive_id: instance,
        entry: JSON.stringify(entry),
      })
      .onConflict((oc) =>
        oc.columns(["document_id", "operation_index"]).doNothing(),
      )
      .execute();
    const known = this.blocked.has(document_id);
    this.blocked.add(document_id);
    if (!known && this.delay > 500) {
      // An older document that never gets its dependency must not slow this one.
      this.delay = 500;
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.schedule();
  }

  async discard(id: string) {
    if (!this.has(id)) return;
    await this.db
      .deleteFrom("index_waiting")
      .where("document_id", "=", id)
      .execute();
    this.blocked.delete(id);
  }

  private schedule() {
    if (this.stopped || this.timer || this.retrying || !this.blocked.size)
      return;
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.retrying = this.retry()
        .catch((error) => {
          console.warn("Unable to resume the issue index", messageOf(error));
        })
        .finally(() => {
          this.retrying = undefined;
          this.schedule();
        });
    }, this.delay);
    this.timer.unref();
  }

  async retry() {
    const stopped = () => this.stopped;
    const result = { advanced: false };
    this.delay = Math.min(30_000, this.delay * 2);
    for (const id of [...this.blocked]) {
      if (this.stopped) break;
      await serially(id, async () => {
        // Read under the delivery lock. A delete may have won this turn.
        if (!this.has(id) || this.stopped) return;
        const rows = await this.db
          .selectFrom("index_waiting")
          .selectAll()
          .where("document_id", "=", id)
          .orderBy("operation_index")
          .limit(100)
          .execute();
        for (const row of rows) {
          if (stopped()) return;
          const entry = JSON.parse(row.entry) as OperationWithContext;
          try {
            await this.projection.apply(entry);
          } catch (error) {
            if (error instanceof IndexDependencyPending) return;
            await recordError(this.db, row.drive_id, entry, error);
          }
          // A crash between apply and deletion is safe. The projection
          // checks its existing head before changing any dependent rows.
          await this.db
            .deleteFrom("index_waiting")
            .where("document_id", "=", id)
            .where("operation_index", "=", row.operation_index)
            .execute();
          result.advanced = true;
        }
        if (rows.length < 100) this.blocked.delete(id);
      });
    }
    if (result.advanced) {
      this.delay = 500;
      for (const listener of listeners) listener();
    }
  }
}

async function recordError(
  db: IRelationalDb<DB>,
  driveId: string,
  entry: OperationWithContext,
  error: unknown,
) {
  await db
    .insertInto("index_errors")
    .values({
      document_id: entry.context.documentId,
      drive_id: driveId,
      operation_id: entry.operation.id,
      error: messageOf(error),
      at: new Date(),
    })
    .execute();
}

/**
 * The `issue-index` processor of 02 "Read path". Every drive's instance
 * writes the one namespace; `head_operation_index` makes the second write
 * of an operation a no-op. It never throws out of `onOperations`: an
 * operation it can't index goes to `index_errors`.
 */
export class IssueIndex extends RelationalDbProcessor<DB> {
  private readonly projection: Projection;
  private readonly instanceDrive: string;
  private readonly waiting?: WaitingIndex;
  private readonly disconnect?: () => Promise<void>;

  constructor(
    namespace: string,
    filter: ProcessorFilter,
    relationalDb: IRelationalDb<DB>,
    driveId: string,
    resolver: IndexResolver = NO_RESOLVER,
    waiting?: WaitingIndex,
  ) {
    super(namespace, filter, relationalDb, driveId);
    this.instanceDrive = driveId;
    this.waiting = waiting;
    this.disconnect = waiting?.connect();
    this.projection = new Projection(relationalDb, resolver);
  }

  override async onOperations(
    operations: OperationWithContext[],
  ): Promise<void> {
    for (const entry of operations) {
      const deleted = deletedDocumentId(entry);
      const id = deleted ?? entry.context.documentId;
      await serially(id, async () => {
        try {
          if (deleted !== undefined) {
            await this.waiting?.discard(deleted);
            await this.projection.deleteDocument(
              deleted,
              entry.context.documentType,
            );
          } else if (
            this.waiting?.has(id) &&
            entry.context.scope === "global"
          ) {
            await this.waiting.defer(entry, this.instanceDrive);
          } else {
            try {
              await this.projection.apply(entry);
            } catch (error) {
              if (!(error instanceof IndexDependencyPending) || !this.waiting)
                throw error;
              await this.waiting.defer(entry, this.instanceDrive);
            }
          }
        } catch (error) {
          await recordError(
            this.relationalDb,
            this.instanceDrive,
            entry,
            error,
          ).catch(() => undefined);
        }
      });
    }
    for (const listener of listeners) listener();
    try {
      await this.relationalDb
        .deleteFrom("index_changes")
        .where("at", "<", new Date(Date.now() - CHANGE_RETENTION_MS))
        .execute();
    } catch {
      // Pruning is retried with the next batch.
    }
    await analyzeAfter(this.relationalDb, operations.length);
  }

  onDisconnect(): Promise<void> {
    return this.disconnect?.() ?? Promise.resolve();
  }

  /** One namespace for every drive (02 "Processor instances"). */
  static override getNamespace(_driveId: string): string {
    return "IssueIndex";
  }

  override async initAndUpgrade(): Promise<void> {
    await up(this.relationalDb);
  }
}
