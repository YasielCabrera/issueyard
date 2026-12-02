import type {
  IProcessor,
  IProcessorDispatch,
  IProcessorHostModuleBase,
  IRelationalDb,
  ProcessorRecord,
} from "@powerhousedao/shared/processors";
import { RelationalDbProcessor } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { Spike } from "../q18/model/index.js";

/** An item whose label starts with this asks the owner's bot to answer it. */
export const TRIGGER_PREFIX = "q27-trigger:";
export const ANSWER_LABEL = "answered by the bot";

export type DB = {
  index_claims: { operation_id: string };
  documents: {
    document_id: string;
    drive_id: string | null;
    counter: number;
    items: string;
    text: string;
    head_index: number;
  };
};

const NAMESPACE = "Q27Index";
const DRIVE_TYPES = ["child", "drive/child"];

type SpikeState = {
  counter: number;
  items: { id: string; label: string }[];
  text: string;
};

/** What each Switchboard's processors saw, keyed by the Switchboard's key. */
export type SwitchboardLog = {
  indexInstances: string[];
  received: Record<string, number>;
  receivedIds: Record<string, string[]>;
  /** Operations delivered again with an id already seen, at a new index. */
  redeliveredAtNewIndex: number;
  claimed: number;
  alreadyClaimed: number;
  stale: number;
  decisions: {
    operationId: string;
    documentId: string;
    storedKey: string;
    owns: boolean;
    dispatched: boolean;
    status: string | null;
    error: string | null;
  }[];
  errors: string[];
};

const LOG_KEY = "__ticketLandiaQ27";

type Shared = {
  logs: Record<string, SwitchboardLog>;
  dbs: Record<string, IRelationalDb<DB>>;
  handled: Set<string>;
};

function shared(): Shared {
  const holder = globalThis as unknown as Record<string, Shared>;
  holder[LOG_KEY] ??= { logs: {}, dbs: {}, handled: new Set() };
  return holder[LOG_KEY];
}

export function logOf(hostKey: string): SwitchboardLog {
  const logs = shared().logs;
  logs[hostKey] ??= {
    indexInstances: [],
    received: {},
    receivedIds: {},
    redeliveredAtNewIndex: 0,
    claimed: 0,
    alreadyClaimed: 0,
    stale: 0,
    decisions: [],
    errors: [],
  };
  return logs[hostKey];
}

/** The index namespace a Switchboard opened, for the script to read rows. */
export function indexDb(hostKey: string): IRelationalDb<DB> | undefined {
  return shared().dbs[hostKey];
}

function stateOf(context: OperationWithContext["context"]): SpikeState | null {
  if (!context.resultingState) {
    return null;
  }
  const parsed = JSON.parse(context.resultingState) as
    | SpikeState
    | { global?: SpikeState };
  return "counter" in parsed ? parsed : (parsed.global ?? null);
}

type DocumentIndexer = {
  getIncoming(
    documentId: string,
    types?: string[],
  ): Promise<{ results: { sourceId: string }[] }>;
};

async function up(db: IRelationalDb<DB>) {
  await db.schema
    .createTable("index_claims")
    .addColumn("operation_id", "varchar(255)", (col) => col.primaryKey())
    .ifNotExists()
    .execute();
  await db.schema
    .createTable("documents")
    .addColumn("document_id", "varchar(255)", (col) => col.primaryKey())
    .addColumn("drive_id", "varchar(255)")
    .addColumn("counter", "integer", (col) => col.notNull())
    .addColumn("items", "text", (col) => col.notNull())
    .addColumn("text", "text", (col) => col.notNull())
    .addColumn("head_index", "integer", (col) => col.notNull())
    .ifNotExists()
    .execute();
}

/**
 * The read-only index: one namespace for every drive, each operation claimed
 * by id and index, and one row per document kept at the state of its highest global
 * operation index, as `ticket-index` keeps `head_operation_index`.
 */
class Q27Index extends RelationalDbProcessor<DB> {
  readonly #hostKey: string;
  readonly #indexer: DocumentIndexer;

  constructor(
    db: IRelationalDb<DB>,
    driveId: string,
    hostKey: string,
    indexer: DocumentIndexer,
  ) {
    super(
      NAMESPACE,
      {
        documentType: ["ticket-landia/spike"],
        branch: ["main"],
        scope: ["global"],
      },
      db,
      driveId,
    );
    this.#hostKey = hostKey;
    this.#indexer = indexer;
  }

  static override getNamespace(): string {
    return NAMESPACE;
  }

  override async initAndUpgrade(): Promise<void> {
    await up(this.relationalDb);
  }

  override async onOperations(operations: OperationWithContext[]) {
    const log = logOf(this.#hostKey);
    try {
      for (const { operation, context } of operations) {
        const id = context.documentId;
        log.received[id] = (log.received[id] ?? 0) + 1;
        const seen = (log.receivedIds[id] ??= []);
        if (seen.includes(operation.id ?? "")) {
          log.redeliveredAtNewIndex += 1;
        }
        seen.push(operation.id ?? "");
        const state = stateOf(context);
        if (!state) {
          continue;
        }
        const drive = await this.#indexer
          .getIncoming(id, DRIVE_TYPES)
          .then((page) => page.results[0]?.sourceId ?? null)
          .catch(() => null);
        const row = {
          document_id: id,
          drive_id: drive,
          counter: state.counter,
          items: state.items
            .map((item) => `${item.id}=${item.label}`)
            .join("|"),
          text: state.text,
          head_index: operation.index,
        };
        const done = await this.relationalDb
          .transaction()
          .execute(async (trx) => {
            const claim = await trx
              .insertInto("index_claims")
              // A reshuffle delivers an operation again with its id at a new
              // index and a new resulting state, so the claim names both.
              .values({
                operation_id: `${operation.id ?? id}:${operation.index}`,
              })
              .onConflict((oc) => oc.column("operation_id").doNothing())
              .returning("operation_id")
              .executeTakeFirst();
            if (!claim) {
              return "already";
            }
            const written = await trx
              .insertInto("documents")
              .values(row)
              .onConflict((oc) =>
                oc
                  .column("document_id")
                  .doUpdateSet(row)
                  .where("documents.head_index", "<", operation.index),
              )
              .returning("document_id")
              .executeTakeFirst();
            return written ? "claimed" : "stale";
          });
        if (done === "already") {
          log.alreadyClaimed += 1;
        } else if (done === "stale") {
          log.stale += 1;
        } else {
          log.claimed += 1;
        }
      }
    } catch (error) {
      log.errors.push(error instanceof Error ? error.message : String(error));
    }
  }

  override onDisconnect(): Promise<void> {
    return Promise.resolve();
  }
}

/**
 * The authoritative processor: answers a trigger item with a bot operation,
 * but only when this Switchboard's key equals the owner key stored in the
 * document (`text`, standing in for `workspace.switchboard.appKey`).
 */
class Q27Bot implements IProcessor {
  readonly #hostKey: string;
  readonly #dispatch: IProcessorDispatch;

  constructor(hostKey: string, dispatch: IProcessorDispatch) {
    this.#hostKey = hostKey;
    this.#dispatch = dispatch;
  }

  async onOperations(operations: OperationWithContext[]): Promise<void> {
    const log = logOf(this.#hostKey);
    for (const { operation, context } of operations) {
      if (operation.action.type !== "ADD_ITEM" || operation.error) {
        continue;
      }
      if ((operation as { deniedReason?: string }).deniedReason) {
        continue;
      }
      const input = operation.action.input as { id: string; label: string };
      if (!input.label.startsWith(TRIGGER_PREFIX)) {
        continue;
      }
      const handledKey = `${this.#hostKey}|${operation.action.id}`;
      if (shared().handled.has(handledKey)) {
        continue;
      }
      shared().handled.add(handledKey);
      const storedKey = stateOf(context)?.text ?? "";
      const decision = {
        operationId: operation.id ?? "",
        documentId: context.documentId,
        storedKey,
        owns: storedKey === this.#hostKey,
        dispatched: false,
        status: null as string | null,
        error: null as string | null,
      };
      if (decision.owns) {
        try {
          const job = await this.#dispatch.execute(context.documentId, "main", [
            Spike.actions.renameItem({ id: input.id, label: ANSWER_LABEL }),
          ]);
          decision.dispatched = true;
          decision.status = job.status;
        } catch (error) {
          decision.error =
            error instanceof Error ? error.message : String(error);
        }
      }
      log.decisions.push(decision);
    }
  }

  async onDisconnect(): Promise<void> {}
}

export const processorFactory = (module: IProcessorHostModuleBase) => {
  const hostKey = module.host?.key ?? "no-host-key";
  const indexer = module.getReadModel<DocumentIndexer>("document-indexer");
  return async (driveHeader: { id: string }): Promise<ProcessorRecord[]> => {
    const db = await module.relationalDb.createNamespace<DB>(NAMESPACE);
    const index = new Q27Index(db, driveHeader.id, hostKey, indexer);
    await index.initAndUpgrade();
    shared().dbs[hostKey] = db;
    logOf(hostKey).indexInstances.push(driveHeader.id);
    return [
      {
        processor: index,
        filter: index.filter,
        startFrom: "beginning",
        id: "q27-index",
      },
      {
        processor: new Q27Bot(hostKey, module.dispatch),
        filter: {
          documentType: ["ticket-landia/spike"],
          scope: ["global"],
          branch: ["main"],
          documentId: ["*"],
        },
        startFrom: "beginning",
        id: "q27-bot",
      },
    ];
  };
};
