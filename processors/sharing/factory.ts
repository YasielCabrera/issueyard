import type {
  IProcessorHostModule,
  ProcessorFactoryBuilder,
} from "@powerhousedao/reactor-browser";
import type { Kysely } from "kysely";
import { Sharing } from "./processor.js";
import type { DB } from "./schema.js";

const NAMESPACE = Sharing.getNamespace("");

/** The store `opened` belongs to: a restart in one process brings a new one. */
let openedFor: unknown;
let opened: Promise<Kysely<DB>> | undefined;

/** The tables this process opened, for the index subgraph's mutations (Q30). */
export async function sharing(): Promise<Kysely<DB>> {
  if (!opened)
    throw new Error(
      "Sharing hasn't started on this Switchboard, so it can't keep invites, devices or replicas.",
    );
  return opened;
}

/** Whether this process runs sharing; false on a Switchboard without it. */
export function sharingStarted(): boolean {
  return opened !== undefined;
}

export const sharingFactoryBuilder: ProcessorFactoryBuilder = (
  module: IProcessorHostModule,
) => {
  if (openedFor !== module.relationalDb) {
    openedFor = module.relationalDb;
    opened = undefined;
  }
  opened ??= (async () => {
    const db = (await module.relationalDb.createNamespace<DB>(
      NAMESPACE,
    )) as unknown as Kysely<DB>;
    await (await import("./migrations.js")).up(db as never);
    await (await import("./devices.js")).loadRefusedDeviceKeys(db);
    await (await import("./moves.js")).loadMoves(db);
    return db;
  })();
  const opening = opened;
  opening.catch(() => undefined);
  // No processor is registered: nothing here reacts to an operation, and a
  // registered one stalls `issue-index` on a replica's reactor (S1 re-run on
  // cf47908: the replica's index stops following the owner). The factory
  // only opens the tables.
  return async () => {
    await opening;
    return [];
  };
};
