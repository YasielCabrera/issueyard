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
import { indexLookups } from "../issue-index/index.js";
import { Automation, up } from "./processor.js";
import {
  AutomationService,
  type PushQueueHook,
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
    async prProject(projectId) {
      const state = await global<{
        statuses?: { id: string; category: string; isDefault: boolean }[];
        deletedStatuses?: { id: string; reassignTo: string }[];
        automation?: {
          prOpenedStatusId?: string | null;
          prMergedStatusId?: string | null;
          closeChildrenWhenParentCloses?: boolean;
        };
      }>(projectId);
      if (!state?.statuses) return undefined;
      return {
        statuses: state.statuses,
        deletedStatuses: state.deletedStatuses ?? [],
        prOpenedStatusId: state.automation?.prOpenedStatusId ?? null,
        prMergedStatusId: state.automation?.prMergedStatusId ?? null,
        closeChildrenWhenParentCloses:
          state.automation?.closeChildrenWhenParentCloses ?? false,
      };
    },
    async statusOf(issueId) {
      return (await global<{ statusId?: string }>(issueId))?.statusId;
    },
    async parentOf(issueId) {
      return (await global<{ parentId?: string | null }>(issueId))?.parentId;
    },
    async projectIdOfIssue(issueId) {
      return (await global<{ projectId?: string }>(issueId))?.projectId;
    },
    async agentWasSet(issueId, index) {
      const operations = await globalOperations(source, issueId).catch(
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
    async lastParentChange(issueId) {
      const operations = await globalOperations(source, issueId).catch(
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
    await up(db);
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
    service.pushQueue = (issueId, options) =>
      pushQueue?.(issueId, options) ?? Promise.resolve();
    return { db, service };
  })();
  const opening = opened;
  opening.catch(() => undefined);

  return async (driveHeader: PHDocumentHeader) => {
    const { db, service } = await opening;
    const filter: ProcessorFilter = {
      branch: ["main"],
      documentId: ["*"],
      // Rosters feed the roster sync job of the index subgraph.
      documentType: [
        "issueyard/project",
        "issueyard/issue",
        "issueyard/plan",
        "issueyard/initiative",
        "issueyard/dashboard",
        "powerhouse/reactor-group",
      ],
      scope: ["global", "document"],
    };
    const processor = new Automation(NAMESPACE, filter, db, driveHeader.id);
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

/** github-sync's push queue in this process; its factory registers it. */
let pushQueue: PushQueueHook | undefined;

/** Lets github-sync's `enqueuePush` follow the moves automation makes (08 "Push queue"). */
export function setGitHubPushQueue(hook: PushQueueHook | undefined): void {
  pushQueue = hook;
}

/**
 * `suppressPr(issueId, key)` (03, 08 "Automation"): github-sync records a
 * skip word through this, and never writes automation's tables itself.
 */
export async function suppressPr(issueId: string, key: string): Promise<void> {
  if (!opened) return;
  const { service } = await opened;
  await service.suppressPr(issueId, key);
}
