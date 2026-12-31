import { ArrowDown, ArrowUp, Minus, TriangleAlert } from "lucide-react";
import type { FilterSet } from "../../../../packages/filters/src/index.js";
import { t } from "../../../strings/index.js";
import { useDashboardsApi, type Measure } from "../api.js";
import { StateView } from "../state-view.js";
import {
  TREND_DAYS,
  completedDays,
  sharedBurnup,
  stateSeries,
  trendOf,
  trendSourceOf,
  windowSums,
  type Trend,
} from "../trend.js";
import { useWidgetData } from "../use-widget-data.js";
import { keyOf, queryOf, useSize, type WidgetProps } from "./shared.js";

const lateFilter = (filters: FilterSet) =>
  filters.conditions.some(
    (c) =>
      c.field === "dueDate" &&
      c.op === "before" &&
      (c.values as readonly string[]).includes("today"),
  );

/** `+3`, `−3` with a real minus sign, or `0`. */
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

export function IssueCountWidget(props: WidgetProps) {
  const { values, context, actions } = props;
  const api = useDashboardsApi();
  const filters = values.filters as FilterSet;
  const measure = values.measure as Measure;
  const source = trendSourceOf(filters);
  const { state, retry } = useWidgetData(
    api ? () => api.issueCount(queryOf(context, filters), measure) : undefined,
    {
      key: keyOf(context, filters, measure),
      workspaceId: context.workspaceId,
      clock: JSON.stringify(filters).includes("today"),
      signal: props.signal,
    },
  );
  const series = useWidgetData<{ measure: Measure; points: number[] }>(
    api && source
      ? async () => {
          const query = queryOf(context, null);
          if (source.kind === "COMPLETED") {
            const days = await api.throughputDays(
              query,
              completedDays(source.days),
            );
            return {
              measure: "COUNT",
              points: windowSums(
                days.map((day) => day.completed),
                source.days,
              ),
            };
          }
          const burnup = await sharedBurnup(api, {
            query,
            source: { kind: "ALL" },
            measure,
            days: TREND_DAYS,
            forecastWeeks: 1,
          });
          return {
            measure: burnup.measure,
            points: stateSeries(source, burnup.days),
          };
        }
      : undefined,
    {
      key: keyOf(context, "trend", measure, source),
      workspaceId: context.workspaceId,
      clock: true,
      signal: props.signal,
    },
  ).state;
  return (
    <StateView state={state} retry={retry} shape="tile">
      {(count) => {
        const trend =
          source &&
          series.kind === "ready" &&
          series.data.measure === count.measure
            ? trendOf(source, series.data.points, count.value)
            : null;
        return (
          <Tile
            value={count.value}
            points={count.measure === "POINTS"}
            late={lateFilter(filters) && count.value > 0}
            trend={trend}
            onOpen={actions.drill && (() => actions.drill!(filters))}
          />
        );
      }}
    </StateView>
  );
}

function Tile(props: {
  value: number;
  points: boolean;
  late: boolean;
  trend: Trend | null;
  onOpen?: () => void;
}) {
  const { trend } = props;
  const content = (
    <>
      <span className="flex max-w-full min-w-0 shrink-0 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span
            data-testid="issue-count-value"
            className="text-[30px] leading-[1.1] font-semibold tracking-tight tabular-nums decoration-1 underline-offset-4 group-hover/tile:underline"
          >
            {props.value}
          </span>
          {props.points && (
            <span className="self-end pb-1 text-sm text-muted-foreground">
              {t("dashboards.points")}
            </span>
          )}
          {props.late && (
            <span className="inline-flex items-center gap-1 rounded-full border border-warning/45 py-px ps-1.5 pe-2 text-[11px] font-medium text-warning">
              <TriangleAlert className="size-3" aria-hidden />
              {t("dashboards.tile.late")}
            </span>
          )}
        </span>
        {trend && <Delta trend={trend} />}
      </span>
      {trend && <Sparkline points={trend.points} />}
    </>
  );
  const className =
    "group/tile flex h-full w-full min-w-0 items-start gap-3 rounded-md pb-0.5 text-start";
  return props.onOpen ? (
    <button
      type="button"
      className={`${className} focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none`}
      aria-label={t("dashboards.tile.open", {
        value: [
          props.points
            ? `${props.value} ${t("dashboards.points")}`
            : String(props.value),
          props.late && t("dashboards.tile.late"),
          trend && deltaText(trend),
        ]
          .filter(Boolean)
          .join(", "),
      })}
      onClick={props.onOpen}
    >
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  );
}

const periodOf = (trend: Trend) =>
  trend.source.kind === "COMPLETED"
    ? t("dashboards.tile.vsDays", { count: trend.lookback })
    : t("dashboards.tile.vsWeek");

const deltaText = (trend: Trend) => `${signed(trend.delta)} ${periodOf(trend)}`;

function Delta(props: { trend: Trend }) {
  const { delta } = props.trend;
  const Icon = delta > 0 ? ArrowUp : delta < 0 ? ArrowDown : Minus;
  const period = periodOf(props.trend);
  return (
    <span
      data-testid="issue-count-delta"
      title={deltaText(props.trend)}
      className="flex items-center gap-1 text-xs whitespace-nowrap text-muted-foreground"
    >
      <Icon className="size-3" aria-hidden />
      <span className="font-medium text-foreground tabular-nums">
        {signed(delta)}
      </span>
      <span className="@max-[190px]:hidden">{period}</span>
    </span>
  );
}

function Sparkline(props: { points: number[] }) {
  const [measure, { width, height }] = useSize();
  const { points } = props;
  const min = Math.min(...points);
  const span = Math.max(...points) - min || 1;
  const at = (value: number, i: number) =>
    [
      3 + (i / (points.length - 1)) * (width - 8),
      4 + (1 - (value - min) / span) * (height - 8),
    ] as const;
  const [lastX, lastY] = at(points.at(-1)!, points.length - 1);
  return (
    <span
      ref={measure}
      aria-hidden
      data-testid="issue-count-sparkline"
      className="block h-9 min-w-0 flex-1 self-end text-muted-foreground"
    >
      {width >= 40 && (
        <svg
          width={width}
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          className="block overflow-visible"
        >
          <polyline
            points={points
              .map((value, i) =>
                at(value, i)
                  .map((n) => n.toFixed(1))
                  .join(","),
              )
              .join(" ")}
            fill="none"
            stroke="currentColor"
            strokeWidth={1.5}
            strokeLinejoin="round"
            strokeLinecap="round"
            opacity={0.7}
          />
          <circle
            cx={lastX.toFixed(1)}
            cy={lastY.toFixed(1)}
            r={2.5}
            className="fill-foreground"
          />
        </svg>
      )}
    </span>
  );
}
