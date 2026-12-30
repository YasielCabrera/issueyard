import { useEffect, useRef, useState, type PointerEvent } from "react";
import { toast } from "sonner";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../components/ui/tooltip.js";
import { cn } from "../../lib/utils.js";
import { formatRange, t } from "../../strings/index.js";
import type { CycleRow } from "./api.js";
import { addDays, daysBetween, percent } from "./model.js";
import { collides, dragged, type Drag } from "./timeline-math.js";

const PX_PER_DAY = 12;
const LABEL = 256;
const ROW = 40;
const HEADING = 32;
const HEADER = 32;
const BAR = 28;
const WIDE = 96;

type Moved = { startDate: string; endDate: string };
type Line =
  | { kind: "heading"; label: string; y: number }
  | { kind: "row"; row: CycleRow; y: number };

const GROUPS = [
  ["ACTIVE", "cycles.group.active"],
  ["UPCOMING", "cycles.group.upcoming"],
  ["COMPLETED", "cycles.group.completedShort"],
] as const;

const monthLabel = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(undefined, {
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });

/** Day axis with a today marker and one bar per cycle, grouped as the table is (09 "Cycles list", 12 §5.5). */
export function CycleTimeline(props: {
  rows: readonly CycleRow[];
  today: string;
  canEdit: boolean;
  /** One `UPDATE_CYCLE` per finished drag; resolves with an error name when refused. */
  onMove: (id: string, dates: Moved) => Promise<string | undefined>;
  onOpen: (id: string) => void;
}) {
  const { rows, today } = props;
  const axisStart = addDays(
    rows.reduce((min, r) => (r.startDate < min ? r.startDate : min), today),
    -7,
  );
  const last = rows.reduce(
    (max, r) => (r.endDate > max ? r.endDate : max),
    today,
  );
  const days = daysBetween(axisStart, last) + 15;
  const left = (day: string) => daysBetween(axisStart, day) * PX_PER_DAY;
  const [preview, setPreview] = useState<{ id: string; dates: Moved }>();
  const scroller = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    id: string;
    mode: Drag;
    x: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    const box = scroller.current;
    if (box) box.scrollLeft = left(today) - (box.clientWidth - LABEL) / 2;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [axisStart, today]);

  const lines: Line[] = [];
  let y = HEADER;
  for (const [state, key] of GROUPS) {
    const inGroup = rows.filter((r) => r.state === state);
    if (inGroup.length === 0) continue;
    lines.push({
      kind: "heading",
      label: t(key),
      y,
    });
    y += HEADING;
    for (const row of inGroup) {
      lines.push({ kind: "row", row, y });
      y += ROW;
    }
  }

  const months: { day: string; label: string }[] = [];
  for (let i = 0; i < days; i += 1) {
    const day = addDays(axisStart, i);
    if (i === 0 || day.endsWith("-01"))
      months.push({ day, label: monthLabel(day) });
  }
  const weekends = Array.from({ length: days }, (_, i) => i).filter((i) => {
    const weekday = new Date(`${addDays(axisStart, i)}T00:00:00Z`).getUTCDay();
    return weekday === 0 || weekday === 6;
  });

  const begin = (event: PointerEvent, row: CycleRow, mode: Drag) => {
    if (!props.canEdit || row.state === "COMPLETED") return;
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { id: row.id, mode, x: event.clientX, moved: false };
  };
  const update = (event: PointerEvent, row: CycleRow) => {
    const current = drag.current;
    if (!current || current.id !== row.id) return;
    const delta = Math.round((event.clientX - current.x) / PX_PER_DAY);
    const dates = dragged(row, row.state, current.mode, delta, today);
    current.moved = delta !== 0;
    setPreview(dates ? { id: row.id, dates } : undefined);
  };
  const finish = async (row: CycleRow) => {
    const current = drag.current;
    drag.current = null;
    const shown = preview;
    setPreview(undefined);
    if (!current?.moved) return props.onOpen(row.id);
    if (!shown || shown.id !== row.id) return;
    const others = rows.filter(
      (r) => r.id !== row.id && r.state !== "COMPLETED",
    );
    if (collides(others, shown.dates)) {
      toast(t("cycles.timeline.overlap"));
      return;
    }
    const failure = await props.onMove(row.id, shown.dates);
    if (failure === "CycleOverlap") toast(t("cycles.timeline.overlap"));
  };

  return (
    <div
      ref={scroller}
      className="relative min-h-0 flex-1 overflow-auto"
      data-testid="cycle-timeline"
    >
      <div
        className="relative flex"
        style={{ width: LABEL + days * PX_PER_DAY, height: y }}
      >
        <div
          className="sticky left-0 z-20 shrink-0 border-r bg-background"
          style={{ width: LABEL }}
        >
          {lines.map((line) =>
            line.kind === "heading" ? (
              <h2
                key={line.label}
                className="absolute inset-x-0 flex items-center bg-muted/40 px-4 text-xs font-medium text-muted-foreground"
                style={{ top: line.y, height: HEADING }}
              >
                {line.label}
              </h2>
            ) : (
              <button
                key={line.row.id}
                type="button"
                className="absolute inset-x-0 truncate px-4 text-left text-sm hover:underline"
                style={{ top: line.y, height: ROW }}
                onClick={() => props.onOpen(line.row.id)}
              >
                {line.row.name}
              </button>
            ),
          )}
        </div>
        <div
          className="relative"
          style={{
            width: days * PX_PER_DAY,
            backgroundImage:
              "linear-gradient(to right, color-mix(in oklab, var(--border) 50%, transparent) 1px, transparent 1px)",
            backgroundSize: `${PX_PER_DAY}px 100%`,
          }}
        >
          {weekends.map((i) => (
            <div
              key={i}
              aria-hidden
              className="absolute inset-y-0 bg-muted/40"
              style={{ left: i * PX_PER_DAY, width: PX_PER_DAY }}
            />
          ))}
          <div
            className="sticky top-0 z-10 border-b bg-background"
            style={{ height: HEADER }}
          >
            {months.map((month) => (
              <span
                key={month.day}
                className="absolute top-0 flex h-full items-center pl-1 text-xs text-muted-foreground"
                style={{ left: left(month.day) }}
              >
                {month.label}
              </span>
            ))}
          </div>
          <div
            data-testid="timeline-today"
            aria-label={t("cycles.timeline.today")}
            className="absolute top-0 bottom-0 w-px bg-primary"
            style={{ left: left(today) }}
          />
          {lines.map((line) =>
            line.kind === "row" ? (
              <Bar
                key={line.row.id}
                row={line.row}
                top={line.y + (ROW - BAR) / 2}
                shown={preview?.id === line.row.id ? preview.dates : line.row}
                left={left}
                begin={begin}
                update={update}
                finish={finish}
                onOpen={props.onOpen}
              />
            ) : null,
          )}
        </div>
      </div>
    </div>
  );
}

function Bar(props: {
  row: CycleRow;
  top: number;
  shown: Moved;
  left: (day: string) => number;
  begin: (event: PointerEvent, row: CycleRow, mode: Drag) => void;
  update: (event: PointerEvent, row: CycleRow) => void;
  finish: (row: CycleRow) => Promise<void>;
  onOpen: (id: string) => void;
}) {
  const { row, shown } = props;
  const width = Math.max(
    PX_PER_DAY,
    (daysBetween(shown.startDate, shown.endDate) + 1) * PX_PER_DAY,
  );
  const range = formatRange(shown.startDate, shown.endDate);
  const counts = `${row.progress.completed} / ${row.progress.total - row.progress.canceled}`;
  const wide = width >= WIDE;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          role="button"
          tabIndex={0}
          data-testid={`cycle-bar-${row.id}`}
          data-state={row.state}
          aria-label={t("cycles.timeline.bar", { name: row.name, range })}
          className={cn(
            "absolute flex touch-none items-center overflow-hidden rounded-sm bg-muted px-2",
            row.state === "ACTIVE" && "ring-1 ring-ring",
            row.state === "COMPLETED" && "opacity-60",
            row.state === "UPCOMING" && "cursor-grab",
          )}
          style={{
            top: props.top,
            height: BAR,
            left: props.left(shown.startDate),
            width,
          }}
          onPointerDown={(event) => props.begin(event, row, "move")}
          onPointerMove={(event) => props.update(event, row)}
          onPointerUp={() => void props.finish(row)}
          onKeyDown={(event) => event.key === "Enter" && props.onOpen(row.id)}
        >
          <div
            className="absolute inset-y-0 left-0 bg-foreground/20"
            style={{ width: `${percent(row.progress)}%` }}
          />
          {wide ? (
            <span className="relative flex min-w-0 items-baseline gap-2">
              <span className="truncate text-sm font-medium">{row.name}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {range} · {counts}
              </span>
            </span>
          ) : null}
          {row.state === "UPCOMING" ? (
            <span
              data-testid={`cycle-edge-start-${row.id}`}
              className="absolute inset-y-0 left-0 w-1.5 cursor-ew-resize"
              onPointerDown={(event) => props.begin(event, row, "start")}
            />
          ) : null}
          {row.state !== "COMPLETED" ? (
            <span
              data-testid={`cycle-edge-end-${row.id}`}
              className="absolute inset-y-0 right-0 w-1.5 cursor-ew-resize"
              onPointerDown={(event) => props.begin(event, row, "end")}
            />
          ) : null}
        </div>
      </TooltipTrigger>
      {wide ? null : (
        <TooltipContent>
          {row.name} · {range} · {counts}
        </TooltipContent>
      )}
    </Tooltip>
  );
}
