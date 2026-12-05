// The burn-up chart of cycles, initiatives and dashboards (11 "Widget
// catalog", 12 §3.8): one inline SVG whose marks are the design system's
// series, each told apart by weight, dash and fill, never by hue.
import { formatDate, t } from "../../strings/index.js";
import { useDashboardsApi, type BurnupResult } from "./api.js";
import { StateView } from "./state-view.js";
import { useWidgetData } from "./use-widget-data.js";
import { viewerToday, viewerTimeZone } from "./today.js";

/** The burn-up chart of cycles, initiatives and dashboards (11 "Widget catalog", 12 §3.8). */
export type BurnupChartProps = {
  workspaceId: string;
  projectId?: string;
  source: {
    kind: "CYCLE" | "ACTIVE_CYCLE" | "INITIATIVE" | "ALL";
    cycleId?: string;
    initiativeId?: string;
  };
  measure: "COUNT" | "POINTS";
  days?: number;
  forecastWeeks?: number;
  forecast?: "LINE" | "RANGE";
  /** Re-runs the query, for a widget's Refresh. */
  signal?: number;
};

const DAY_MS = 86_400_000;
const WIDTH = 600;
const HEIGHT = 280;
const MARGIN = { left: 36, right: 12, top: 12, bottom: 24 };

const dayNumber = (day: string) => Math.floor(Date.parse(day) / DAY_MS);
const addDays = (day: string, count: number) =>
  new Date((dayNumber(day) + count) * DAY_MS).toISOString().slice(0, 10);

/** Days from `from` to `to`, negative when `to` is earlier. */
export const daysBetween = (from: string, to: string) =>
  dayNumber(to) - dayNumber(from);

export function BurnupChart(props: BurnupChartProps) {
  const api = useDashboardsApi();
  const days = props.days ?? 90;
  const weeks = props.forecastWeeks ?? 4;
  const key = JSON.stringify([
    props.workspaceId,
    props.projectId,
    props.source,
    props.measure,
    days,
    weeks,
  ]);
  const { state, retry } = useWidgetData<BurnupResult>(
    api
      ? () =>
          api.burnup({
            query: {
              workspaceId: props.workspaceId,
              projectId: props.projectId ?? null,
              today: viewerToday(),
              timeZone: viewerTimeZone(),
            },
            source: props.source,
            measure: props.measure,
            days,
            forecastWeeks: weeks,
          })
      : undefined,
    { key, workspaceId: props.workspaceId, clock: true },
  );
  return (
    <StateView state={state} retry={retry}>
      {(result) => (
        <BurnupFigure
          result={result}
          forecast={props.forecast ?? "RANGE"}
          capFuture={
            props.source.kind !== "CYCLE" &&
            props.source.kind !== "ACTIVE_CYCLE"
          }
        />
      )}
    </StateView>
  );
}

/** The chart, its legend and its caption for a loaded series. */
export function BurnupFigure(props: {
  result: BurnupResult;
  forecast: "LINE" | "RANGE";
  capFuture: boolean;
}) {
  const { result } = props;
  const series = result.days;
  if (series.length === 0)
    return (
      <p className="text-xs text-muted-foreground">
        {t("dashboards.burnup.empty")}
      </p>
    );
  const first = series[0].date;
  const today = series.at(-1)!.date;
  const projection = result.forecast;
  const history = daysBetween(first, today) + 1;
  let axisEnd = today;
  for (const day of [result.endDate, projection?.projected])
    if (day && day > axisEnd) axisEnd = day;
  if (props.capFuture && axisEnd > addDays(today, history * 2))
    axisEnd = addDays(today, history * 2);
  const span = Math.max(1, daysBetween(first, axisEnd));
  const last = series.at(-1)!;
  const atEnd = (target: string) =>
    last.scope + (projection?.growth ?? 0) * daysBetween(today, target);
  /** The projection toward `target`, cut where it meets the axis end. */
  const toward = (target: string) => {
    const reach = daysBetween(today, target);
    const room = daysBetween(today, axisEnd);
    const share = reach <= room || reach === 0 ? 1 : room / reach;
    return {
      day: share === 1 ? target : axisEnd,
      value: last.completed + share * (atEnd(target) - last.completed),
    };
  };
  const projected = projection ? toward(projection.projected) : null;
  const optimistic = projection ? toward(projection.optimistic) : null;
  const pessimistic = projection ? toward(projection.pessimistic) : null;
  const top =
    Math.max(
      1,
      ...series.map((day) => day.scope),
      ...[projected, pessimistic].map((point) => point?.value ?? 0),
    ) * 1.1;
  const x = (day: string) =>
    MARGIN.left +
    (daysBetween(first, day) / span) * (WIDTH - MARGIN.left - MARGIN.right);
  const y = (value: number) =>
    HEIGHT -
    MARGIN.bottom -
    (value / top) * (HEIGHT - MARGIN.top - MARGIN.bottom);
  const line = (pick: (day: (typeof series)[number]) => number) =>
    series.map((day) => `${x(day.date)},${y(pick(day))}`).join(" ");
  const area = (pick: (day: (typeof series)[number]) => number) =>
    `M${x(first)},${y(0)} L${line(pick).replaceAll(" ", " L")} L${x(today)},${y(0)} Z`;

  const caption = captionOf(result);
  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      <svg
        role="img"
        aria-label={t("dashboards.burnup.label")}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        className="min-h-0 w-full flex-1"
        preserveAspectRatio="none"
      >
        {[0, 0.25, 0.5, 0.75, 1].map((share) => (
          <line
            key={share}
            data-series="grid"
            className="stroke-border/50"
            strokeWidth={1}
            x1={MARGIN.left}
            x2={WIDTH - MARGIN.right}
            y1={y(top * share)}
            y2={y(top * share)}
          />
        ))}
        {[0, 0.5, 1].map((share) => (
          <text
            key={share}
            className="fill-muted-foreground text-xs tabular-nums"
            x={MARGIN.left - 4}
            y={y(top * share) + 3}
            textAnchor="end"
          >
            {Math.round(top * share)}
          </text>
        ))}
        <text
          className="fill-muted-foreground text-xs tabular-nums"
          x={MARGIN.left}
          y={HEIGHT - 6}
        >
          {formatDate(first)}
        </text>
        {result.endDate && daysBetween(first, result.endDate) <= span && (
          <g data-series="end">
            <line
              className="stroke-border"
              strokeWidth={1}
              x1={x(result.endDate)}
              x2={x(result.endDate)}
              y1={MARGIN.top}
              y2={HEIGHT - MARGIN.bottom}
            />
            <text
              className="fill-muted-foreground text-xs"
              x={x(result.endDate) - 4}
              y={MARGIN.top + 10}
              textAnchor="end"
            >
              {t("dashboards.burnup.end")}
            </text>
          </g>
        )}
        <path
          data-series="started-area"
          className="fill-chart-2/15"
          d={area((day) => day.started)}
        />
        <path
          data-series="completed-area"
          className="fill-foreground/12"
          d={area((day) => day.completed)}
        />
        <polyline
          data-series="scope"
          className="fill-none stroke-muted-foreground"
          strokeWidth={1.5}
          points={line((day) => day.scope)}
        />
        <polyline
          data-series="started"
          className="fill-none stroke-chart-2"
          strokeWidth={1.5}
          points={line((day) => day.started)}
        />
        <polyline
          data-series="completed"
          className="fill-none stroke-foreground"
          strokeWidth={2}
          points={line((day) => day.completed)}
        />
        {optimistic && pessimistic && props.forecast === "RANGE" && (
          <polygon
            data-series="range"
            className="fill-foreground/8"
            points={[
              `${x(today)},${y(last.completed)}`,
              `${x(optimistic.day)},${y(optimistic.value)}`,
              `${x(pessimistic.day)},${y(pessimistic.value)}`,
            ].join(" ")}
          />
        )}
        {projected && (
          <line
            data-series="projection"
            className="stroke-foreground/60"
            strokeWidth={1.5}
            strokeDasharray="4 4"
            x1={x(today)}
            y1={y(last.completed)}
            x2={x(projected.day)}
            y2={y(projected.value)}
          />
        )}
        <line
          data-series="today"
          className="stroke-primary"
          strokeWidth={1}
          x1={x(today)}
          x2={x(today)}
          y1={MARGIN.top}
          y2={HEIGHT - MARGIN.bottom}
        />
      </svg>
      <ul className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
        {(["scope", "started", "completed"] as const).map((name) => (
          <li key={name}>{t(`dashboards.burnup.legend.${name}`)}</li>
        ))}
        {projection && <li>{t("dashboards.burnup.legend.projection")}</li>}
      </ul>
      {caption && (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          {caption.tone && (
            <span
              data-testid="burnup-dot"
              className={`size-1.5 rounded-full ${caption.tone === "on" ? "bg-health-on-track" : "bg-health-off-track"}`}
            />
          )}
          {caption.text}
        </p>
      )}
      {result.unestimated > 0 && (
        <p className="text-xs text-muted-foreground">
          {t("dashboards.burnup.unestimated", { count: result.unestimated })}
        </p>
      )}
    </div>
  );
}

function captionOf(
  result: BurnupResult,
): { text: string; tone: "on" | "off" | null } | null {
  const projection = result.forecast;
  if (!projection) {
    if (result.noForecast === "NO_COMPLETIONS")
      return { text: t("dashboards.burnup.noCompletions"), tone: null };
    if (result.noForecast === "NOTHING_LEFT")
      return { text: t("dashboards.burnup.nothingLeft"), tone: null };
    return null;
  }
  const date = formatDate(projection.projected);
  if (!result.endDate)
    return { text: t("dashboards.burnup.projected", { date }), tone: null };
  const late = daysBetween(result.endDate, projection.projected);
  return late <= 0
    ? { text: t("dashboards.burnup.onPace", { date }), tone: "on" }
    : { text: t("dashboards.burnup.late", { date, days: late }), tone: "off" };
}
