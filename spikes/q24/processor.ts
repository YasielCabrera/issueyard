import type {
  IProcessor,
  IProcessorDispatch,
  IProcessorHostModuleBase,
  ProcessorRecord,
} from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { Spike } from "../q18/model/index.js";

/**
 * The Switchboard imports this file with Node's own loader, so it shares no
 * module instance with the spike script; they meet on a process-wide value.
 * The script puts the ids of the documents it times in `probes`.
 */
export type Q24Log = {
  probes: Set<string>;
  numbered: Map<
    string,
    { at: number; jobId: string | null; error: string | null }
  >;
  /** Operations seen, so the script can wait for the processor to go quiet. */
  seen: number;
};

const LOG_KEY = "__ticketLandiaQ24ProcessorLog";

export function q24Log(): Q24Log {
  const holder = globalThis as unknown as Record<string, Q24Log>;
  holder[LOG_KEY] ??= { probes: new Set(), numbered: new Map(), seen: 0 };
  return holder[LOG_KEY];
}

/**
 * The stand-in for the allocator: when a timed document is created, it
 * dispatches one operation to it as the bot, as `ASSIGN_NUMBER` will be.
 */
class NumberingProcessor implements IProcessor {
  readonly #dispatch: IProcessorDispatch;

  constructor(dispatch: IProcessorDispatch) {
    this.#dispatch = dispatch;
  }

  async onOperations(operations: OperationWithContext[]): Promise<void> {
    const log = q24Log();
    for (const { context } of operations) {
      log.seen++;
      const id = context.documentId;
      if (!log.probes.has(id) || log.numbered.has(id)) {
        continue;
      }
      const entry = {
        at: Date.now(),
        jobId: null as string | null,
        error: null as string | null,
      };
      log.numbered.set(id, entry);
      try {
        const job = await this.#dispatch.execute(id, "main", [
          Spike.actions.increment({ by: 1 }),
        ]);
        entry.jobId = job.id;
      } catch (error) {
        entry.error = error instanceof Error ? error.message : String(error);
      }
    }
  }

  async onDisconnect(): Promise<void> {}
}

export const processorFactory =
  (module: IProcessorHostModuleBase) => (): ProcessorRecord[] => [
    {
      processor: new NumberingProcessor(module.dispatch),
      filter: {
        documentType: ["ticket-landia/spike"],
        scope: ["document"],
        branch: ["main"],
        documentId: ["*"],
      },
      startFrom: "current",
      id: "q24-numbering",
    },
  ];
