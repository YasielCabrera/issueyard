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
import { TicketIndex } from "./processor.js";
import {
  LATENCY_NAMESPACE,
  QueryLatency,
  upLatency,
  type LatencyDB,
} from "./query-latency.js";
import { indexLost, rebuildFromDocuments } from "./rebuild.js";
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
let rebuilt: Promise<void> | undefined;
/** The store `opened` belongs to: a restart in one process brings a new one. */
let openedFor: unknown;

/** The index subgraph's query timings, written once a minute (15 "Monitoring"). */
export const queryLatency = new QueryLatency();
let latencyStore: Promise<IRelationalDb<LatencyDB>> | undefined;
let flushing: ReturnType<typeof setInterval> | undefined;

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
    if (openedFor !== module.relationalDb) {
      openedFor = module.relationalDb;
      opened = undefined;
      rebuilt = undefined;
      latencyStore = undefined;
    }
    opened ??= module.relationalDb.createNamespace<DB>(NAMESPACE);
    const store = await opened;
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
        "ticket-landia/workspace",
        "ticket-landia/project",
        "ticket-landia/ticket",
        "ticket-landia/plan",
        "ticket-landia/initiative",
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
    // Once per process (02 "Recovery").
    // In the background: deliveries meanwhile are newer than the state the
    // rebuild writes, and a row's head index keeps the newer one.
    rebuilt ??= runRecovery(async () => {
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
        id: "ticket-index",
      },
    ];
  };

/**
 * Lookups the automation job reads from the index in this process
 * (02 "Read path": a processor reaches another through its index module).
 */
export const indexLookups = {
  async ticketsInStatus(projectId: string, statusId: string) {
    if (!opened) return [];
    return (await opened)
      .selectFrom("tickets")
      .select(["id", "sort_key"])
      .where("project_id", "=", projectId)
      .where("status_id", "=", statusId)
      .execute();
  },
  async ticketsWithLabel(projectId: string, labelId: string) {
    if (!opened) return [];
    return (await opened)
      .selectFrom("ticket_labels")
      .innerJoin("tickets", "tickets.id", "ticket_labels.ticket_id")
      .select("tickets.id")
      .where("tickets.project_id", "=", projectId)
      .where("ticket_labels.label_id", "=", labelId)
      .execute();
  },
  async relationsTo(ticketId: string) {
    if (!opened) return [];
    return (await opened)
      .selectFrom("ticket_relations")
      .innerJoin("tickets", "tickets.id", "ticket_relations.ticket_id")
      .select([
        "ticket_relations.ticket_id",
        "ticket_relations.id",
        "tickets.project_id",
      ])
      .where("ticket_relations.target_ticket_id", "=", ticketId)
      .execute();
  },
  async childrenOf(ticketId: string) {
    if (!opened) return [];
    return (await opened)
      .selectFrom("tickets")
      .select(["id", "project_id"])
      .where("parent_id", "=", ticketId)
      .execute();
  },
  /** The tickets in a project's cycle, for the cleanup after `DELETE_CYCLE` (09). */
  async ticketsInCycle(projectId: string, cycleId: string) {
    if (!opened) return [];
    return (await opened)
      .selectFrom("tickets")
      .select(["id", "project_id"])
      .where("project_id", "=", projectId)
      .where("cycle_id", "=", cycleId)
      .execute();
  },
  /** The tickets of an initiative across projects, for the cleanup after its deletion (09). */
  async ticketsInInitiative(initiativeId: string) {
    if (!opened) return [];
    return (await opened)
      .selectFrom("tickets")
      .select(["id", "project_id"])
      .where("initiative_id", "=", initiativeId)
      .execute();
  },
  async archiveCandidates() {
    if (!opened) return [];
    return archiveCandidates(await opened);
  },
  /** The ticket a key names in a workspace, the project key compared without case (08 "References"). */
  async ticketByKey(workspaceId: string, projectKey: string, number: number) {
    if (!opened) return undefined;
    const row = await (
      await opened
    )
      .selectFrom("ticket_keys")
      .innerJoin("projects", "projects.id", "ticket_keys.project_id")
      .select("ticket_keys.ticket_id")
      .where("projects.workspace_id", "=", workspaceId)
      .where((eb) =>
        eb(eb.fn("lower", ["projects.key"]), "=", projectKey.toLowerCase()),
      )
      .where("ticket_keys.number", "=", number)
      .where("ticket_keys.state", "!=", "DELETED")
      .executeTakeFirst();
    return row?.ticket_id;
  },
  /** The tickets that carry a link of this kind and key. */
  async ticketsWithLink(kind: string, key: string) {
    if (!opened) return [];
    const rows = await (
      await opened
    )
      .selectFrom("ticket_links")
      .select("ticket_id")
      .where("kind", "=", kind)
      .where("key", "=", key)
      .execute();
    return rows.map((row) => row.ticket_id);
  },
  /** A workspace's pull-request links whose snapshot isn't merged (08 "Links and snapshots"). */
  async openPullLinks(workspaceId: string) {
    if (!opened) return [];
    return (await opened)
      .selectFrom("ticket_links")
      .innerJoin("tickets", "tickets.id", "ticket_links.ticket_id")
      .innerJoin("projects", "projects.id", "tickets.project_id")
      .select(["ticket_links.ticket_id", "ticket_links.key"])
      .where("projects.workspace_id", "=", workspaceId)
      .where("ticket_links.kind", "=", "PULL_REQUEST")
      .where((eb) =>
        eb.or([
          eb("ticket_links.state", "is", null),
          eb("ticket_links.state", "!=", "merged"),
        ]),
      )
      .execute();
  },
};

/**
 * 05 "Archive": unarchived tickets in a closed category, with the later of
 * entering their status (the open `status_history` row) and their last
 * RESTORE (its `activity` row), which is when the auto-archive count starts.
 */
export async function archiveCandidates(db: Kysely<DB>) {
  const rows = await db
    .selectFrom("tickets")
    .innerJoin("status_history", (join) =>
      join
        .onRef("status_history.ticket_id", "=", "tickets.id")
        .on("status_history.left_at", "is", null),
    )
    .leftJoin(
      (eb) =>
        eb
          .selectFrom("activity")
          .select(["ticket_id", (e) => e.fn.max("at").as("restored_at")])
          .where("type", "=", "restore")
          .groupBy("ticket_id")
          .as("restores"),
      (join) => join.onRef("restores.ticket_id", "=", "tickets.id"),
    )
    .select([
      "tickets.id",
      "tickets.project_id",
      "tickets.status_category",
      "status_history.entered_at",
      "restores.restored_at",
    ])
    .where("tickets.archived_at", "is", null)
    .where("tickets.status_category", "in", ["COMPLETED", "CANCELED"])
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
