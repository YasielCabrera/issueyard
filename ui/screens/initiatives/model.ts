// What the initiative screens decide without a component: the status tabs
// (09 "Initiatives list"), progress shares and the health popover's inputs.
import type { InitiativeRow, InitiativeStatus, Progress } from "./api.js";

export const TABS = [
  "all",
  "proposed",
  "planned",
  "active",
  "completed",
] as const;
export type Tab = (typeof TABS)[number];

export const isTab = (value: unknown): value is Tab =>
  typeof value === "string" && (TABS as readonly string[]).includes(value);

/** The statuses a tab lists; Canceled initiatives appear only under All. */
export const tabStatuses = (tab: Tab): InitiativeStatus[] | undefined =>
  tab === "all" ? undefined : [tab.toUpperCase() as InitiativeStatus];

/** The saved order first, then the tabs it leaves out in their default order. */
export function orderedTabs(saved: readonly unknown[] | undefined): Tab[] {
  const chosen = [...new Set((saved ?? []).filter(isTab))];
  return [...chosen, ...TABS.filter((tab) => !chosen.includes(tab))];
}

const FIRST_NON_EMPTY: Tab[] = ["active", "planned", "proposed", "all"];

export function countOf(
  counts: readonly { status: InitiativeStatus; count: number }[],
  tab: Tab,
): number {
  if (tab === "all") return counts.reduce((sum, c) => sum + c.count, 0);
  return counts.find((c) => c.status === tab.toUpperCase())?.count ?? 0;
}

/**
 * The tab to open on: the URL's, else the last one used in this workspace,
 * else the first non-empty of Active, Planned, Proposed and All.
 */
export function openingTab(input: {
  explicit: unknown;
  last: unknown;
  counts: readonly { status: InitiativeStatus; count: number }[];
}): Tab {
  if (isTab(input.explicit)) return input.explicit;
  if (isTab(input.last)) return input.last;
  return FIRST_NON_EMPTY.find((tab) => countOf(input.counts, tab) > 0) ?? "all";
}

/** `completed / (total − canceled)`, 0 when nothing is open (09 "Progress and health"). */
export function progressShare(progress: Progress): number {
  const open = progress.total - progress.canceled;
  return open > 0 ? progress.completed / open : 0;
}

export const progressPercent = (progress: Progress) =>
  Math.round(progressShare(progress) * 100);

/** Finished initiatives are the ones pickers don't offer (09 "Tickets and projects"). */
export const isOffered = (row: Pick<InitiativeRow, "status">) =>
  row.status !== "COMPLETED" && row.status !== "CANCELED";

/** The numbers of "62% done · 70% of time elapsed · 8 points behind". */
export function healthInputs(row: InitiativeRow) {
  if (row.elapsed === null) return null;
  const done = progressPercent(row.progress);
  const elapsed = Math.round(row.elapsed * 100);
  return { done, elapsed, gap: done - elapsed };
}

/** The target date has passed and the initiative isn't finished (09 "Initiatives list"). */
export const targetOverdue = (
  row: Pick<InitiativeRow, "targetDate" | "status">,
  today: string,
) =>
  row.targetDate !== null &&
  row.targetDate < today &&
  row.status !== "COMPLETED" &&
  row.status !== "CANCELED";
