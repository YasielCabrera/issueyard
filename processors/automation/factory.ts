import type {
  IProcessorHostModule,
  IRelationalDb,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import type { PHDocumentHeader } from "document-model";
import { documentViewReader, WorkspaceDirectory } from "../shared/index.js";
import { indexLookups } from "../ticket-index/index.js";
import { Automation } from "./processor.js";
import { AutomationService, type AutomationDB } from "./service.js";

const NAMESPACE = Automation.getNamespace("");

/** The store `opened` belongs to: a restart in one process brings a new one. */
let openedFor: unknown;

let opened:
  | Promise<{ db: IRelationalDb<AutomationDB>; service: AutomationService }>
  | undefined;

export const automationFactoryBuilder: ProcessorFactoryBuilder = (
  module: IProcessorHostModule,
) => {
  const directory = new WorkspaceDirectory(documentViewReader(module));
  if (openedFor !== module.relationalDb) {
    openedFor = module.relationalDb;
    opened = undefined;
  }
  opened ??= (async () => {
    const db =
      await module.relationalDb.createNamespace<AutomationDB>(NAMESPACE);
    const service = new AutomationService(
      db,
      module.dispatch,
      {
        get hostKey() {
          return module.host?.key;
        },
        workspaceOfProject: (projectId) =>
          directory.workspaceOfProject(projectId),
        info: (workspaceId) => directory.info(workspaceId),
      },
      indexLookups,
    );
    return { db, service };
  })();
  opened.catch(() => undefined);

  return async (driveHeader: PHDocumentHeader) => {
    const { db, service } = await opened!;
    const filter: ProcessorFilter = {
      branch: ["main"],
      documentId: ["*"],
      // Rosters feed the roster sync job of the index subgraph.
      documentType: [
        "ticket-landia/project",
        "ticket-landia/ticket",
        "powerhouse/reactor-group",
      ],
      scope: ["global", "document"],
    };
    const processor = new Automation(NAMESPACE, filter, db, driveHeader.id);
    await processor.initAndUpgrade();
    processor.service = service;
    return [
      {
        processor,
        filter,
        startFrom: "current",
        replayState: "latest",
        id: "automation",
      },
    ];
  };
};
