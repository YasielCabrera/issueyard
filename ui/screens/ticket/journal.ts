// 05 "Changes that didn't apply": a local journal of the user's own
// dispatched operations, kept 14 days, matched against the operations a
// document stores with an error or a denial after sync.
import { errorCodeOf } from "../../lib/errors.js";

type RecordedAction = {
  id: string;
  type: string;
  input: unknown;
};

export type JournalEntry = {
  actionId: string;
  documentId: string;
  type: string;
  input: Record<string, unknown>;
  at: string;
  /** Set when the change didn't apply: the catalog code or DENIED. */
  failed?: string;
  dismissed?: boolean;
};

const KEY = "ticket-landia:journal";
const KEEP_MS = 14 * 24 * 60 * 60 * 1000;
let entries: JournalEntry[] | undefined;
const listeners = new Set<() => void>();

function load(): JournalEntry[] {
  if (entries) return entries;
  try {
    entries = JSON.parse(localStorage.getItem(KEY) ?? "[]") as JournalEntry[];
  } catch {
    entries = [];
  }
  return entries;
}

function store(next: JournalEntry[], nowMs = Date.now()) {
  entries = next.filter((e) => nowMs - Date.parse(e.at) < KEEP_MS);
  try {
    localStorage.setItem(KEY, JSON.stringify(entries));
  } catch {
    // Without storage the journal lasts as long as the page.
  }
  for (const l of listeners) l();
}

export const journal = {
  record(documentId: string, actions: readonly RecordedAction[]) {
    const added = actions.map((a) => ({
      actionId: a.id,
      documentId,
      type: a.type,
      input: a.input as Record<string, unknown>,
      at: (a.input as { at?: string }).at ?? new Date().toISOString(),
    }));
    store([...load(), ...added]);
  },
  /** Marks the entry of `actionId` failed with `code`, once. */
  fail(actionId: string, code: string) {
    const current = load();
    if (!current.some((e) => e.actionId === actionId && e.failed === undefined))
      return;
    store(
      current.map((e) =>
        e.actionId === actionId ? { ...e, failed: code } : e,
      ),
    );
  },
  dismiss(actionId: string) {
    store(
      load().map((e) =>
        e.actionId === actionId ? { ...e, dismissed: true } : e,
      ),
    );
  },
  /** The changes of `documentId` that didn't apply and weren't dismissed. */
  unapplied(documentId: string) {
    return load().filter(
      (e) => e.documentId === documentId && e.failed && !e.dismissed,
    );
  },
  /**
   * The latest content edit of a plan that lost to a concurrent edit and
   * the user hasn't settled: what the lost-edit banner offers back (07
   * "Edits that lose after sync").
   */
  stalePlan(documentId: string): JournalEntry | undefined {
    return load()
      .filter(
        (e) =>
          e.documentId === documentId &&
          e.type === "UPDATE_PLAN" &&
          e.failed === "STALE_REVISION" &&
          !e.dismissed &&
          (typeof e.input.body === "string" ||
            typeof e.input.title === "string" ||
            Array.isArray(e.input.edits)),
      )
      .at(-1);
  },
  /**
   * The newest description edit of `documentId` that a merge refused as
   * stale and the user hasn't settled: what the conflict banner offers back
   * (05 "Autosave and conflicts"). The same object until the journal changes.
   */
  staleDescription(documentId: string): JournalEntry | undefined {
    return load()
      .filter(
        (e) =>
          e.documentId === documentId &&
          e.type === "SET_DESCRIPTION" &&
          e.failed === "STALE_REVISION" &&
          !e.dismissed,
      )
      .at(-1);
  },
  /** Every change that didn't apply, for the workspace total. */
  allUnapplied() {
    return load().filter((e) => e.failed && !e.dismissed);
  },
  has(actionId: string) {
    return load().some((e) => e.actionId === actionId);
  },
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  reset() {
    entries = [];
    try {
      localStorage.removeItem(KEY);
    } catch {
      // Nothing stored.
    }
  },
};

/**
 * The journal's operations whose stored outcome is an error or a denial.
 * A merge can store one action twice: its first application, later undone
 * by a skip, and the re-run after the other side's operations, which holds
 * the outcome (tests/sync/description-conflict.test.ts). So only the last
 * record of each action counts.
 */
export function matchFailures(
  operations: readonly {
    error?: string | null;
    deniedReason?: string | null;
    action: { id?: string };
  }[],
) {
  const last = new Map<string, (typeof operations)[number]>();
  for (const operation of operations)
    if (operation.action.id) last.set(operation.action.id, operation);
  const failed: { actionId: string; code: string }[] = [];
  for (const [id, operation] of last) {
    if (!journal.has(id)) continue;
    if (operation.deniedReason) failed.push({ actionId: id, code: "DENIED" });
    else if (operation.error)
      failed.push({
        actionId: id,
        code: errorCodeOf({ message: operation.error }),
      });
  }
  return failed;
}
