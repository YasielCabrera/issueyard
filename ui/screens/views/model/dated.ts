// What the timeline and calendar show of an issue the user changed in this
// session before the index has it (06 "Live refresh"): the overlay row stands
// in for the loaded one while it still falls inside the layout's request.
import type { IssueRow } from "../../../lib/index-api.js";
import { rowComparator, type OverlayRow } from "./compose.js";
import type { Ordering } from "./display.js";
import type { ViewsWorkspace } from "./workspace.js";

export type DateWindow = {
  field: "SPAN" | "START" | "DUE";
  from: string;
  to: string;
};

/** The index's `dateWindow` (06 "Index queries") applied to one row. */
export function inDateWindow(row: IssueRow, window: DateWindow): boolean {
  const start = row.startDate ?? null;
  const due = row.dueDate ?? null;
  if (window.field !== "SPAN") {
    const day = window.field === "DUE" ? due : start;
    return day !== null && day >= window.from && day <= window.to;
  }
  const first = start ?? due;
  const last = due ?? start;
  return (
    first !== null && last !== null && first <= window.to && last >= window.from
  );
}

export const isUndated = (row: IssueRow) => !row.startDate && !row.dueDate;

/**
 * `rows` with each overlay row in place of its loaded one, and the overlay
 * rows that now belong to this request added; `shows` is the request's own
 * test (scope, filters, window).
 */
export function withOverlays(options: {
  rows: readonly IssueRow[];
  overlays: ReadonlyMap<string, OverlayRow>;
  shows: (row: IssueRow) => boolean;
  ordering: Ordering;
  data: ViewsWorkspace;
}): IssueRow[] {
  const { rows, overlays } = options;
  if (overlays.size === 0) return [...rows];
  const merged = rows.filter((row) => !overlays.has(row.id));
  for (const { row } of overlays.values())
    if (options.shows(row)) merged.push(row);
  return merged.sort(rowComparator(options.ordering, options.data));
}
