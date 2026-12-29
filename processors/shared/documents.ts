/**
 * Reads whole documents and their operations through the reactor read
 * client, for the rebuilds of 02 "Recovery", which start from documents
 * rather than from deliveries.
 */
import type { OperationWithContext } from "document-model";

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

async function all<T>(
  page: (cursor: string) => Promise<unknown>,
): Promise<T[]> {
  const out: T[] = [];
  let cursor = "";
  const seen = new Set<string>();
  for (;;) {
    const { results, nextCursor } = (await page(cursor)) as Paged<T>;
    out.push(...results);
    if (!nextCursor) return out;
    if (seen.has(nextCursor))
      throw new Error("A recovery listing stopped advancing.");
    seen.add(nextCursor);
    cursor = nextCursor;
  }
}

export function documentsOfType(
  source: DocumentSource,
  type: string,
): Promise<RecoveredDocument[]> {
  return all((cursor) =>
    source.find({ type }, { branch: "main" }, { cursor, limit: PAGE }),
  );
}

export function globalOperations(
  source: DocumentSource,
  documentId: string,
): Promise<RecoveredOperation[]> {
  return all((cursor) =>
    source.getOperations(
      documentId,
      { branch: "main", scopes: ["global"] },
      undefined,
      { cursor, limit: PAGE },
    ),
  );
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Runs the rebuilds of 02 "Recovery" one after another: each holds the
 * read-model store's connection for long stretches, and two at once starve
 * the processors starting beside them.
 */
export function runRecovery<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}
