import type {
  IProcessorHostModuleBase,
  IRelationalDb,
  ProcessorRecord,
} from "@powerhousedao/shared/processors";
import { RelationalDbProcessor } from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { systemClock, type Clock } from "../../tests/harness/clock/index.js";
import { Spike } from "../q18/model/index.js";

/**
 * The shape 02 "Processor instances" gives the GitHub poller and the daily
 * automation: the factory's outer function, which the host calls once with
 * its module, starts one 60-second timer and registers one fixed-path
 * route. Each tick takes the lock row and writes with `module.dispatch`.
 * The per-drive function only returns a record.
 */
export const INTERVAL_MS = 60_000;
export const LOCK_TTL_MS = 90_000;
const NAMESPACE = "Q19Poller";
const LOCK_NAME = "q19-poller";

export type DB = {
  processor_locks: { name: string; holder: string; heartbeat: number };
  ticks: {
    seq: number;
    at: number;
    outcome: string;
    job_id: string | null;
  };
};

/** What the spike script reads, kept process-wide. */
export type Q19State = {
  /** Set by the spike script before the Switchboard starts. */
  clock?: Clock;
  /** The document each tick increments; set through the route. */
  target?: string;
  /** This process's name in the lock row. */
  holder: string;
  outerCalls: number;
  perDriveCalls: string[];
  timersStarted: number;
  routesRegistered: number;
  disconnects: string[];
  ticks: number;
  errors: string[];
  db?: IRelationalDb<DB>;
};

const KEY = "__ticketLandiaQ19";
export function q19State(): Q19State {
  const holder = globalThis as unknown as Record<string, Q19State | undefined>;
  holder[KEY] ??= {
    holder: "process-a",
    outerCalls: 0,
    perDriveCalls: [],
    timersStarted: 0,
    routesRegistered: 0,
    disconnects: [],
    ticks: 0,
    errors: [],
  };
  return holder[KEY];
}

async function up(db: IRelationalDb<DB>): Promise<void> {
  await db.schema
    .createTable("processor_locks")
    .addColumn("name", "varchar(64)", (col) => col.primaryKey())
    .addColumn("holder", "varchar(255)", (col) => col.notNull())
    .addColumn("heartbeat", "bigint", (col) => col.notNull())
    .ifNotExists()
    .execute();
  await db.schema
    .createTable("ticks")
    .addColumn("seq", "integer", (col) => col.notNull())
    .addColumn("at", "bigint", (col) => col.notNull())
    .addColumn("outcome", "varchar(255)", (col) => col.notNull())
    .addColumn("job_id", "varchar(255)")
    .ifNotExists()
    .execute();
}

/** Takes or refreshes the lock: free, already ours, or stale. */
async function takeLock(db: IRelationalDb<DB>, holder: string, now: number) {
  const row = await db
    .insertInto("processor_locks")
    .values({ name: LOCK_NAME, holder, heartbeat: now })
    .onConflict((oc) =>
      oc
        .column("name")
        .doUpdateSet({ holder, heartbeat: now })
        .where((eb) =>
          eb.or([
            eb("processor_locks.holder", "=", holder),
            eb("processor_locks.heartbeat", "<", now - LOCK_TTL_MS),
          ]),
        ),
    )
    .returning("holder")
    .executeTakeFirst();
  return row?.holder === holder;
}

async function tick(module: IProcessorHostModuleBase, db: IRelationalDb<DB>) {
  const state = q19State();
  const clock = state.clock ?? systemClock;
  const seq = ++state.ticks;
  const now = clock.nowMs();
  let outcome = "no target";
  let jobId: string | null = null;
  try {
    if (!(await takeLock(db, state.holder, now))) outcome = "lock held";
    else if (state.target) {
      const job = await module.dispatch.execute(state.target, "main", [
        Spike.actions.increment({ by: 1 }),
      ]);
      jobId = job.id;
      outcome = "dispatched";
    }
  } catch (error) {
    outcome = "error";
    state.errors.push(error instanceof Error ? error.message : String(error));
  }
  await db
    .insertInto("ticks")
    .values({ seq, at: now, outcome, job_id: jobId })
    .execute();
}

class Q19Instance extends RelationalDbProcessor<DB> {
  static override getNamespace(): string {
    return NAMESPACE;
  }
  private readonly driveId: string;
  constructor(db: IRelationalDb<DB>, driveId: string) {
    super(NAMESPACE, { documentType: ["ticket-landia/spike"] }, db);
    this.driveId = driveId;
  }
  override async initAndUpgrade(): Promise<void> {
    await up(this.relationalDb);
  }
  override async onOperations(_ops: OperationWithContext[]): Promise<void> {}
  override onDisconnect(): Promise<void> {
    q19State().disconnects.push(this.driveId);
    return Promise.resolve();
  }
}

export const processorFactory = (module: IProcessorHostModuleBase) => {
  const state = q19State();
  state.outerCalls += 1;
  const opened = (async () => {
    const db = await module.relationalDb.createNamespace<DB>(NAMESPACE);
    await up(db);
    state.db = db;
    return db;
  })();
  opened.catch((error: unknown) => state.errors.push(String(error)));

  // One timer per process, rescheduled after each tick.
  const clock = state.clock ?? systemClock;
  state.timersStarted += 1;
  const schedule = () => {
    clock.after(INTERVAL_MS, () => {
      void opened
        .then((db) => tick(module, db))
        .catch((error: unknown) => state.errors.push(String(error)))
        .finally(schedule);
    });
  };
  schedule();

  if (module.http) {
    module.http.post("q19/status", { auth: "public" }, async (request) => {
      const body = (await request.json()) as { target?: string };
      if (body.target) state.target = body.target;
      const db = await opened;
      const ticks = await db.selectFrom("ticks").selectAll().execute();
      return Response.json({
        target: state.target ?? null,
        ticks,
        outerCalls: state.outerCalls,
        perDriveCalls: state.perDriveCalls,
      });
    });
    state.routesRegistered += 1;
  }

  return async (driveHeader: { id: string }): Promise<ProcessorRecord[]> => {
    state.perDriveCalls.push(driveHeader.id);
    const db = await opened;
    const processor = new Q19Instance(db, driveHeader.id);
    await processor.initAndUpgrade();
    return [
      {
        processor,
        filter: processor.filter,
        startFrom: "current",
        id: "q19-poller",
      },
    ];
  };
};
