/**
 * What every issueyard processor reads from a delivered operation: its
 * signer, whether it applied, and the state it left. Processors never throw
 * out of `onOperations` (02 "Side effects"), so these helpers return
 * `undefined` instead of failing on a shape they don't expect.
 */
import type { OperationWithContext } from "document-model";

export const DOCUMENT_TYPES = {
  workspace: "issueyard/workspace",
  project: "issueyard/project",
  issue: "issueyard/issue",
  account: "issueyard/account",
  view: "issueyard/view",
  plan: "issueyard/plan",
  initiative: "issueyard/initiative",
  dashboard: "issueyard/dashboard",
} as const;

export type Signer = { address: string | null; appKey: string | null };

type DeliveredOperation = OperationWithContext["operation"] & {
  error?: string | null;
  deniedReason?: string | null;
};

export function signerOf(entry: OperationWithContext): Signer {
  const signer = (
    entry.operation.action as {
      context?: {
        signer?: { user?: { address?: string }; app?: { key?: string } };
      };
    }
  ).context?.signer;
  return {
    address: signer?.user?.address?.toLowerCase() ?? null,
    appKey: signer?.app?.key ?? null,
  };
}

/** False when the operation was stored with a reducer error or a denied verdict (Q6). */
export function applied(entry: OperationWithContext): boolean {
  const operation = entry.operation as DeliveredOperation;
  return !operation.error && !operation.deniedReason;
}

/** The reducer error's message of an operation stored with one. */
export function errorOf(entry: OperationWithContext): string | undefined {
  const operation = entry.operation as DeliveredOperation;
  return operation.error ?? undefined;
}

export function inputOf<T>(entry: OperationWithContext): T {
  return entry.operation.action.input as T;
}

export function actionType(entry: OperationWithContext): string {
  return entry.operation.action.type;
}

function resultingState(entry: OperationWithContext) {
  const raw = entry.context.resultingState;
  if (!raw) return undefined;
  try {
    return JSON.parse(raw) as Record<string, unknown> | null;
  } catch {
    return undefined;
  }
}

/** The global state a delivery carries, or `undefined` when a replay left it out. */
export function globalStateOf<T>(entry: OperationWithContext): T | undefined {
  return resultingState(entry)?.global as T | undefined;
}

export function authStateOf(entry: OperationWithContext) {
  return resultingState(entry)?.auth as
    | { grants?: unknown[]; creator?: unknown }
    | undefined;
}

/** An operation's stored timestamp: epoch milliseconds in digits, or an ISO date. */
export const timestampMs = (raw: string) =>
  /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);

export const operationTime = (entry: OperationWithContext) =>
  new Date(timestampMs(entry.operation.timestampUtcMs));

export type BotKeys = {
  current: string;
  former: readonly { appKey: string; replacedAt: string }[];
};

/**
 * 03 "Shared types": the bot is `workspace.switchboard.appKey`, and a former
 * key counts for operations timestamped before its `replacedAt`. The address
 * plays no part.
 */
export function signedByBot(signer: Signer, bot: BotKeys, at: Date): boolean {
  if (!signer.appKey) return false;
  if (signer.appKey === bot.current) return true;
  return bot.former.some(
    (entry) =>
      entry.appKey === signer.appKey &&
      at.getTime() < Date.parse(entry.replacedAt),
  );
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
