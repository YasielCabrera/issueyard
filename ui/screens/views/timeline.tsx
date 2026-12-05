// The timeline layout (06 "Timeline"): a sticky label column and a day
// track. Bars and diamonds drag by whole days; each drop is one SET_DATES.
import { useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { Button } from "../../components/ui/button.js";
import { addDays } from "../../../packages/planning/src/index.js";
import type { TicketRow } from "../../lib/index-api.js";
import { cn } from "../../lib/utils.js";
import { formatDate, formatRange, t } from "../../strings/index.js";
import {
  daysBetween,
  dragEdge,
  moveBar,
  paintDates,
  type DateField,
  type Dates,
} from "./model/dates-drag.js";
import { ticketKey, type ViewsWorkspace } from "./model/workspace.js";

export type TimelineScale = "week" | "month" | "quarter";
export const PX_PER_DAY: Record<TimelineScale, number> = {
  week: 32,
  month: 12,
  quarter: 5,
};
const ROW = 36;
const LABEL = 220;

type Gesture =
  | { kind: "move" | DateField; id: string; x: number }
  | { kind: "paint"; id: string; x: number };

const datesOf = (row: TicketRow): Dates => ({
  startDate: row.startDate ?? null,
  dueDate: row.dueDate ?? null,
});

export function TimelineLayout(props: {
  /** The tickets with a date, inside the window. */
  rows: readonly TicketRow[];
  /** The tickets with neither date: how many, and the rows once unfolded. */
  undated: {
    rows: readonly TicketRow[];
    count: number;
    hasMore: boolean;
    onUnfold: (open: boolean) => void;
    onMore: () => void;
  };
  data: ViewsWorkspace;
  /** The first day of the track. */
  from: string;
  /** The number of days of the track. */
  days: number;
  scale: TimelineScale;
  today: string;
  canEdit: boolean;
  onDates: (row: TicketRow, dates: Dates) => void;
  onOpen: (row: TicketRow) => void;
}) {
  const px = PX_PER_DAY[props.scale];
  const dated = props.rows;
  const undated = props.undated.rows;
  const [unfolded, setUnfolded] = useState(false);
  const scroller = useRef<HTMLDivElement>(null);
  const [preview, setPreview] = useState<{ id: string; dates: Dates }>();
  const gesture = useRef<Gesture | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const x = (day: string) => daysBetween(props.from, day) * px;
  const trackDay = (clientX: number) => {
    const left = track.current?.getBoundingClientRect().left ?? 0;
    return addDays(props.from, Math.floor((clientX - left) / px));
  };

  const scrollToToday = () => {
    const el = scroller.current;
    if (el)
      el.scrollLeft = Math.max(
        0,
        x(props.today) - Math.round(((el.clientWidth || 900) - LABEL) / 3),
      );
  };
  // The view opens scrolled to today (06 "Timeline").
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useLayoutEffect(scrollToToday, [props.from, props.days, props.scale]);

  const begin = (
    event: PointerEvent,
    row: TicketRow,
    kind: "move" | DateField | "paint",
  ) => {
    if (!props.canEdit) return;
    event.stopPropagation();
    // The drag keeps its events when the pointer leaves the bar.
    try {
      event.currentTarget.setPointerCapture?.(event.pointerId);
    } catch {
      // A pointer that is already gone can't be captured.
    }
    gesture.current = { kind, id: row.id, x: event.clientX };
  };
  const move = (event: PointerEvent, row: TicketRow) => {
    const g = gesture.current;
    if (!g || g.id !== row.id) return;
    if (g.kind === "paint") {
      setPreview({
        id: row.id,
        dates: paintDates(trackDay(g.x), trackDay(event.clientX)),
      });
      return;
    }
    const days = Math.round((event.clientX - g.x) / px);
    const next =
      g.kind === "move"
        ? moveBar(datesOf(row), days)
        : dragEdge(datesOf(row), g.kind, days);
    setPreview(next ? { id: row.id, dates: next } : undefined);
  };
  const end = (row: TicketRow) => {
    const g = gesture.current;
    gesture.current = null;
    const shown = preview;
    setPreview(undefined);
    if (!g) return;
    if (!shown || shown.id !== row.id) return props.onOpen(row);
    props.onDates(row, shown.dates);
  };

  const label = (row: TicketRow) => (
    <button
      type="button"
      className="flex w-full min-w-0 items-center gap-2 px-2 text-start text-xs hover:bg-accent"
      style={{ height: ROW }}
      onClick={() => props.onOpen(row)}
    >
      <span className="shrink-0 text-muted-foreground">
        {ticketKey(row, props.data)}
      </span>
      <span className="truncate">{row.title}</span>
    </button>
  );

  const bar = (row: TicketRow, index: number) => {
    const dates = preview?.id === row.id ? preview.dates : datesOf(row);
    const key = ticketKey(row, props.data);
    const common = {
      "data-testid": `timeline-item-${row.id}`,
      style: { top: index * ROW + 6 },
      onPointerMove: (event: PointerEvent) => move(event, row),
      onPointerUp: () => end(row),
    };
    if (dates.startDate && dates.dueDate)
      return (
        <div
          key={row.id}
          {...common}
          role="button"
          tabIndex={0}
          aria-label={t("views.timeline.bar", {
            key,
            title: row.title,
            range: formatRange(dates.startDate, dates.dueDate),
          })}
          className="absolute flex h-6 touch-none items-center overflow-hidden rounded-sm bg-primary/20 px-1 text-xs"
          style={{
            top: index * ROW + 6,
            left: x(dates.startDate),
            width: (daysBetween(dates.startDate, dates.dueDate) + 1) * px,
          }}
          onPointerDown={(event) => begin(event, row, "move")}
        >
          <span
            data-testid={`timeline-edge-startDate-${row.id}`}
            className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize"
            onPointerDown={(event) => begin(event, row, "startDate")}
          />
          <span className="truncate">{row.title}</span>
          <span
            data-testid={`timeline-edge-dueDate-${row.id}`}
            className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize"
            onPointerDown={(event) => begin(event, row, "dueDate")}
          />
        </div>
      );
    const day = (dates.startDate ?? dates.dueDate)!;
    return (
      <div
        key={row.id}
        {...common}
        role="button"
        tabIndex={0}
        aria-label={t("views.timeline.diamond", {
          key,
          title: row.title,
          date: formatDate(day),
        })}
        className="absolute size-4 rotate-45 touch-none rounded-[2px] bg-primary"
        style={{ top: index * ROW + 10, left: x(day) + px / 2 - 8 }}
        onPointerDown={(event) => begin(event, row, "move")}
      />
    );
  };

  const width = props.days * px;
  const weekends = Array.from({ length: props.days }, (_, i) => i).filter(
    (i) => {
      const weekday = new Date(
        `${addDays(props.from, i)}T00:00:00Z`,
      ).getUTCDay();
      return weekday === 0 || weekday === 6;
    },
  );
  const emptyTrack = (row: TicketRow, index: number) => (
    <div
      key={row.id}
      data-testid={`timeline-empty-${row.id}`}
      aria-label={t("views.timeline.track", {
        key: ticketKey(row, props.data),
      })}
      className="absolute inset-x-0 touch-none"
      style={{ top: index * ROW, height: ROW }}
      onPointerDown={(event) => begin(event, row, "paint")}
      onPointerMove={(event) => move(event, row)}
      onPointerUp={() => end(row)}
    />
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center border-b px-2 py-1">
        <Button variant="ghost" size="sm" onClick={scrollToToday}>
          {t("views.timeline.today")}
        </Button>
      </div>
      <div
        ref={scroller}
        className="flex min-h-0 flex-1 overflow-auto"
        data-testid="timeline"
      >
        <div
          className="sticky left-0 z-10 shrink-0 border-e bg-background"
          style={{ width: LABEL }}
        >
          {dated.map((row) => (
            <div key={row.id}>{label(row)}</div>
          ))}
          {props.undated.count > 0 && (
            <button
              type="button"
              aria-expanded={unfolded}
              className="w-full px-2 text-start text-xs text-muted-foreground hover:bg-accent"
              style={{ height: ROW }}
              onClick={() => {
                setUnfolded(!unfolded);
                props.undated.onUnfold(!unfolded);
              }}
            >
              {t("views.timeline.undated", { count: props.undated.count })}
            </button>
          )}
          {unfolded &&
            undated.map((row) => <div key={row.id}>{label(row)}</div>)}
          {unfolded && props.undated.hasMore && (
            <button
              type="button"
              className="w-full px-2 text-start text-xs text-muted-foreground hover:bg-accent"
              style={{ height: ROW }}
              onClick={props.undated.onMore}
            >
              {t("views.timeline.moreUndated")}
            </button>
          )}
        </div>
        <div
          ref={track}
          className="relative shrink-0"
          style={{
            width,
            height: (dated.length + 1 + (unfolded ? undated.length : 0)) * ROW,
          }}
        >
          {weekends.map((i) => (
            <div
              key={i}
              aria-hidden
              className="absolute inset-y-0 bg-muted/40"
              style={{ left: i * px, width: px }}
            />
          ))}
          <div
            data-testid="timeline-today"
            aria-label={t("views.timeline.today")}
            className={cn("absolute inset-y-0 w-px bg-primary")}
            style={{ left: x(props.today) }}
          />
          {dated.map((row, index) => bar(row, index))}
          {unfolded && (
            <div
              className="absolute inset-x-0"
              style={{ top: (dated.length + 1) * ROW }}
            >
              {undated.map((row, index) => emptyTrack(row, index))}
              {preview && undated.some((r) => r.id === preview.id) && (
                <div
                  aria-hidden
                  className="absolute h-6 rounded-sm bg-primary/30"
                  style={{
                    top:
                      undated.findIndex((r) => r.id === preview.id) * ROW + 6,
                    left: x(preview.dates.startDate!),
                    width:
                      (daysBetween(
                        preview.dates.startDate!,
                        preview.dates.dueDate!,
                      ) +
                        1) *
                      px,
                  }}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
