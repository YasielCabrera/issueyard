import type {
  IProcessorHostModule,
  IRelationalDb,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import type { PHDocumentHeader } from "document-model";
import {
  ROSTER_TYPE,
  documentViewReader,
  drivesOf,
  systemClock,
  type Clock,
} from "../shared/index.js";
import { startNotifierStore, stuckDocuments } from "./api.js";
import { NotifierEngine } from "./engine.js";
import { up } from "./migrations.js";
import { Notifier } from "./processor.js";
import type { DB } from "./schema.js";

const NAMESPACE = Notifier.getNamespace("");

/** The sync watch of 11 "How the notifier works" runs every hour. */
export const SYNC_WATCH_INTERVAL_MS = 60 * 60 * 1000;

/** The store `opened` belongs to: a restart in one process brings a new one. */
let openedFor: unknown;
let opened:
  | Promise<{ db: IRelationalDb<DB>; engine: NotifierEngine }>
  | undefined;
let stopWatch: (() => void) | undefined;

export const notifierFactoryBuilder: ProcessorFactoryBuilder = (
  module: IProcessorHostModule,
) => {
  if (openedFor !== module.relationalDb) {
    openedFor = module.relationalDb;
    opened = undefined;
  }
  opened ??= (async () => {
    const db = await module.relationalDb.createNamespace<DB>(NAMESPACE);
    // The first drives may arrive together. Run all CREATE TABLEs
    // through this one shared promise before starting the watch.
    await up(db);
    const view = documentViewReader(module);
    const engine = new NotifierEngine(
      db,
      {
        read: view,
        driveOf: async (documentId) => {
          try {
            return (await drivesOf(module, documentId))[0];
          } catch {
            return undefined;
          }
        },
      },
      systemClock,
      () => module.host?.key,
    );
    startNotifierStore(db, engine, systemClock);
    stopWatch?.();
    stopWatch = startSyncWatch(engine, systemClock);
    return { db, engine };
  })();
  const opening = opened;
  opening.catch(() => undefined);

  return async (driveHeader: PHDocumentHeader) => {
    const { db, engine } = await opening;
    const filter: ProcessorFilter = {
      branch: ["main"],
      documentId: ["*"],
      documentType: [
        "issueyard/workspace",
        "issueyard/project",
        "issueyard/issue",
        "issueyard/plan",
        ROSTER_TYPE,
      ],
      scope: ["global", "document"],
    };
    const processor = new Notifier(NAMESPACE, filter, db, driveHeader.id);
    processor.engine = engine;
    return [
      {
        processor,
        filter,
        startFrom: "current",
        replayState: "exact",
        id: "notifier",
      },
    ];
  };
};

/** Runs the engine's sync watch every hour on the clock seam, over what the subgraph's lister reports. */
export function startSyncWatch(
  engine: NotifierEngine,
  watchClock: Clock,
): () => void {
  let cancel: (() => void) | undefined;
  let stopped = false;
  const schedule = () => {
    cancel = watchClock.after(SYNC_WATCH_INTERVAL_MS, () => void run());
  };
  const run = async () => {
    try {
      await engine.syncWatch(await stuckDocuments());
    } catch {
      // The next hour tries again.
    }
    if (!stopped) schedule();
  };
  schedule();
  return () => {
    stopped = true;
    cancel?.();
  };
}
