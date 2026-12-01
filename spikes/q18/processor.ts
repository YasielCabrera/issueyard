import type {
  IProcessor,
  IProcessorHostModuleBase,
  ProcessorRecord,
} from "@powerhousedao/shared/processors";
import type { OperationWithContext } from "document-model";

/** What the processor saw of one operation. */
export type ProcessorSighting = {
  documentId: string;
  index: number;
  actionType: string;
  signerAddress: string | null;
  signerAppKey: string | null;
  signatureCount: number;
  error: string | null;
  resultingStateText: string | null;
};

/**
 * The processor runs inside the Switchboard, which imports this file with
 * Node's own loader, so it doesn't share module instances with the spike
 * script. It reports through a process-wide array instead.
 */
const LOG_KEY = "__ticketLandiaQ18ProcessorLog";

export function processorLog(): ProcessorSighting[] {
  const holder = globalThis as unknown as Record<string, ProcessorSighting[]>;
  holder[LOG_KEY] ??= [];
  return holder[LOG_KEY];
}

class SignerSightingProcessor implements IProcessor {
  async onOperations(operations: OperationWithContext[]): Promise<void> {
    for (const { operation, context } of operations) {
      const signer = operation.action.context?.signer;
      let resultingStateText: string | null = null;
      if (context.resultingState) {
        const state = JSON.parse(context.resultingState) as {
          global?: { text?: string };
        };
        resultingStateText = state.global?.text ?? null;
      }
      processorLog().push({
        documentId: context.documentId,
        index: operation.index,
        actionType: operation.action.type,
        signerAddress: signer?.user?.address?.toLowerCase() ?? null,
        signerAppKey: signer?.app?.key ?? null,
        signatureCount: signer?.signatures?.length ?? 0,
        error: operation.error ?? null,
        resultingStateText,
      });
    }
  }

  async onDisconnect(): Promise<void> {}
}

export const processorFactory =
  (_module: IProcessorHostModuleBase) => (): ProcessorRecord[] => [
    {
      processor: new SignerSightingProcessor(),
      filter: {
        documentType: ["ticket-landia/spike"],
        scope: ["global"],
        branch: ["main"],
        documentId: ["*"],
      },
      startFrom: "beginning",
      replayState: "exact",
      id: "q18-signer-sighting",
    },
  ];
