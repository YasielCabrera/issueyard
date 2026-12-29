// 05 "Changes that didn't apply": a local journal of the user's own
// dispatched operations, kept 14 days, matched against the operations a
// document stores with an error or a denial after sync.
import { createContext, useContext } from "react";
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

const KEY = "issueyard:journal";
const KEEP_MS = 14 * 24 * 60 * 60 * 1000;
/** The released desktop keeps its single key. Browser actions have an
 * immutable organization prefix and separate records so two tabs can save
 * simultaneously without either replacing the other's edits. */
export function createJournal(prefix?: string) {
  let entries: JournalEntry[] | undefined;
  const listeners = new Set<() => void>();
  const changed = (event: StorageEvent) => {
    if (prefix && (event.key === null || event.key.startsWith(prefix))) {
      entries = undefined;
      for (const listener of listeners) listener();
    }
  };
  function load(): JournalEntry[] {
    if (entries) return entries;
    if (!prefix) {
      try {
        entries = JSON.parse(
          localStorage.getItem(KEY) ?? "[]",
        ) as JournalEntry[];
      } catch {
        entries = [];
      }
      return entries;
    }
    entries = [];
    try {
      const keys = Array.from({ length: localStorage.length }, (_, i) =>
        localStorage.key(i),
      );
      for (const key of keys) {
        if (!key?.startsWith(prefix)) continue;
        try {
          const item = JSON.parse(
            localStorage.getItem(key) ?? "null",
          ) as JournalEntry | null;
          if (
            item &&
            key === prefix + item.actionId &&
            Number.isFinite(Date.parse(item.at))
          ) {
            if (Date.now() - Date.parse(item.at) < KEEP_MS) entries.push(item);
            else localStorage.removeItem(key);
          }
        } catch {
          /* Keep unreadable records for recovery. */
        }
      }
      entries.sort((a, b) => a.at.localeCompare(b.at));
    } catch {
      /* A disabled storage area leaves the in-memory journal. */
    }
    return entries;
  }
  function store(next: JournalEntry[], nowMs = Date.now()) {
    const previous = new Set(entries);
    entries = next.filter((e) => nowMs - Date.parse(e.at) < KEEP_MS);
    try {
      if (!prefix) localStorage.setItem(KEY, JSON.stringify(entries));
      else
        for (const entry of entries) {
          if (!previous.has(entry))
            localStorage.setItem(
              prefix + entry.actionId,
              JSON.stringify(entry),
            );
        }
    } catch {
      /* Keep the in-memory journal when storage is full. */
    }
    for (const listener of listeners) listener();
  }
  return {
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
      if (
        !current.some((e) => e.actionId === actionId && e.failed === undefined)
      )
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
      if (prefix && !listeners.size)
        window.addEventListener("storage", changed);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (prefix && !listeners.size)
          window.removeEventListener("storage", changed);
      };
    },
    reset() {
      const current = load();
      entries = [];
      try {
        if (!prefix) localStorage.removeItem(KEY);
        else
          for (const entry of current)
            localStorage.removeItem(prefix + entry.actionId);
      } catch {
        // Nothing stored.
      }
    },
  };
}
export const journal = createJournal();
export const JournalContext = createContext(journal);
export const useJournal = () => useContext(JournalContext);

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
  source = journal,
) {
  const last = new Map<string, (typeof operations)[number]>();
  for (const operation of operations)
    if (operation.action.id) last.set(operation.action.id, operation);
  const failed: { actionId: string; code: string }[] = [];
  for (const [id, operation] of last) {
    if (!source.has(id)) continue;
    if (operation.deniedReason) failed.push({ actionId: id, code: "DENIED" });
    else if (operation.error)
      failed.push({
        actionId: id,
        code: errorCodeOf({ message: operation.error }),
      });
  }
  return failed;
}
