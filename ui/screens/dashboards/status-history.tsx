// The issue's status history (11 "Status history on an issue"): a compact bar
// split by each status's share of the issue's life, or one lane per status on
// a shared axis, with Lead time and Cycle time beneath.
import {
  ChevronDown,
  ChevronRight,
  ChartGantt,
  ChartNoAxesColumn,
} from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "../../components/ui/button.js";
import { useAccountPreferences } from "../../lib/account.js";
import { useOptionalWorkspace } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import { useDashboardsApi, type StatusStretch } from "./api.js";
import { StateView } from "./state-view.js";
import { useWidgetData } from "./use-widget-data.js";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "2d 3h", "5h 10m", "40s": the two largest units of a duration. */
export function formatDuration(ms: number): string {
  const value = Math.max(0, ms);
  if (value < MINUTE) return `${Math.round(value / 1000)}s`;
  const parts: [number, string][] = [
    [Math.floor(value / DAY), "d"],
    [Math.floor((value % DAY) / HOUR), "h"],
    [Math.floor((value % HOUR) / MINUTE), "m"],
  ];
  return parts
    .filter(([n]) => n > 0)
    .slice(0, 2)
    .map(([n, unit]) => `${n}${unit}`)
    .join(" ");
}

export type StatusMetrics = {
  perStatus: Map<string, { ms: number; stretches: number }>;
  lifeMs: number;
  /** Null until the issue is completed. */
  leadMs: number | null;
  /** Null until the issue is completed, and when it never started. */
  cycleMs: number | null;
};

const length = (stretch: StatusStretch, now: number) =>
  Math.max(
    0,
    (stretch.leftAt ? Date.parse(stretch.leftAt) : now) -
      Date.parse(stretch.enteredAt),
  );

/**
 * Time in each status and the two lead figures. A stretch that came out
 * negative through clock skew counts 0.
 */
export function statusMetrics(
  stretches: readonly StatusStretch[],
  createdAt: string,
  now = Date.now(),
): StatusMetrics {
  const perStatus = new Map<string, { ms: number; stretches: number }>();
  for (const stretch of stretches) {
    const entry = perStatus.get(stretch.statusId) ?? { ms: 0, stretches: 0 };
    entry.ms += length(stretch, now);
    entry.stretches += 1;
    perStatus.set(stretch.statusId, entry);
  }
  const entered = (category: string) =>
    stretches.find((stretch) => stretch.category === category)?.enteredAt;
  const completed = entered("COMPLETED");
  const started = entered("STARTED");
  const done = completed ? Date.parse(completed) : null;
  return {
    perStatus,
    lifeMs: [...perStatus.values()].reduce((sum, entry) => sum + entry.ms, 0),
    leadMs: done === null ? null : Math.max(0, done - Date.parse(createdAt)),
    cycleMs:
      done === null || !started
        ? null
        : Math.max(0, done - Date.parse(started)),
  };
}

type View = "compact" | "timeline";
type HistoryPreference = { open?: boolean; view?: View };

export function StatusHistorySection(props: {
  issueId: string;
  workspaceId: string;
}) {
  const api = useDashboardsApi();
  const workspace = useOptionalWorkspace();
  const { preferences } = useAccountPreferences();
  const preference = (preferences["issue.statusHistory"] ??
    {}) as HistoryPreference;
  const [open, setOpen] = useState<boolean | null>(null);
  const [view, setView] = useState<View | null>(null);
  const { state, retry } = useWidgetData(
    api ? () => api.statusHistory(props.workspaceId, props.issueId) : undefined,
    { key: props.issueId, workspaceId: props.workspaceId },
  );
  const issue = workspace?.issues.find((d) => d.header.id === props.issueId);
  const project = workspace?.projects.find(
    (d) => d.header.id === issue?.state.global.projectId,
  );

  if (!api)
    return (
      <section aria-label={t("dashboards.history.title")} className="text-sm">
        <h3 className="text-sm font-medium">{t("dashboards.history.title")}</h3>
        <p className="text-xs text-muted-foreground">
          {t("dashboards.history.offline")}
        </p>
      </section>
    );
  if (
    state.kind === "ready" &&
    new Set(state.data.map((s) => s.statusId)).size < 2
  )
    return null;
  if (state.kind === "loading") return null;

  const isOpen = open ?? preference.open ?? true;
  const shownView = view ?? preference.view ?? "compact";
  return (
    <section
      aria-label={t("dashboards.history.title")}
      className="flex flex-col gap-2"
    >
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          aria-expanded={isOpen}
          onClick={() => setOpen(!isOpen)}
        >
          {isOpen ? <ChevronDown /> : <ChevronRight />}
          {t("dashboards.history.title")}
        </Button>
        {isOpen && (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t("dashboards.history.switch")}
            onClick={() =>
              setView(shownView === "compact" ? "timeline" : "compact")
            }
          >
            {shownView === "compact" ? <ChartGantt /> : <ChartNoAxesColumn />}
          </Button>
        )}
      </div>
      {isOpen && (
        // A failure is laid out for a widget, which has a height of its own.
        <div className={state.kind === "error" ? "h-48" : undefined}>
          <StateView state={state} retry={retry} shape="chart">
            {(stretches) => (
              <HistoryBody
                stretches={stretches}
                view={shownView}
                createdAt={
                  issue?.state.global.createdAt ?? stretches[0].enteredAt
                }
                statuses={project?.state.global.statuses ?? []}
              />
            )}
          </StateView>
        </div>
      )}
    </section>
  );
}

type StatusInfo = { id: string; name: string; color: string };

function HistoryBody(props: {
  stretches: StatusStretch[];
  view: View;
  createdAt: string;
  statuses: readonly StatusInfo[];
}) {
  const { stretches, statuses } = props;
  const [now] = useState(() => Date.now());
  const metrics = useMemo(
    () => statusMetrics(stretches, props.createdAt, now),
    [stretches, props.createdAt, now],
  );
  const order = [
    ...statuses.map((status) => status.id),
    ...[...metrics.perStatus.keys()].filter(
      (id) => !statuses.some((status) => status.id === id),
    ),
  ].filter((id) => metrics.perStatus.has(id));
  const info = (id: string) => {
    const status = statuses.find((s) => s.id === id);
    return {
      name: status?.name ?? t("dashboards.history.deleted"),
      color: status?.color ?? "var(--muted-foreground)",
    };
  };
  const hover = (id: string) => {
    const entry = metrics.perStatus.get(id)!;
    return t("dashboards.history.hover", {
      status: info(id).name,
      time: formatDuration(entry.ms),
      count: entry.stretches,
    });
  };
  const start = Date.parse(stretches[0].enteredAt);
  const span = Math.max(1, metrics.lifeMs);
  return (
    <div className="flex flex-col gap-2">
      {props.view === "compact" ? (
        <div
          data-testid="status-bar"
          className="flex h-3 overflow-hidden rounded-sm"
        >
          {order.map((id) => (
            <span
              key={id}
              data-status={id}
              title={hover(id)}
              style={{
                width: `${(metrics.perStatus.get(id)!.ms / (metrics.lifeMs || 1)) * 100}%`,
                backgroundColor: info(id).color,
              }}
            />
          ))}
        </div>
      ) : (
        <ul data-testid="status-lanes" className="flex flex-col gap-1">
          {order.map((id) => (
            <li key={id} className="flex items-center gap-2 text-xs">
              <span className="w-24 shrink-0 truncate">{info(id).name}</span>
              <span className="relative h-3 flex-1 rounded-sm bg-muted">
                {stretches
                  .filter((stretch) => stretch.statusId === id)
                  .map((stretch) => {
                    const from = Date.parse(stretch.enteredAt);
                    const to = stretch.leftAt
                      ? Date.parse(stretch.leftAt)
                      : now;
                    return (
                      <span
                        key={stretch.enteredAt}
                        title={`${formatDuration(Math.max(0, to - from))}`}
                        className="absolute inset-y-0 rounded-sm"
                        style={{
                          left: `${(Math.max(0, from - start) / span) * 100}%`,
                          width: `${(Math.max(0, to - from) / span) * 100}%`,
                          backgroundColor: info(id).color,
                        }}
                      />
                    );
                  })}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="flex gap-4 text-xs text-muted-foreground">
        <span>
          {t("dashboards.history.lead")}:{" "}
          {metrics.leadMs === null ? "–" : formatDuration(metrics.leadMs)}
        </span>
        <span>
          {t("dashboards.history.cycle")}:{" "}
          {metrics.cycleMs === null ? "–" : formatDuration(metrics.cycleMs)}
        </span>
      </p>
    </div>
  );
}
