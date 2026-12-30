/**
 * Reads whole documents and their operations through the reactor read
 * client, for the rebuilds of 02 "Recovery", which start from documents
 * rather than from deliveries.
 */
import type { IProcessorHostModuleBase } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { serialized } from "./serialized.js";

export type RecoveredDocument = {
  header: { id: string; documentType: string; createdAtUtcIso?: string };
  state: { global: unknown; auth?: unknown };
};

export type RecoveredOperation = OperationWithContext["operation"];

type Paged<T> = { results: T[]; nextCursor?: string | null };

/** The read client calls recovery uses, as `module.read` offers them. */
export type DocumentSource = {
  find(
    search: { type: string },
    view?: { branch?: string },
    paging?: { cursor: string; limit: number },
  ): Promise<unknown>;
  getOperations(
    documentId: string,
    view?: { branch?: string; scopes?: string[] },
    filter?: undefined,
    paging?: { cursor: string; limit: number },
  ): Promise<unknown>;
};

const PAGE = 500;

/** Every row of a paged listing; `stalled` throws when a cursor repeats. */
export async function everyPage<T>(
  page: (cursor: string) => Promise<unknown>,
  stalled = (): never => {
    throw new Error("A listing stopped advancing.");
  },
): Promise<T[]> {
  const out: T[] = [];
  let cursor = "";
  const seen = new Set<string>();
  for (;;) {
    const { results, nextCursor } = (await page(cursor)) as Paged<T>;
    out.push(...results);
    if (!nextCursor) return out;
    if (seen.has(nextCursor)) stalled();
    seen.add(nextCursor);
    cursor = nextCursor;
  }
}

export function documentsOfType(
  source: DocumentSource,
  type: string,
): Promise<RecoveredDocument[]> {
  return everyPage((cursor) =>
    source.find({ type }, { branch: "main" }, { cursor, limit: PAGE }),
  );
}

/** Q31: the drives that hold a document, through the `document-indexer` read model. */
export async function drivesOf(
  module: IProcessorHostModuleBase,
  documentId: string,
): Promise<string[]> {
  const indexer = module.getReadModel<{
    getIncoming(
      documentId: string,
      types: string[],
      paging: { cursor: string; limit: number },
    ): Promise<unknown>;
  }>("document-indexer");
  const edges = await everyPage<{ sourceId: string }>((cursor) =>
    indexer.getIncoming(documentId, ["child", "drive/child"], {
      cursor,
      limit: PAGE,
    }),
  );
  return [...new Set(edges.map((edge) => edge.sourceId))];
}

export function globalOperations(
  source: DocumentSource,
  documentId: string,
): Promise<RecoveredOperation[]> {
  return everyPage((cursor) =>
    source.getOperations(
      documentId,
      { branch: "main", scopes: ["global"] },
      undefined,
      { cursor, limit: PAGE },
    ),
  );
}

/**
 * Runs the rebuilds of 02 "Recovery" one after another: each holds the
 * read-model store's connection for long stretches, and two at once starve
 * the processors starting beside them.
 */
export function runRecovery<T>(task: () => Promise<T>): Promise<T> {
  return serialized("recovery", task);
}
