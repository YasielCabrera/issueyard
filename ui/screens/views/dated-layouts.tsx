// The timeline and calendar layouts' data (06 "What each layout requests"):
// `listIssues` with a `dateWindow`, a group count and a paged request for
// the rows without dates. Their rows refresh on `indexChanges` and show the
// user's own edits through the view's overlay, like the board's.
import { useCallback, useMemo, useState } from "react";
import { addDays } from "../../../packages/planning/src/index.js";
import type { FilterSet } from "../../../packages/filters/src/schema.js";
import type { IssueQuery, IssueRow } from "../../lib/index-api.js";
import { CalendarLayout, calendarDays } from "./calendar.js";
import { useMatchCount, useRowPages } from "./data/use-dated-rows.js";
import { TimelineLayout, PX_PER_DAY, type TimelineScale } from "./timeline.js";
import type { Dates } from "./model/dates-drag.js";
import {
  inDateWindow,
  isUndated,
  withOverlays,
  type DateWindow,
} from "./model/dated.js";
import { matchesFilters } from "./model/filters.js";
import { NeedsServer } from "../../embedded/needs-server.js";
import { buildQuery, viewerClock } from "./model/query.js";
import { useView, type ViewApi } from "./view-context.js";

const PAGE = 500;
const UNDATED_PAGE = 50;

const noDate = (field: string) => ({
  id: `no-${field}`,
  field,
  op: "is_not_set",
  values: [],
});

/** The overlay rows a request still shows: in scope, matching the view's filters, not archived. */
function useShows(view: ViewApi) {
  const { scope, filterSets, match, display } = view;
  return useCallback(
    (row: IssueRow) =>
      (display.showArchived || !row.archivedAt) &&
      (scope.kind !== "project" || row.projectId === scope.projectId) &&
      matchesFilters(row, filterSets, match),
    [scope, filterSets, match, display.showArchived],
  );
}

function useBaseQuery(
  view: ViewApi,
  filterSets: readonly FilterSet[],
  search: string,
) {
  return useMemo(
    () =>
      buildQuery({
        workspaceId: view.data.workspaceId,
        scope: view.scope,
        filterSets,
        search,
        display: view.display,
        layout: "timeline",
      }),
    [view.data.workspaceId, view.scope, filterSets, search, view.display],
  );
}

/** The query for rows without `fields`, and no window. */
const withoutDates = (base: IssueQuery, fields: string[]): IssueQuery => ({
  ...base,
  dateWindow: null,
  filters: [
    ...base.filters,
    {
      version: 1,
      match: "all",
      conditions: fields.map(noDate),
    },
  ],
});

export function TimelineScreen(props: {
  filterSets: readonly FilterSet[];
  search: string;
}) {
  const view = useView();
  const shows = useShows(view);
  const scale: TimelineScale = view.display.timeline.scale;
  const today = viewerClock().today;
  const days = Math.round(1600 / PX_PER_DAY[scale]) * 4;
  const from = addDays(today, -Math.floor(days / 3));
  const to = addDays(from, days);
  const base = useBaseQuery(view, props.filterSets, props.search);
  const window = useMemo<DateWindow>(
    () => ({ field: "SPAN", from, to }),
    [from, to],
  );
  const datedQuery = useMemo(
    () => ({ ...base, dateWindow: window }),
    [base, window],
  );
  const undatedQuery = useMemo(
    () => withoutDates(base, ["startDate", "dueDate"]),
    [base],
  );
  const [unfolded, setUnfolded] = useState(false);
  const dated = useRowPages(datedQuery, PAGE);
  const undated = useRowPages(unfolded ? undatedQuery : null, UNDATED_PAGE);
  const undatedCount = useMatchCount(undatedQuery);
  const { overlays } = view.list;
  const ordering = view.display.timeline.ordering;
  const rows = useMemo(
    () =>
      withOverlays({
        rows: dated.rows,
        overlays,
        shows: (row) => shows(row) && inDateWindow(row, window),
        ordering,
        data: view.data,
      }),
    [dated.rows, overlays, shows, window, ordering, view.data],
  );
  const undatedRows = useMemo(
    () =>
      withOverlays({
        rows: undated.rows,
        overlays,
        shows: (row) => shows(row) && isUndated(row),
        ordering,
        data: view.data,
      }),
    [undated.rows, overlays, shows, ordering, view.data],
  );
  // A row that gained dates leaves the count, one that lost them joins it.
  const count =
    undatedCount === null
      ? 0
      : [...overlays.values()].reduce((sum, { row }) => {
          if (isUndated(row) && dated.rows.some((r) => r.id === row.id))
            return sum + 1;
          if (!isUndated(row) && undated.rows.some((r) => r.id === row.id))
            return sum - 1;
          return sum;
        }, undatedCount);
  return (
    <>
      <NeedsServer />
      <TimelineLayout
        rows={rows}
        undated={{
          rows: undatedRows,
          count,
          hasMore: undated.hasMore,
          unfolded,
          onUnfold: setUnfolded,
          onMore: () => void undated.loadMore(),
        }}
        data={view.data}
        from={from}
        days={days}
        scale={scale}
        today={today}
        canEdit={view.canEdit}
        onDates={(row, dates: Dates) =>
          void view.bulk([row], { kind: "dates", ...dates })
        }
        onOpen={(row) => view.openIssue(row)}
      />
    </>
  );
}

export function CalendarScreen(props: {
  filterSets: readonly FilterSet[];
  search: string;
}) {
  const view = useView();
  const shows = useShows(view);
  const display = view.display.calendar;
  const today = viewerClock().today;
  const [anchor, setAnchor] = useState(today);
  const field = display.dateField;
  const days = calendarDays(display, anchor, view.display.weekStart);
  const first = days[0];
  const last = days.at(-1)!;
  const base = useBaseQuery(view, props.filterSets, props.search);
  const window = useMemo<DateWindow>(
    () => ({
      field: field === "dueDate" ? "DUE" : "START",
      from: first,
      to: last,
    }),
    [field, first, last],
  );
  const datedQuery = useMemo(
    () => ({ ...base, dateWindow: window }),
    [base, window],
  );
  const unscheduledQuery = useMemo(
    () => withoutDates(base, [field]),
    [base, field],
  );
  const scheduled = useRowPages(datedQuery, PAGE);
  const unscheduled = useRowPages(unscheduledQuery, UNDATED_PAGE);
  const { overlays } = view.list;
  const ordering = view.display.timeline.ordering;
  const scheduledRows = useMemo(
    () =>
      withOverlays({
        rows: scheduled.rows,
        overlays,
        shows: (row) => shows(row) && inDateWindow(row, window),
        ordering,
        data: view.data,
      }),
    [scheduled.rows, overlays, shows, window, ordering, view.data],
  );
  const unscheduledRows = useMemo(
    () =>
      withOverlays({
        rows: unscheduled.rows,
        overlays,
        shows: (row) => shows(row) && !row[field],
        ordering,
        data: view.data,
      }),
    [unscheduled.rows, overlays, shows, field, ordering, view.data],
  );
  const setCalendar = (patch: Partial<typeof display>) =>
    view.setDisplay({
      ...view.display,
      calendar: { ...display, ...patch },
    });
  return (
    <>
      <NeedsServer />
      <CalendarLayout
        rows={scheduledRows}
        unscheduled={unscheduledRows}
        moreUnscheduled={unscheduled.hasMore}
        truncated={scheduled.hasMore}
        data={view.data}
        display={display}
        weekStart={view.display.weekStart}
        anchor={anchor}
        today={today}
        canEdit={view.canEdit}
        onDates={(row, dates: Dates) =>
          void view.bulk([row], { kind: "dates", ...dates })
        }
        onOpen={(row) => view.openIssue(row)}
        onNewIssue={(day) => view.newIssueIn(`${field}:${day}`)}
        onAnchor={setAnchor}
        onShowUnscheduled={(on) => setCalendar({ showUnscheduled: on })}
        onMoreUnscheduled={() => void unscheduled.loadMore()}
      />
    </>
  );
}
