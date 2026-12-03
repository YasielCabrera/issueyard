import type { IReactorClient } from "@powerhousedao/reactor";
import { deriveDocumentId } from "@powerhousedao/shared/document-model";
import { createAction, type Action, type PHDocument } from "document-model";
import { createHash } from "node:crypto";
import { createRng } from "./rng.js";

/** Every seeded timestamp counts from here, so a seed never depends on the clock. */
export const SEED_EPOCH_MS = Date.parse("2026-01-01T00:00:00.000Z");

/** The M0 throwaway model, by type id. The seed never imports the model itself. */
export const SPIKE_DOCUMENT_TYPE = "ticket-landia/spike";

/**
 * Gives a new v2-required document this creation time and nonce, and the id
 * `deriveDocumentId` gives for them. The reactor checks that id against the
 * header, so the same time and nonce store the same id.
 */
export function pinHeader(
  document: PHDocument,
  createdAtUtcIso: string,
  nonce: string,
): PHDocument {
  const header = document.header as PHDocument["header"] & {
    sig: { nonce: string };
  };
  header.createdAtUtcIso = createdAtUtcIso;
  header.lastModifiedAtUtcIso = createdAtUtcIso;
  header.sig.nonce = nonce;
  header.id = deriveDocumentId({
    documentType: header.documentType,
    createdAtUtcIso,
    nonce,
    protocolVersions: header.protocolVersions ?? {},
  });
  return document;
}

/** The M0 datasets' header: the creation time counts from 2026-01-01 by index. */
export function seedHeader(
  document: PHDocument,
  seed: number,
  index: number,
): PHDocument {
  return pinHeader(
    document,
    new Date(SEED_EPOCH_MS + index * 1000).toISOString(),
    `seed-${seed}-${index}`,
  );
}

export type DocumentsInDriveResult = {
  count: number;
  firstIds: string[];
  /** Every id, in creation order. */
  ids: string[];
  /** sha256 over every id in creation order: equal digests mean equal ids. */
  idsDigest: string;
};

/**
 * M0 dataset for Q24: `count` documents in one drive. Streams: at most
 * `concurrency` creates are in flight, and only the digest grows with `count`.
 */
export async function seedDocumentsInDrive(
  client: IReactorClient,
  options: {
    driveId: string;
    seed: number;
    count: number;
    /** The first index, to seed a drive in several steps. */
    start?: number;
    documentType?: string;
    concurrency?: number;
    onProgress?: (created: number) => void;
  },
): Promise<DocumentsInDriveResult> {
  const digest = createHash("sha256");
  const firstIds: string[] = [];
  const concurrency = options.concurrency ?? 8;
  const ids: string[] = new Array<string>(concurrency);
  const all: string[] = [];
  const last = (options.start ?? 0) + options.count;
  for (let start = options.start ?? 0; start < last; start += concurrency) {
    const end = Math.min(start + concurrency, last);
    const created = await Promise.all(
      Array.from({ length: end - start }, async (_, offset) => {
        const index = start + offset;
        const document = seedHeader(
          await client.read.newDocument(
            options.documentType ?? SPIKE_DOCUMENT_TYPE,
            {
              name: `seed ${options.seed} #${index}`,
            },
          ),
          options.seed,
          index,
        );
        const handle = await client.write.drives.addFile(
          options.driveId,
          document,
        );
        await handle.written;
        return handle.documentId;
      }),
    );
    created.forEach((id, offset) => {
      ids[offset] = id;
      all.push(id);
      digest.update(`${id}\n`);
      if (firstIds.length < 5) firstIds.push(id);
    });
    options.onProgress?.(end);
  }
  return {
    count: options.count,
    firstIds,
    ids: all,
    idsDigest: digest.digest("hex"),
  };
}

/** Registry entries, as the throwaway model's ADD_ITEM inputs, in batches. */
export function* registryBatches(
  seed: number,
  count: number,
  batchSize = 250,
): Generator<Action[]> {
  const rng = createRng(seed);
  for (let start = 0; start < count; start += batchSize) {
    const batch: Action[] = [];
    for (let n = start; n < Math.min(start + batchSize, count); n++) {
      batch.push(
        createAction("ADD_ITEM", {
          id: `reg-${n}-${rng.id().slice(0, 6)}`,
          label: `#${n + 1}`,
        }),
      );
    }
    yield batch;
  }
}

/** M0 dataset: one document with `count` registry operations (P14, P32). */
export async function seedRegistryDocument(
  client: IReactorClient,
  options: {
    driveId: string;
    seed: number;
    count: number;
    onProgress?: (applied: number) => void;
  },
): Promise<{ documentId: string; operations: number }> {
  const document = seedHeader(
    await client.read.newDocument(SPIKE_DOCUMENT_TYPE, {
      name: `registry ${options.seed}`,
    }),
    options.seed,
    1_000_000,
  );
  const created = await client.write.drives.addFile(options.driveId, document);
  await created.readable;
  let applied = 0;
  for (const batch of registryBatches(options.seed, options.count)) {
    const handle = await client.write.execute(
      created.documentId,
      "main",
      batch,
    );
    await handle.written;
    applied += batch.length;
    options.onProgress?.(applied);
  }
  return { documentId: created.documentId, operations: applied };
}

/** The inputs of the Q17 fixtures, drawn from the seed. */
export function q17Inputs(seed: number) {
  const rng = createRng(seed);
  return {
    offlineEdits: {
      base: `base text ${rng.id()}`,
      first: `first offline edit ${rng.id()}`,
      second: `second offline edit ${rng.id()}`,
    },
    autosaves: (count: number) =>
      Array.from(
        { length: count },
        (_, n) => `autosave ${n + 1} ${rng.id().slice(0, 8)}`,
      ),
    comments: (count: number) =>
      Array.from({ length: count }, (_, n) => ({
        id: `comment-${n}-${rng.id().slice(0, 6)}`,
        label: `comment ${n + 1}`,
      })),
  };
}
