import type {
  IProcessor,
  IProcessorHostModuleBase,
  ProcessorRecord,
} from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";

/** What the processor received for one operation, field by field. */
export type Delivery = {
  call: number;
  documentId: string;
  scope: string;
  index: number;
  actionType: string;
  input: unknown;
  signer: string | null;
  error: string | null;
  deniedReason: string | null;
  operationKeys: string[];
  contextKeys: string[];
  resultingCounter: number | null;
};

/**
 * The Switchboard imports this file with Node's own loader, so it doesn't
 * share module instances with the spike script. It reports through a
 * process-wide array instead, as spikes/q18/processor.ts does.
 */
const LOG_KEY = "__ticketLandiaQ06Deliveries";

export function deliveries(): Delivery[] {
  const holder = globalThis as unknown as Record<string, Delivery[]>;
  holder[LOG_KEY] ??= [];
  return holder[LOG_KEY];
}

let calls = 0;

class DeliveryLogProcessor implements IProcessor {
  async onOperations(operations: OperationWithContext[]): Promise<void> {
    calls += 1;
    for (const { operation, context } of operations) {
      let resultingCounter: number | null = null;
      if (context.resultingState) {
        const state = JSON.parse(context.resultingState) as {
          global?: { counter?: number };
        };
        resultingCounter = state.global?.counter ?? null;
      }
      deliveries().push({
        call: calls,
        documentId: context.documentId,
        scope: context.scope,
        index: operation.index,
        actionType: operation.action.type,
        input: operation.action.input,
        signer:
          operation.action.context?.signer?.user?.address?.toLowerCase() ??
          null,
        error: operation.error ?? null,
        deniedReason:
          (operation as { deniedReason?: string }).deniedReason ?? null,
        operationKeys: Object.keys(operation).sort(),
        contextKeys: Object.keys(context).sort(),
        resultingCounter,
      });
    }
  }

  async onDisconnect(): Promise<void> {}
}

export const processorFactory =
  (_module: IProcessorHostModuleBase) => (): ProcessorRecord[] => [
    {
      processor: new DeliveryLogProcessor(),
      filter: {
        documentType: ["ticket-landia/spike"],
        branch: ["main"],
        documentId: ["*"],
      },
      startFrom: "beginning",
      replayState: "exact",
      id: "q06-delivery-log",
    },
  ];
