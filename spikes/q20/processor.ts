import type {
  IProcessor,
  IProcessorDispatch,
  IProcessorHostModuleBase,
  ProcessorHostInfo,
  ProcessorRecord,
} from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";
import { Spike } from "../q18/model/index.js";

/** A trigger item's label: `q20-trigger:<target document id>`. */
export const TRIGGER_PREFIX = "q20-trigger:";

export type DispatchRecord = {
  tag: string;
  target: string;
  jobId: string | null;
  status: string | null;
  error: string | null;
};

type Q20Log = { host: ProcessorHostInfo | null; dispatches: DispatchRecord[] };

/**
 * The Switchboard imports this file with Node's own loader, so it shares no
 * module instance with the spike script. It reports through a process-wide
 * value instead.
 */
const LOG_KEY = "__ticketLandiaQ20ProcessorLog";

export function q20Log(): Q20Log {
  const holder = globalThis as unknown as Record<string, Q20Log>;
  holder[LOG_KEY] ??= { host: null, dispatches: [] };
  return holder[LOG_KEY];
}

/**
 * Reacts to a trigger item added to any spike document by writing an item
 * into the target document with `module.dispatch`, as a bot processor would.
 */
class DispatchingProcessor implements IProcessor {
  readonly #dispatch: IProcessorDispatch;

  constructor(dispatch: IProcessorDispatch) {
    this.#dispatch = dispatch;
  }

  async onOperations(operations: OperationWithContext[]): Promise<void> {
    for (const { operation } of operations) {
      if (operation.action.type !== "ADD_ITEM" || operation.error) {
        continue;
      }
      const input = operation.action.input as { id: string; label: string };
      if (!input.label.startsWith(TRIGGER_PREFIX)) {
        continue;
      }
      const target = input.label.slice(TRIGGER_PREFIX.length);
      const record: DispatchRecord = {
        tag: input.id,
        target,
        jobId: null,
        status: null,
        error: null,
      };
      try {
        const result = await this.#dispatch.execute(target, "main", [
          Spike.actions.addItem({
            id: `processor-${input.id}`,
            label: "written by the processor",
          }),
        ]);
        record.jobId = result.id;
        record.status = result.status;
      } catch (error) {
        record.error = error instanceof Error ? error.message : String(error);
      }
      q20Log().dispatches.push(record);
    }
  }

  async onDisconnect(): Promise<void> {}
}

export const processorFactory =
  (module: IProcessorHostModuleBase) => (): ProcessorRecord[] => {
    q20Log().host = module.host ?? null;
    return [
      {
        processor: new DispatchingProcessor(module.dispatch),
        filter: {
          documentType: ["ticket-landia/spike"],
          scope: ["global"],
          branch: ["main"],
          documentId: ["*"],
        },
        startFrom: "beginning",
        id: "q20-dispatching",
      },
    ];
  };
