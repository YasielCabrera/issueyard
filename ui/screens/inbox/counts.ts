import { userKey } from "../../lib/browser-profile.js";
// The last known unread count of each workspace: what the sidebar, the title
// and the app badge read, kept in local storage so a workspace whose
// Switchboard can't be reached still contributes its last count (11 "Badges").
import { useSyncExternalStore } from "react";
import type { InboxTotals } from "./api.js";

const KEY = "issueyard.inbox.counts";

type Known = Record<string, InboxTotals>;

function load(): Known {
  try {
    return JSON.parse(localStorage.getItem(userKey(KEY)) ?? "{}") as Known;
  } catch {
    return {};
  }
}

let known: Known = load();
const listeners = new Set<() => void>();

export function recordCount(workspaceId: string, totals: InboxTotals): void {
  const held = known[workspaceId];
  if (
    held?.unread === totals.unread &&
    held.newestCreatedAt === totals.newestCreatedAt
  )
    return;
  known = { ...known, [workspaceId]: totals };
  try {
    localStorage.setItem(userKey(KEY), JSON.stringify(known));
  } catch {
    // The count stays in memory.
  }
  for (const listener of listeners) listener();
}

export const knownCounts = () => known;

/** Forgets every count; for tests and sign-out. */
export function resetCounts(): void {
  known = {};
  try {
    localStorage.removeItem(userKey(KEY));
  } catch {
    // Nothing to remove.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const noCounts = {};

export const useKnownCounts = (): typeof known =>
  useSyncExternalStore(subscribe, knownCounts, () => noCounts);

export const useUnread = (workspaceId: string | undefined) =>
  useKnownCounts()[workspaceId ?? ""]?.unread ?? 0;

/** The total across `workspaceIds`: the app icon badge. */
export const totalUnread = (workspaceIds: readonly string[]) =>
  workspaceIds.reduce((sum, id) => sum + (known[id]?.unread ?? 0), 0);
