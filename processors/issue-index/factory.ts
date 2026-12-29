import type {
  IProcessorHostModule,
  IRelationalDb,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import type { PHDocumentHeader } from "document-model";
import type { Kysely } from "kysely";
import { runRecovery } from "../shared/index.js";
import { documentViewReader } from "../shared/index.js";
import type { IndexResolver } from "./projection.js";
import { IssueIndex, WaitingIndex } from "./processor.js";
import { up } from "./migrations.js";
import {
  LATENCY_NAMESPACE,
  QueryLatency,
  upLatency,
  type LatencyDB,
} from "./query-latency.js";
import { repairDrives } from "./repair-drives.js";
import { indexLost, rebuildFromDocuments } from "./rebuild.js";
import type { DB } from "./schema.js";

type DocumentIndexer = {
  getIncoming(
    documentId: string,
    types?: string[],
    paging?: { cursor: string; limit: number },
  ): Promise<{ results: { sourceId: string }[]; nextCursor?: string }>;
};

/** Q31: the drive that holds a document, through the `document-indexer` read model. */
function resolverOf(module: IProcessorHostModule): IndexResolver {
  const indexer = module.getReadModel<DocumentIndexer>("document-indexer");
  return {
    driveOf: async (documentId) => {
      const seen = new Set<string>();
      const parents = new Set<string>();
      let cursor = "";
      for (;;) {
        const page = await indexer.getIncoming(
          documentId,
          ["child", "drive/child"],
          { cursor, limit: 500 },
        );
        for (const edge of page.results) parents.add(edge.sourceId);
        if (parents.size > 1)
          throw new Error(`More than one drive contains ${documentId}.`);
        if (!page.nextCursor) return parents.values().next().value;
        if (seen.has(page.nextCursor))
          throw new Error("The incoming drive listing did not finish.");
        seen.add(page.nextCursor);
        cursor = page.nextCursor;
      }
    },
    read: documentViewReader(module),
  };
}

const NAMESPACE = IssueIndex.getNamespace("");

let opened: Promise<IRelationalDb<DB>> | undefined;
let rebuilt: Promise<void> | undefined;
let waiting: WaitingIndex | undefined;
/** The store `opened` belongs to: a restart in one process brings a new one. */
let openedFor: unknown;

/** The index subgraph's query timings, written once a minute (15 "Monitoring"). */
export const queryLatency = new QueryLatency();
let latencyStore: Promise<IRelationalDb<LatencyDB>> | undefined;
let flushing: ReturnType<typeof setInterval> | undefined;

export async function waitForIndex() {
  if (opened) await opened;
}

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

export const issueIndexFactoryBuilder: ProcessorFactoryBuilder = (
  module: IProcessorHostModule,
) => {
  if (openedFor !== module.relationalDb) {
    waiting?.stop();
    waiting = undefined;
    openedFor = module.relationalDb;
    opened = undefined;
    rebuilt = undefined;
    latencyStore = undefined;
  }
  // A package user can ask for memberships before this Switchboard
  // has ever created a drive. Prepare the namespace before that query.
  const index = (opened ??= module.relationalDb
    .createNamespace<DB>(NAMESPACE)
    .then(async (store) => {
      await up(store);
      return store;
    }));
  index.catch(() => undefined);
  return async (driveHeader: PHDocumentHeader) => {
    const store = await index;
    latencyStore ??= module.relationalDb
      .createNamespace<LatencyDB>(LATENCY_NAMESPACE)
      .then(async (db) => {
        await upLatency(db);
        return db;
      });
    await latencyStore;
    flushing ??= setInterval(() => {
      // A failed write keeps the minutes for the next one.
      void latencyStore
        ?.then((db) => queryLatency.flush(db))
        .catch(() => undefined);
    }, 60_000);
    flushing.unref();
    // Scope "document" carries DELETE_DOCUMENT and PURGE_DOCUMENT.
    const filter: ProcessorFilter = {
      branch: ["main"],
      documentId: ["*"],
      documentType: [
        "issueyard/workspace",
        "issueyard/project",
        "issueyard/issue",
        "issueyard/plan",
        "issueyard/initiative",
      ],
      scope: ["global", "document"],
    };
    const resolver = resolverOf(module);
    waiting ??= new WaitingIndex(store, resolver);
    await waiting.start();
    const processor = new IssueIndex(
      NAMESPACE,
      filter,
      store,
      driveHeader.id,
      resolver,
      waiting,
    );
    // Once per process (02 "Recovery").
    // In the background: deliveries meanwhile are newer than the state the
    // rebuild writes, and a row's head index keeps the newer one.
    rebuilt ??= runRecovery(async () => {
      await repairDrives(store, resolver.driveOf.bind(resolver));
      if (await indexLost(store, module.read))
        await rebuildFromDocuments(module.read, processor);
    }).catch((error: unknown) =>
      console.warn(`Index rebuild from documents failed: ${String(error)}`),
    );
    return [
      {
        processor,
        filter,
        startFrom: "beginning",
        replayState: "exact",
        id: "issue-index",
      },
    ];
  };
};

/**
 * Lookups the automation job reads from the index in this process
 * (02 "Read path": a processor reaches another through its index module).
 */
export const indexLookups = {
  async issuesInStatus(projectId: string, statusId: string) {
    if (!opened) return [];
    return (await opened)
      .selectFrom("issues")
      .select(["id", "sort_key"])
      .where("project_id", "=", projectId)
      .where("status_id", "=", statusId)
      .execute();
  },
  async issuesWithLabel(projectId: string, labelId: string) {
    if (!opened) return [];
    return (await opened)
      .selectFrom("issue_labels")
      .innerJoin("issues", "issues.id", "issue_labels.issue_id")
      .select("issues.id")
      .where("issues.project_id", "=", projectId)
      .where("issue_labels.label_id", "=", labelId)
      .execute();
  },
  async relationsTo(issueId: string) {
    if (!opened) return [];
    return (await opened)
      .selectFrom("issue_relations")
      .innerJoin("issues", "issues.id", "issue_relations.issue_id")
      .select([
        "issue_relations.issue_id",
        "issue_relations.id",
        "issues.project_id",
      ])
      .where("issue_relations.target_issue_id", "=", issueId)
      .execute();
  },
  async childrenOf(issueId: string) {
    if (!opened) return [];
    return (await opened)
      .selectFrom("issues")
      .select(["id", "project_id"])
      .where("parent_id", "=", issueId)
      .execute();
  },
  /** The issues in a project's cycle, for the cleanup after `DELETE_CYCLE` (09). */
  async issuesInCycle(projectId: string, cycleId: string) {
    if (!opened) return [];
    return (await opened)
      .selectFrom("issues")
      .select(["id", "project_id"])
      .where("project_id", "=", projectId)
      .where("cycle_id", "=", cycleId)
      .execute();
  },
  /** The issues of an initiative across projects, for the cleanup after its deletion (09). */
  async issuesInInitiative(initiativeId: string) {
    if (!opened) return [];
    return (await opened)
      .selectFrom("issues")
      .select(["id", "project_id"])
      .where("initiative_id", "=", initiativeId)
      .execute();
  },
  async archiveCandidates() {
    if (!opened) return [];
    return archiveCandidates(await opened);
  },
  /** The issue a key names in a workspace, the project key compared without case (08 "References"). */
  async issueByKey(workspaceId: string, projectKey: string, number: number) {
    if (!opened) return undefined;
    const row = await (
      await opened
    )
      .selectFrom("issue_keys")
      .innerJoin("projects", "projects.id", "issue_keys.project_id")
      .select("issue_keys.issue_id")
      .where("projects.workspace_id", "=", workspaceId)
      .where((eb) =>
        eb(eb.fn("lower", ["projects.key"]), "=", projectKey.toLowerCase()),
      )
      .where("issue_keys.number", "=", number)
      .where("issue_keys.state", "!=", "DELETED")
      .executeTakeFirst();
    return row?.issue_id;
  },
  /** The issues that carry a link of this kind and key. */
  async issuesWithLink(kind: string, key: string) {
    if (!opened) return [];
    const rows = await (
      await opened
    )
      .selectFrom("issue_links")
      .select("issue_id")
      .where("kind", "=", kind)
      .where("key", "=", key)
      .execute();
    return rows.map((row) => row.issue_id);
  },
  /** A workspace's pull-request links whose snapshot isn't merged (08 "Links and snapshots"). */
  async openPullLinks(workspaceId: string) {
    if (!opened) return [];
    return (await opened)
      .selectFrom("issue_links")
      .innerJoin("issues", "issues.id", "issue_links.issue_id")
      .innerJoin("projects", "projects.id", "issues.project_id")
      .select(["issue_links.issue_id", "issue_links.key"])
      .where("projects.workspace_id", "=", workspaceId)
      .where("issue_links.kind", "=", "PULL_REQUEST")
      .where((eb) =>
        eb.or([
          eb("issue_links.state", "is", null),
          eb("issue_links.state", "!=", "merged"),
        ]),
      )
      .execute();
  },
};

/**
 * 05 "Archive": unarchived issues in a closed category, with the later of
 * entering their status (the open `status_history` row) and their last
 * RESTORE (its `activity` row), which is when the auto-archive count starts.
 */
export async function archiveCandidates(db: Kysely<DB>) {
  const rows = await db
    .selectFrom("issues")
    .innerJoin("status_history", (join) =>
      join
        .onRef("status_history.issue_id", "=", "issues.id")
        .on("status_history.left_at", "is", null),
    )
    .leftJoin(
      (eb) =>
        eb
          .selectFrom("activity")
          .select(["issue_id", (e) => e.fn.max("at").as("restored_at")])
          .where("type", "=", "restore")
          .groupBy("issue_id")
          .as("restores"),
      (join) => join.onRef("restores.issue_id", "=", "issues.id"),
    )
    .select([
      "issues.id",
      "issues.project_id",
      "issues.status_category",
      "status_history.entered_at",
      "restores.restored_at",
    ])
    .where("issues.archived_at", "is", null)
    .where("issues.status_category", "in", ["COMPLETED", "CANCELED"])
    .execute();
  return rows.map((row) => {
    const entered = new Date(row.entered_at);
    const restored = row.restored_at ? new Date(row.restored_at) : undefined;
    return {
      id: row.id,
      project_id: row.project_id,
      status_category: row.status_category,
      since: restored && restored > entered ? restored : entered,
    };
  });
}
