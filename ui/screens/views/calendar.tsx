// The calendar layout (06 "Calendar"): tickets on the day of `dateField`,
// and an Unscheduled panel for those without one. Each drop is one SET_DATES.
import { Plus } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { Button } from "../../components/ui/button.js";
import { addDays } from "../../../packages/planning/src/index.js";
import type { TicketRow } from "../../lib/index-api.js";
import { cn } from "../../lib/utils.js";
import { formatDate, t } from "../../strings/index.js";
import type { CalendarDisplay } from "./model/display.js";
import {
  dropOnDay,
  dropOnUnscheduled,
  type DateField,
  type Dates,
} from "./model/dates-drag.js";
import { ticketKey, type ViewsWorkspace } from "./model/workspace.js";

const PRIORITY_RANK: Record<string, number> = {
  URGENT: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
  NONE: 4,
};
const MONTH_CELL_LIMIT = 3;

const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const startOfWeek = (day: string, weekStart: number) =>
  addDays(day, -((weekday(day) - weekStart + 7) % 7));

/** The days a calendar shows around `anchor` (a day inside the visible range). */
export function calendarDays(
  display: Pick<CalendarDisplay, "mode" | "days" | "weeks">,
  anchor: string,
  weekStart: number,
): string[] {
  if (display.mode === "byDay")
    return Array.from({ length: display.days }, (_, i) => addDays(anchor, i));
  if (display.mode === "byWeek") {
    const first = startOfWeek(anchor, weekStart);
    return Array.from({ length: display.weeks * 7 }, (_, i) =>
      addDays(first, i),
    );
  }
  const month = anchor.slice(0, 7);
  const first = startOfWeek(`${month}-01`, weekStart);
  let last = `${month}-28`;
  while (addDays(last, 1).startsWith(month)) last = addDays(last, 1);
  const end = addDays(startOfWeek(last, weekStart), 6);
  const days: string[] = [];
  for (let day = first; day <= end; day = addDays(day, 1)) days.push(day);
  return days;
}

/** The cells of the grid: a day each, or a whole week each when a week isn't split by day. */
export function calendarCells(days: string[], byWeek: boolean): string[][] {
  if (!byWeek) return days.map((day) => [day]);
  return Array.from({ length: days.length / 7 }, (_, week) =>
    days.slice(week * 7, week * 7 + 7),
  );
}

/** The first of the month `delta` calendar months from `day`'s. */
export const shiftMonth = (day: string, delta: number) => {
  const date = new Date(`${day.slice(0, 7)}-01T00:00:00Z`);
  date.setUTCMonth(date.getUTCMonth() + delta);
  return date.toISOString().slice(0, 10);
};

const datesOf = (row: TicketRow): Dates => ({
  startDate: row.startDate ?? null,
  dueDate: row.dueDate ?? null,
});

export function CalendarLayout(props: {
  rows: readonly TicketRow[];
  unscheduled: readonly TicketRow[];
  /** More rows without a date than the panel has loaded. */
  moreUnscheduled: boolean;
  /** The day grid holds only the first page of what the window matches. */
  truncated: boolean;
  data: ViewsWorkspace;
  display: CalendarDisplay;
  weekStart: number;
  anchor: string;
  today: string;
  canEdit: boolean;
  onDates: (row: TicketRow, dates: Dates) => void;
  onOpen: (row: TicketRow) => void;
  onNewTicket: (day: string) => void;
  onAnchor: (day: string) => void;
  onShowUnscheduled: (show: boolean) => void;
  onMoreUnscheduled: () => void;
}) {
  const field: DateField = props.display.dateField;
  const days = calendarDays(props.display, props.anchor, props.weekStart);
  const [dragging, setDragging] = useState<TicketRow>();
  const [expanded, setExpanded] = useState<string>();
  const byDay = new Map<string, TicketRow[]>();
  for (const row of props.rows) {
    const day = row[field];
    if (!day) continue;
    byDay.set(day, [...(byDay.get(day) ?? []), row]);
  }
  const order = (rows: TicketRow[]) =>
    [...rows].sort(
      (a, b) =>
        (PRIORITY_RANK[a.priority] ?? 4) - (PRIORITY_RANK[b.priority] ?? 4) ||
        ticketKey(a, props.data).localeCompare(
          ticketKey(b, props.data),
          undefined,
          { numeric: true },
        ),
    );
  const month = props.display.mode === "month";
  const weekly = props.display.mode === "byWeek";
  const cells = calendarCells(days, weekly && !props.display.splitByDay);
  const weeks = props.display.weeks;
  const grid: CSSProperties = weekly
    ? {
        gridTemplateColumns: `repeat(${weeks}, minmax(0, 1fr))`,
        ...(props.display.splitByDay
          ? {
              gridTemplateRows: "repeat(7, minmax(0, 1fr))",
              gridAutoFlow: "column",
            }
          : {}),
      }
    : {
        gridTemplateColumns: `repeat(${
          props.display.mode === "byDay" ? props.display.days : 7
        }, minmax(0, 1fr))`,
      };
  const stepDays =
    props.display.mode === "byDay"
      ? props.display.days
      : props.display.weeks * 7;
  const shift = (sign: 1 | -1) =>
    props.onAnchor(
      month
        ? shiftMonth(props.anchor, sign)
        : addDays(props.anchor, sign * stepDays),
    );

  const card = (row: TicketRow) => (
    <button
      key={row.id}
      type="button"
      draggable={props.canEdit}
      data-testid={`calendar-ticket-${row.id}`}
      onDragStart={() => setDragging(row)}
      onDragEnd={() => setDragging(undefined)}
      onClick={() => props.onOpen(row)}
      className="block w-full truncate rounded-sm bg-muted px-1.5 py-0.5 text-start text-xs hover:bg-accent"
    >
      {row.title}
    </button>
  );
  const drop = (compute: (row: TicketRow) => Dates | null, row?: TicketRow) => {
    const target = row ?? dragging;
    setDragging(undefined);
    if (!target) return;
    const next = compute(target);
    if (next) props.onDates(target, next);
  };

  return (
    <div className="flex min-h-0 flex-1" data-testid="calendar">
      {props.display.showUnscheduled && (
        <aside
          data-testid="calendar-unscheduled"
          aria-label={t("views.calendar.unscheduled")}
          className="w-56 shrink-0 overflow-auto border-e p-2"
          onDragOver={(event) => props.canEdit && event.preventDefault()}
          onDrop={() => drop((row) => dropOnUnscheduled(datesOf(row), field))}
        >
          <h2 className="mb-2 text-xs font-medium text-muted-foreground">
            {t("views.calendar.unscheduled")}
          </h2>
          <div className="grid gap-1">
            {props.unscheduled.map((row) => card(row))}
          </div>
          {props.moreUnscheduled && (
            <Button
              variant="ghost"
              size="sm"
              className="mt-1 w-full"
              onClick={props.onMoreUnscheduled}
            >
              {t("views.calendar.moreUnscheduled")}
            </Button>
          )}
        </aside>
      )}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-1 border-b px-2 py-1">
          <Button variant="ghost" size="sm" onClick={() => shift(-1)}>
            {t("views.calendar.prev")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => props.onAnchor(props.today)}
          >
            {t("views.calendar.today")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => shift(1)}>
            {t("views.calendar.next")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="ms-auto"
            onClick={() =>
              props.onShowUnscheduled(!props.display.showUnscheduled)
            }
          >
            {props.display.showUnscheduled
              ? t("views.calendar.hideUnscheduled")
              : t("views.calendar.showUnscheduled")}
          </Button>
        </div>
        <div
          className="grid min-h-0 flex-1 auto-rows-fr overflow-auto"
          style={grid}
        >
          {cells.map((cell) => {
            const [first] = cell;
            const rows = order(cell.flatMap((day) => byDay.get(day) ?? []));
            const shown =
              month && expanded !== first
                ? rows.slice(0, MONTH_CELL_LIMIT)
                : rows;
            const label =
              cell.length > 1
                ? `${formatDate(first)} - ${formatDate(cell[cell.length - 1])}`
                : formatDate(first);
            return (
              <div
                key={first}
                data-testid={`calendar-${cell.length > 1 ? "week" : "day"}-${first}`}
                data-today={cell.includes(props.today) || undefined}
                className={cn(
                  "group relative min-h-24 border-b border-e p-1",
                  cell.includes(props.today) && "bg-accent/40",
                )}
                onDragOver={(event) => props.canEdit && event.preventDefault()}
                onDrop={() =>
                  drop((row) => dropOnDay(datesOf(row), field, first))
                }
              >
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>{label}</span>
                  {props.canEdit && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="size-5 opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                      aria-label={t("views.calendar.add", {
                        date: formatDate(first),
                      })}
                      onClick={() => props.onNewTicket(first)}
                    >
                      <Plus />
                    </Button>
                  )}
                </div>
                <div className="mt-1 grid gap-0.5">
                  {shown.map((row) => card(row))}
                  {month &&
                    rows.length > MONTH_CELL_LIMIT &&
                    expanded !== first && (
                      <button
                        type="button"
                        className="text-start text-xs text-muted-foreground"
                        onClick={() => setExpanded(first)}
                      >
                        {t("views.calendar.more", {
                          count: rows.length - MONTH_CELL_LIMIT,
                        })}
                      </button>
                    )}
                </div>
              </div>
            );
          })}
        </div>
        {props.truncated && (
          <p
            role="status"
            className="border-t px-3 py-1 text-xs text-muted-foreground"
          >
            {t("views.calendar.truncated")}
          </p>
        )}
      </div>
    </div>
  );
}
