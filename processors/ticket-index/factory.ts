import type {
  IProcessorHostModule,
  IRelationalDb,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import type { PHDocumentHeader } from "document-model";
import { documentViewReader } from "../shared/index.js";
import type { IndexResolver } from "./projection.js";
import { TicketIndex } from "./processor.js";
import type { DB } from "./schema.js";

type DocumentIndexer = {
  getIncoming(
    documentId: string,
    types?: string[],
  ): Promise<{ results: { sourceId: string }[] }>;
};

/** Q31: the drive that holds a document, through the `document-indexer` read model. */
function resolverOf(module: IProcessorHostModule): IndexResolver {
  const indexer = module.getReadModel<DocumentIndexer>("document-indexer");
  return {
    driveOf: async (documentId) => {
      try {
        const incoming = await indexer.getIncoming(documentId, [
          "child",
          "drive/child",
        ]);
        return incoming.results[0]?.sourceId;
      } catch {
        return undefined;
      }
    },
    read: documentViewReader(module),
  };
}

const NAMESPACE = TicketIndex.getNamespace("");

let opened: Promise<IRelationalDb<DB>> | undefined;

/** The read side's status for `indexStatus`: errors the processor recorded. */
export async function indexErrors(documentIds?: readonly string[]) {
  if (!opened) return [];
  const db = await opened;
  let query = db
    .selectFrom("index_errors")
    .select(["document_id", "error", "at"])
    .orderBy("at", "desc")
    .limit(1);
  if (documentIds?.length)
    query = query.where("document_id", "in", documentIds);
  return query.execute();
}

export const ticketIndexFactoryBuilder: ProcessorFactoryBuilder =
  (module: IProcessorHostModule) => async (driveHeader: PHDocumentHeader) => {
    opened ??= module.relationalDb.createNamespace<DB>(NAMESPACE);
    const store = await opened;
    // Scope "document" carries DELETE_DOCUMENT and PURGE_DOCUMENT.
    const filter: ProcessorFilter = {
      branch: ["main"],
      documentId: ["*"],
      documentType: [
        "ticket-landia/workspace",
        "ticket-landia/project",
        "ticket-landia/ticket",
      ],
      scope: ["global", "document"],
    };
    const processor = new TicketIndex(
      NAMESPACE,
      filter,
      store,
      driveHeader.id,
      resolverOf(module),
    );
    await processor.initAndUpgrade();
    return [
      {
        processor,
        filter,
        startFrom: "beginning",
        replayState: "exact",
        id: "ticket-index",
      },
    ];
  };
