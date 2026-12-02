/**
 * Operations shaped as `onOperations` receives them, for processor tests
 * that run before the Models lane's reducers exist. Each carries the
 * resulting state the test gives it, as a delivery with `replayState:
 * "exact"` would.
 */
import type { OperationWithContext } from "document-model";

export const BOT_KEY = "did:key:bot";
export const BOT_ADDRESS = "0x00000000000000000000000000000000000000b0";
export const ALICE = "0x00000000000000000000000000000000000000a1";
export const ALICE_KEY = "did:key:alice";

let sequence = 0;

export type FixtureOptions = {
  documentId: string;
  documentType: string;
  type: string;
  input?: unknown;
  scope?: string;
  index?: number;
  id?: string;
  at?: Date | string;
  /** The `global` state after the operation. */
  state?: unknown;
  /** Other scopes of the resulting state, such as `auth`. */
  scopes?: Record<string, unknown>;
  signer?: { address: string | null; appKey: string };
  error?: string;
  deniedReason?: string;
};

export function fixture(options: FixtureOptions): OperationWithContext {
  sequence += 1;
  const at =
    options.at instanceof Date
      ? options.at.toISOString()
      : (options.at ??
        new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)).toISOString());
  const signer = options.signer ?? { address: BOT_ADDRESS, appKey: BOT_KEY };
  const scope = options.scope ?? "global";
  const resultingState =
    options.state === undefined && !options.scopes
      ? undefined
      : JSON.stringify({ global: options.state, ...options.scopes });
  return {
    operation: {
      id: options.id ?? `op-${sequence}`,
      index: options.index ?? sequence,
      skip: 0,
      hash: "",
      timestampUtcMs: at,
      error: options.error ?? null,
      deniedReason: options.deniedReason ?? null,
      action: {
        id: `action-${sequence}`,
        type: options.type,
        input: options.input ?? {},
        scope,
        timestampUtcMs: at,
        context: {
          signer: {
            user: {
              address: signer.address ?? "",
              chainId: 1,
              networkId: "eip155",
            },
            app: { name: "test", key: signer.appKey },
            signatures: [],
          },
        },
      },
    },
    context: {
      documentId: options.documentId,
      documentType: options.documentType,
      scope,
      branch: "main",
      ordinal: sequence,
      resultingState,
    },
  } as unknown as OperationWithContext;
}
