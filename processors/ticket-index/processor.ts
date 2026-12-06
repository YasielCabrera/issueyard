import {
  deletedDocumentId,
  RelationalDbProcessor,
  type IRelationalDb,
  type ProcessorFilter,
} from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { messageOf } from "../shared/index.js";
import { up } from "./migrations.js";
import { NO_RESOLVER, Projection, type IndexResolver } from "./projection.js";
import type { DB } from "./schema.js";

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
  const turn = (chains.get(documentId) ?? Promise.resolve()).then(run);
  chains.set(documentId, turn);
  try {
    await turn;
  } finally {
    if (chains.get(documentId) === turn) chains.delete(documentId);
  }
}

/**
 * The `ticket-index` processor of 02 "Read path". Every drive's instance
 * writes the one namespace; `head_operation_index` makes the second write
 * of an operation a no-op. It never throws out of `onOperations`: an
 * operation it can't index goes to `index_errors`.
 */
export class TicketIndex extends RelationalDbProcessor<DB> {
  private readonly projection: Projection;
  private readonly instanceDrive: string;

  constructor(
    namespace: string,
    filter: ProcessorFilter,
    relationalDb: IRelationalDb<DB>,
    driveId: string,
    resolver: IndexResolver = NO_RESOLVER,
  ) {
    super(namespace, filter, relationalDb, driveId);
    this.instanceDrive = driveId;
    this.projection = new Projection(relationalDb, resolver);
  }

  override async onOperations(
    operations: OperationWithContext[],
  ): Promise<void> {
    for (const entry of operations) {
      await serially(entry.context.documentId, async () => {
        try {
          const deleted = deletedDocumentId(entry);
          if (deleted !== undefined)
            await this.projection.deleteDocument(
              deleted,
              entry.context.documentType,
            );
          else await this.projection.apply(entry);
        } catch (error) {
          await this.recordError(entry, error);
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
  }

  private async recordError(
    entry: OperationWithContext,
    error: unknown,
  ): Promise<void> {
    try {
      await this.relationalDb
        .insertInto("index_errors")
        .values({
          document_id: entry.context.documentId,
          drive_id: this.instanceDrive,
          operation_id: entry.operation.id,
          error: messageOf(error),
          at: new Date(),
        })
        .execute();
    } catch {
      // Nothing else holds the error when its table can't be written.
    }
  }

  onDisconnect(): Promise<void> {
    return Promise.resolve();
  }

  /** One namespace for every drive (02 "Processor instances"). */
  static override getNamespace(_driveId: string): string {
    return "TicketIndex";
  }

  override async initAndUpgrade(): Promise<void> {
    await up(this.relationalDb);
  }
}
