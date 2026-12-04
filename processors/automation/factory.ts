import type {
  IProcessorHostModule,
  IRelationalDb,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import type { PHDocumentHeader } from "document-model";
import {
  applied,
  documentViewReader,
  globalOperations,
  WorkspaceDirectory,
  type DocumentReader,
  type DocumentSource,
} from "../shared/index.js";
import { indexLookups } from "../ticket-index/index.js";
import { Automation } from "./processor.js";
import {
  AutomationService,
  type AutomationDB,
  type Documents,
  type ProjectSettings,
} from "./service.js";

const NAMESPACE = Automation.getNamespace("");

/** The store `opened` belongs to: a restart in one process brings a new one. */
let openedFor: unknown;

let opened:
  | Promise<{ db: IRelationalDb<AutomationDB>; service: AutomationService }>
  | undefined;

/** Stops the daily jobs of the store before a restart in the same process. */
let stopDailyJobs: (() => void) | undefined;

/** The jobs' reads of the documents, through the reactor's read models. */
function documentsOf(read: DocumentReader, source: DocumentSource): Documents {
  const global = async <T>(id: string) =>
    (await read(id))?.state.global as T | undefined;
  return {
    async project(projectId) {
      const state = await global<{
        statuses?: ProjectSettings["statuses"];
        deletedStatuses?: ProjectSettings["deletedStatuses"];
        automation?: {
          autoArchive?: ProjectSettings["autoArchive"];
          agentStartedStatusId?: string | null;
        };
      }>(projectId);
      if (!state?.statuses || !state.automation?.autoArchive) return undefined;
      return {
        statuses: state.statuses,
        deletedStatuses: state.deletedStatuses ?? [],
        autoArchive: state.automation.autoArchive,
        agentStartedStatusId: state.automation.agentStartedStatusId ?? null,
      };
    },
    async parentOf(ticketId) {
      return (await global<{ parentId?: string | null }>(ticketId))?.parentId;
    },
    async projectIdOfTicket(ticketId) {
      return (await global<{ projectId?: string }>(ticketId))?.projectId;
    },
    async agentWasSet(ticketId, index) {
      const operations = await globalOperations(source, ticketId).catch(
        () => [],
      );
      const last = operations
        .filter(
          (operation) =>
            operation.index < index &&
            (operation.action.type === "SET_AGENT" ||
              operation.action.type === "CLEAR_AGENT") &&
            applied({ operation } as never),
        )
        .at(-1);
      return last?.action.type === "SET_AGENT";
    },
    async lastParentChange(ticketId) {
      const operations = await globalOperations(source, ticketId).catch(
        () => [],
      );
      const last = operations
        .filter(
          (operation) =>
            operation.action.type === "SET_PARENT" &&
            applied({ operation } as never),
        )
        .at(-1);
      return last
        ? {
            id: last.id,
            timestampUtcMs: last.timestampUtcMs,
            parentId:
              (last.action.input as { parentId?: string | null }).parentId ??
              null,
          }
        : undefined;
    },
  };
}

export const automationFactoryBuilder: ProcessorFactoryBuilder = (
  module: IProcessorHostModule,
) => {
  const reader = documentViewReader(module);
  const directory = new WorkspaceDirectory(reader);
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
      documentsOf(reader, module.read),
    );
    stopDailyJobs?.();
    stopDailyJobs = service.startDailyJobs();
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
        "ticket-landia/plan",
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
