/**
 * 10 "Errors": a list answers `unavailable` while the index is more than
 * 30 seconds behind. A watcher beside the index notes each ticket
 * operation the reactor applied; a noted operation that the index's
 * `head_operation_index` still doesn't cover 30 seconds later means the
 * index is behind (slow, or stopped on an error).
 */
import {
  deletedDocumentId,
  type IProcessor,
} from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { applied } from "../shared/index.js";

export const INDEX_LAG_MS = 30_000;
/** Operations kept per document until the index covers them. */
const PER_DOCUMENT = 64;

type Noted = { index: number; at: number };

export class IndexLag {
  private readonly byDrive = new Map<string, Map<string, Noted[]>>();

  note(driveId: string, documentId: string, index: number, at: number) {
    let documents = this.byDrive.get(driveId);
    if (!documents) this.byDrive.set(driveId, (documents = new Map()));
    const noted = documents.get(documentId) ?? [];
    noted.push({ index, at });
    documents.set(documentId, noted.slice(-PER_DOCUMENT));
  }

  /** A deleted document has nothing left for the index to catch up on. */
  forget(driveId: string, documentId: string) {
    this.byDrive.get(driveId)?.delete(documentId);
  }

  /**
   * Whether an operation noted in these drives more than 30 s before `now`
   * is still missing from the index. `heads` reads the index's
   * `head_operation_index` of the documents; covered operations are dropped.
   */
  async behind(
    driveIds: readonly string[],
    now: number,
    heads: (documentIds: string[]) => Promise<Map<string, number>>,
  ): Promise<boolean> {
    for (const driveId of new Set(driveIds)) {
      const documents = this.byDrive.get(driveId);
      if (!documents?.size) continue;
      const known = await heads([...documents.keys()]);
      let late = false;
      for (const [documentId, noted] of documents) {
        const head = known.get(documentId) ?? -1;
        const open = noted.filter((entry) => entry.index > head);
        if (open.length === 0) documents.delete(documentId);
        else documents.set(documentId, open);
        if (open.some((entry) => now - entry.at > INDEX_LAG_MS)) late = true;
      }
      if (late) return true;
    }
    return false;
  }
}

let shared: IndexLag | undefined;

/** The process's watcher state, which the list tools read. */
export function indexLag(): IndexLag {
  return (shared ??= new IndexLag());
}

/** Notes the applied ticket operations of one drive, as the index receives them. */
export class IndexWatch implements IProcessor {
  private readonly driveId: string;
  private readonly lag: IndexLag;
  private readonly now: () => number;

  constructor(driveId: string, lag = indexLag(), now = Date.now) {
    this.driveId = driveId;
    this.lag = lag;
    this.now = now;
  }

  onOperations(operations: OperationWithContext[]): Promise<void> {
    for (const entry of operations) {
      const deleted = deletedDocumentId(entry);
      if (deleted !== undefined) this.lag.forget(this.driveId, deleted);
      else if (entry.context.scope === "global" && applied(entry))
        this.lag.note(
          this.driveId,
          entry.context.documentId,
          entry.operation.index,
          this.now(),
        );
    }
    return Promise.resolve();
  }

  onDisconnect(): Promise<void> {
    return Promise.resolve();
  }
}
