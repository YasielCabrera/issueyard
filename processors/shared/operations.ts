/**
 * What every ticket-landia processor reads from a delivered operation: its
 * signer, whether it applied, and the state it left. Processors never throw
 * out of `onOperations` (02 "Side effects"), so these helpers return
 * `undefined` instead of failing on a shape they don't expect.
 */
import type { OperationWithContext } from "document-model";

export const DOCUMENT_TYPES = {
  workspace: "ticket-landia/workspace",
  project: "ticket-landia/project",
  ticket: "ticket-landia/ticket",
  account: "ticket-landia/account",
  view: "ticket-landia/view",
  plan: "ticket-landia/plan",
  initiative: "ticket-landia/initiative",
  dashboard: "ticket-landia/dashboard",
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

/** The global state a delivery carries, or `undefined` when a replay left it out. */
export function globalStateOf<T>(entry: OperationWithContext): T | undefined {
  const raw = entry.context.resultingState;
  if (!raw) return undefined;
  try {
    return (JSON.parse(raw) as { global?: T }).global;
  } catch {
    return undefined;
  }
}

export function authStateOf(
  entry: OperationWithContext,
): { grants?: unknown[]; creator?: unknown } | undefined {
  const raw = entry.context.resultingState;
  if (!raw) return undefined;
  try {
    return (JSON.parse(raw) as { auth?: { grants?: unknown[] } }).auth;
  } catch {
    return undefined;
  }
}

export function operationTime(entry: OperationWithContext): Date {
  const raw = entry.operation.timestampUtcMs;
  const ms = /^\d+$/.test(raw) ? Number(raw) : Date.parse(raw);
  return new Date(ms);
}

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
