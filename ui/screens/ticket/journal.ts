// 05 "Changes that didn't apply": a local journal of the user's own
// dispatched operations, kept 14 days, matched against the operations a
// document stores with an error or a denial after sync.
import { errorCodeOf } from "../../lib/errors.js";
import type { TicketAction } from "../../lib/workspace.js";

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
  record(documentId: string, actions: readonly TicketAction[]) {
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

/** The operations of a document that carry an error or a denial and are in the journal. */
export function matchFailures(
  operations: readonly {
    error?: string | null;
    deniedReason?: string | null;
    action: { id?: string };
  }[],
) {
  const failed: { actionId: string; code: string }[] = [];
  for (const operation of operations) {
    const id = operation.action.id;
    if (!id || !journal.has(id)) continue;
    if (operation.deniedReason) failed.push({ actionId: id, code: "DENIED" });
    else if (operation.error)
      failed.push({
        actionId: id,
        code: errorCodeOf({ message: operation.error }),
      });
  }
  return failed;
}
