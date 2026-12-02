import type {
  IProcessorHostModule,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import type { PHDocumentHeader } from "document-model";
import { TicketIndex } from "./processor.js";

export const ticketIndexFactoryBuilder: ProcessorFactoryBuilder =
  (module: IProcessorHostModule) => async (driveHeader: PHDocumentHeader) => {
    // Create a namespace for the processor and the provided drive id
    const namespace = TicketIndex.getNamespace(driveHeader.id);

    // Create a namespaced db for the processor
    const store =
      await module.relationalDb.createNamespace<TicketIndex>(namespace);

    // Create a filter for the processor. An omitted field matches every value.
    // Only `documentId` honours "*", so "*" elsewhere would match nothing.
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

    // The drive id lets the processor drop its namespace on the drive's deletion
    const processor = new TicketIndex(namespace, filter, store, driveHeader.id);

    // Run the processor's migrations. Nothing in the runtime calls this, so
    // without it the first write hits a database with no tables.
    await processor.initAndUpgrade();

    return [
      {
        processor,
        filter,
      },
    ];
  };
