// The groups a view shows: the index's groups, with locally overlaid rows
// re-matched and regrouped on the client (06 "Live refresh"), plus the empty
// groups of `showEmptyGroups` (06 "Grouping").
import type { IssueGroup, IssueRow } from "../../../lib/index-api.js";
import type { GroupBy, Ordering } from "./display.js";
import {
  matchesFilters,
  type FilterSet,
  type MatchContext,
} from "./filters.js";
import {
  CATEGORIES,
  PRIORITIES,
  canonicalKey,
  emptyGroupKeys,
  groupKeysOf,
  groupOrder,
  type Scope,
} from "./groups.js";
import type { ViewsWorkspace } from "./workspace.js";

export type LoadedGroup = {
  key: string;
  subKey: string | null;
  count: number;
  estimateSum: number | null;
  rows: IssueRow[];
  endCursor: string | null;
  hasMore: boolean;
};

export const cellId = (key: string, subKey: string | null) =>
  subKey === null ? key : `${key}/${subKey}`;

export function loadedFrom(group: IssueGroup): LoadedGroup {
  return {
    key: group.key,
    subKey: group.subKey ?? null,
    count: group.count,
    estimateSum: group.estimateSum ?? null,
    rows: [...(group.firstPage?.rows ?? [])],
    endCursor: group.firstPage?.endCursor ?? null,
    hasMore: group.firstPage?.hasMore ?? group.count > 0,
  };
}

/** A row the user changed in this session that the index doesn't reflect yet. */
export type OverlayRow = { row: IssueRow; expectHead: number };

const PRIORITY_RANK = (p: string) => {
  const index = PRIORITIES.indexOf(p as never);
  return index === -1 ? PRIORITIES.length : index === 4 ? 99 : index;
};

/** The view's row order (06 "Display schema" `ordering.field`), total by key number and id. */
export function rowComparator(ordering: Ordering, data: ViewsWorkspace) {
  const statusRank = (row: IssueRow) => {
    const project = data.projects.find((p) => p.id === row.projectId);
    const index =
      project?.statuses.findIndex((s) => s.id === row.statusId) ?? -1;
    return CATEGORIES.indexOf(row.statusCategory) * 1000 + index;
  };
  const value = (row: IssueRow): string | number | null => {
    switch (ordering.field) {
      case "manual":
        return row.sortKey;
      case "key":
        return row.number ?? null;
      case "title":
        return row.title.toLowerCase();
      case "status":
        return statusRank(row);
      case "priority":
        return PRIORITY_RANK(row.priority);
      case "assignee":
        return (
          row.assignees[0]?.address ?? row.assignees[0]?.githubLogin ?? null
        );
      case "estimate":
        return row.estimate ?? null;
      case "startDate":
        return row.startDate ?? null;
      case "dueDate":
        return row.dueDate ?? null;
      case "created":
        return row.createdAt;
      case "updated":
        return row.updatedAt;
    }
  };
  const sign = ordering.direction === "desc" ? -1 : 1;
  return (a: IssueRow, b: IssueRow) => {
    const va = value(a);
    const vb = value(b);
    if (va !== vb) {
      if (va === null) return 1;
      if (vb === null) return -1;
      return (va < vb ? -1 : 1) * sign;
    }
    const na = a.number ?? Number.MAX_SAFE_INTEGER;
    const nb = b.number ?? Number.MAX_SAFE_INTEGER;
    if (na !== nb) return na - nb;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  };
}

export function composeGroups(options: {
  groups: readonly LoadedGroup[];
  local?: ReadonlyMap<string, IssueRow>;
  overlays: ReadonlyMap<string, OverlayRow>;
  group: GroupBy;
  subGroup: GroupBy;
  ordering: Ordering;
  showEmptyGroups: boolean;
  filterSets: readonly FilterSet[];
  match: MatchContext;
  data: ViewsWorkspace;
  scope: Scope;
}): LoadedGroup[] {
  const { overlays, data, scope } = options;
  const byCell = new Map<string, LoadedGroup>();
  const compareRows = rowComparator(options.ordering, data);
  for (const group of options.groups) {
    const key = canonicalKey(group.key, options.group, data);
    const subKey =
      group.subKey === null
        ? null
        : canonicalKey(group.subKey, options.subGroup, data);
    const id = cellId(key, subKey);
    const merged = byCell.get(id);
    byCell.set(
      id,
      merged
        ? {
            ...merged,
            count: merged.count + group.count,
            estimateSum:
              merged.estimateSum === null || group.estimateSum === null
                ? null
                : merged.estimateSum + group.estimateSum,
            rows: [...merged.rows, ...group.rows].sort(compareRows),
            hasMore: merged.hasMore || group.hasMore,
          }
        : { ...group, key, subKey, rows: [...group.rows] },
    );
  }

  if (options.local || overlays.size) {
    for (const cell of byCell.values()) {
      const before = cell.rows.length;
      cell.rows = cell.rows.filter((row) => !overlays.has(row.id));
      cell.count -= before - cell.rows.length;
    }
    const incoming =
      options.local?.values() ??
      Array.from(overlays.values(), (entry) => entry.row);
    for (const row of incoming) {
      if (!options.local && row.archivedAt) continue;
      if (scope.kind === "project" && row.projectId !== scope.projectId)
        continue;
      if (!matchesFilters(row, options.filterSets, options.match)) continue;
      const keys = groupKeysOf(row, options.group, data, scope);
      const subKeys =
        options.subGroup === "none"
          ? [null]
          : groupKeysOf(row, options.subGroup, data, scope);
      for (const key of keys)
        for (const subKey of subKeys) {
          const id = cellId(key, subKey);
          let cell = byCell.get(id);
          if (!cell) {
            cell = {
              key,
              subKey,
              count: 0,
              estimateSum: null,
              rows: [],
              endCursor: null,
              hasMore: false,
            };
            byCell.set(id, cell);
          }
          if (options.local) {
            cell.rows.push(row);
            cell.count++;
            if (row.estimate != null)
              cell.estimateSum = (cell.estimateSum ?? 0) + row.estimate;
            continue;
          }
          const at = cell.rows.findIndex(
            (other) => compareRows(row, other) < 0,
          );
          if (at === -1 && cell.hasMore) {
            cell.count += 1;
            continue;
          }
          cell.rows.splice(at === -1 ? cell.rows.length : at, 0, row);
          cell.count += 1;
        }
    }
  }

  // Bulk local reads sort once per cell. Inserting thousands of rows into
  // sorted arrays individually would make opening a large drive quadratic.
  if (options.local)
    for (const cell of byCell.values()) cell.rows.sort(compareRows);

  if (options.showEmptyGroups && options.subGroup === "none")
    for (const key of emptyGroupKeys(options.group, data, scope))
      if (!byCell.has(key))
        byCell.set(key, {
          key,
          subKey: null,
          count: 0,
          estimateSum: null,
          rows: [],
          endCursor: null,
          hasMore: false,
        });

  const order = groupOrder(options.group, data, scope);
  const subOrder = groupOrder(options.subGroup, data, scope);
  return [...byCell.values()]
    .filter(
      (cell) =>
        cell.count > 0 ||
        cell.rows.length > 0 ||
        options.showEmptyGroups ||
        cell.key === "all",
    )
    .sort(
      (a, b) =>
        order(a.key, b.key) ||
        (a.subKey !== null && b.subKey !== null
          ? subOrder(a.subKey, b.subKey)
          : 0),
    );
}

/** Drops overlays the index has caught up with (06: `headOperationIndex` at or past the dispatched operation). */
export function settleOverlays(
  overlays: ReadonlyMap<string, OverlayRow>,
  fresh: readonly IssueRow[],
): Map<string, OverlayRow> {
  const next = new Map(overlays);
  for (const row of fresh) {
    const overlay = next.get(row.id);
    if (overlay && row.headOperationIndex >= overlay.expectHead)
      next.delete(row.id);
  }
  return next;
}
