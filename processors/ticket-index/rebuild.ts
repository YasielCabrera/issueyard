/**
 * 02 "Recovery" for the index: the processor's cursor lives in the reactor
 * store, so a read-model store restored or emptied on its own leaves the
 * tables empty and nothing replays. When the index holds no workspace while
 * the reactor holds workspace documents, every workspace, project, ticket and
 * initiative is fed to the projection once, as a delivery of its last global
 * operation with its current state. The rows that follow from state come
 * back: tickets, keys, assignees, labels, relations, links, watchers, search
 * text, cycles, initiatives and the quarantine. Activity, status history and
 * cycle stretches need every operation's own state, which a document doesn't
 * keep; they restart from the rebuild.
 */
import type { OperationWithContext } from "document-model";
import {
  documentsOfType,
  globalOperations,
  type DocumentSource,
} from "../shared/index.js";
import { DOCUMENT_TYPES } from "../shared/index.js";
import type { IndexDb } from "./projection.js";

export type RebuildTarget = {
  onOperations(operations: OperationWithContext[]): Promise<void>;
};

/** Whether the index lost its tables: no workspace row, and documents exist. */
export async function indexLost(
  db: IndexDb,
  source: DocumentSource,
): Promise<boolean> {
  const row = await db
    .selectFrom("workspaces")
    .select("id")
    .limit(1)
    .executeTakeFirst();
  if (row) return false;
  return (await documentsOfType(source, DOCUMENT_TYPES.workspace)).length > 0;
}

/** Feeds every workspace, project, ticket and initiative to the index; returns how many. */
export async function rebuildFromDocuments(
  source: DocumentSource,
  index: RebuildTarget,
): Promise<number> {
  let fed = 0;
  for (const type of [
    DOCUMENT_TYPES.workspace,
    DOCUMENT_TYPES.project,
    DOCUMENT_TYPES.ticket,
    DOCUMENT_TYPES.initiative,
  ]) {
    for (const document of await documentsOfType(source, type)) {
      const operations = await globalOperations(source, document.header.id);
      const last = operations.at(-1);
      if (!last) continue;
      await index.onOperations([
        {
          operation: last,
          context: {
            documentId: document.header.id,
            documentType: type,
            scope: "global",
            branch: "main",
            ordinal: 0,
            resultingState: JSON.stringify(document.state),
          },
        },
      ]);
      fed += 1;
    }
  }
  return fed;
}
