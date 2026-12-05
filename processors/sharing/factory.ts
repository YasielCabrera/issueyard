import type {
  IProcessorHostModule,
  ProcessorFactoryBuilder,
  ProcessorFilter,
} from "@powerhousedao/reactor-browser";
import type { PHDocumentHeader } from "document-model";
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
    return db;
  })();
  opened.catch(() => undefined);
  return async (driveHeader: PHDocumentHeader) => {
    const db = await opened!;
    const filter: ProcessorFilter = {
      branch: ["main"],
      documentId: ["*"],
      documentType: ["ticket-landia/workspace"],
      scope: ["global"],
    };
    const processor = new Sharing(
      NAMESPACE,
      filter,
      db as never,
      driveHeader.id,
    );
    await processor.initAndUpgrade();
    return [
      {
        processor,
        filter,
        startFrom: "current",
        replayState: "latest",
        id: "sharing",
      },
    ];
  };
};
