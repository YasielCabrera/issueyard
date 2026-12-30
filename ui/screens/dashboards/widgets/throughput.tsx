import { useState, type KeyboardEvent } from "react";
import type { FilterSet } from "../../../../packages/filters/src/index.js";
import { daysBetween } from "../../../../packages/planning/src/index.js";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "../../../components/ui/tooltip.js";
import { formatDate, t } from "../../../strings/index.js";
import { useDashboardsApi } from "../api.js";
import { StateView } from "../state-view.js";
import { useWidgetData } from "../use-widget-data.js";
import { keyOf, queryOf, type WidgetProps } from "./shared.js";

type Granularity = "DAY" | "WEEK";
/** One pair of bars: a day, or a week by its Monday. */
export type Period = { start: string; created: number; completed: number };

const HATCH =
  "repeating-linear-gradient(135deg, transparent 0 3px, color-mix(in oklab, var(--background) 70%, transparent) 3px 5px)";

const monthOf = (day: string) =>
  new Intl.DateTimeFormat(undefined, {
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));

/** The axis top: the largest bar rounded up to a multiple of 4, so the middle line is whole. */
const axisMax = (periods: readonly Period[]) =>
  Math.max(
    4,
    Math.ceil(
      Math.max(0, ...periods.flatMap((p) => [p.created, p.completed])) / 4,
    ) * 4,
  );

const dayOfMonth = (day: string) => Number(day.slice(8));
const isMonday = (day: string) =>
  new Date(`${day}T00:00:00Z`).getUTCDay() === 1;

/**
 * What sits under each period: weeks name their month where it starts; days
 * show their number (only Mondays past 16 bars), with the month on the first
 * label of each month.
 */
export function axisLabels(
  periods: readonly Period[],
  granularity: Granularity,
): { month: string | null; day: number | null }[] {
  if (granularity === "WEEK")
    return periods.map(({ start }, i) => ({
      month: i === 0 || dayOfMonth(start) <= 7 ? monthOf(start) : null,
      day: null,
    }));
  const every = periods.length <= 16;
  let named: string | null = null;
  return periods.map(({ start }) => {
    if (!every && !isMonday(start)) return { month: null, day: null };
    const month = start.slice(0, 7);
    const first = month !== named;
    named = month;
    return { month: first ? monthOf(start) : null, day: dayOfMonth(start) };
  });
}

export function ThroughputWidget(props: WidgetProps) {
  const { values, context } = props;
  const api = useDashboardsApi();
  const filters = values.filters as FilterSet;
  const granularity = values.granularity as Granularity;
  const count = (granularity === "DAY" ? values.days : values.weeks) as number;
  const { state, retry } = useWidgetData<Period[]>(
    api
      ? async () => {
          const query = queryOf(context, filters);
          return granularity === "DAY"
            ? (await api.throughputDays(query, count)).map(
                ({ day, ...counts }) => ({ start: day, ...counts }),
              )
            : (await api.throughput(query, count)).map(
                ({ weekStart, ...counts }) => ({ start: weekStart, ...counts }),
              );
        }
      : undefined,
    {
      key: keyOf(context, filters, granularity, count),
      workspaceId: context.workspaceId,
      signal: props.signal,
    },
  );
  return (
    <StateView state={state} retry={retry} shape="chart">
      {(rows) => (
        <Throughput
          rows={rows}
          granularity={granularity}
          today={context.today}
        />
      )}
    </StateView>
  );
}

function Throughput(props: {
  rows: Period[];
  granularity: Granularity;
  today: string;
}) {
  const { rows } = props;
  const daily = props.granularity === "DAY";
  const max = axisMax(rows);
  const current = (row: Period) =>
    daysBetween(row.start, props.today) < (daily ? 1 : 7);
  const complete = rows.filter((row) => !current(row));
  const average = complete.length
    ? complete.reduce((sum, row) => sum + row.completed, 0) / complete.length
    : null;
  const labels = axisLabels(rows, props.granularity);
  const axisWidth = `${Math.max(2, String(max).length)}ch`;
  const [focusable, setFocusable] = useState<string | null>(null);
  const tabStop = rows.some((row) => row.start === focusable)
    ? focusable
    : rows.at(-1)?.start;
  const step = (event: KeyboardEvent<HTMLButtonElement>) => {
    const by =
      event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
    const item = event.currentTarget.parentElement;
    const next =
      by > 0 ? item?.nextElementSibling : item?.previousElementSibling;
    const button = by ? next?.querySelector("button") : null;
    if (!button) return;
    event.preventDefault();
    button.focus();
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1">
      <div className="flex min-h-15 flex-1 gap-2">
        <div
          aria-hidden
          className="-my-[7px] flex shrink-0 flex-col justify-between text-end text-[11px] text-muted-foreground tabular-nums"
          style={{ width: axisWidth }}
        >
          <span>{max}</span>
          <span>{max / 2}</span>
          <span>0</span>
        </div>
        <ul
          aria-label={t("dashboards.type.throughput")}
          className="relative flex min-w-0 flex-1 items-stretch gap-1.5 border-b"
        >
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-0 border-t"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-border/60"
          />
          {rows.map((row) => {
            const now = current(row);
            const label = t(
              daily
                ? now
                  ? "dashboards.throughput.daySoFar"
                  : "dashboards.throughput.day"
                : now
                  ? "dashboards.throughput.weekSoFar"
                  : "dashboards.throughput.week",
              {
                date: formatDate(row.start),
                created: row.created,
                completed: row.completed,
              },
            );
            return (
              <li key={row.start} className="flex min-w-0 flex-1">
                <Tooltip>
                  <TooltipTrigger asChild>
                    <button
                      type="button"
                      aria-label={label}
                      data-period={row.start}
                      tabIndex={row.start === tabStop ? 0 : -1}
                      onFocus={() => setFocusable(row.start)}
                      onKeyDown={step}
                      data-current={now || undefined}
                      className="relative flex w-full min-w-0 items-end justify-center gap-0.5 rounded-t-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                    >
                      <span
                        data-series="created"
                        className="block max-w-3.5 min-h-px flex-1 rounded-t-[3px] bg-muted-foreground/45"
                        style={{
                          height: `${(row.created / max) * 100}%`,
                          ...(now ? { backgroundImage: HATCH } : {}),
                        }}
                      />
                      <span
                        data-series="completed"
                        className="block max-w-3.5 min-h-px flex-1 rounded-t-[3px] bg-foreground"
                        style={{
                          height: `${(row.completed / max) * 100}%`,
                          ...(now ? { backgroundImage: HATCH } : {}),
                        }}
                      />
                    </button>
                  </TooltipTrigger>
                  <TooltipContent>{label}</TooltipContent>
                </Tooltip>
              </li>
            );
          })}
        </ul>
      </div>
      <div
        aria-hidden
        className="flex h-4 gap-1.5 text-[11px] text-muted-foreground"
        style={{ marginInlineStart: `calc(${axisWidth} + 0.5rem)` }}
      >
        {rows.map((row, i) => (
          <span key={row.start} className="min-w-0 flex-1 whitespace-nowrap">
            {labels[i].month}
            {labels[i].month !== null && labels[i].day !== null && " "}
            {labels[i].day}
          </span>
        ))}
      </div>
      <p className="flex flex-wrap items-center gap-x-3.5 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span
            aria-hidden
            className="size-2.5 rounded-[2px] bg-muted-foreground/45"
          />
          {t("dashboards.throughput.created")}
        </span>
        <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span aria-hidden className="size-2.5 rounded-[2px] bg-foreground" />
          {t("dashboards.throughput.completed")}
        </span>
        {average !== null && (
          <span className="ms-auto whitespace-nowrap tabular-nums">
            {t(
              daily
                ? "dashboards.throughput.averageDay"
                : "dashboards.throughput.average",
              { average: average.toFixed(1) },
            )}
          </span>
        )}
      </p>
    </div>
  );
}
