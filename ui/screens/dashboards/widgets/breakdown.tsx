import type { ReactNode } from "react";
import type { FilterSet } from "../../../../packages/filters/src/index.js";
import { PriorityIcon } from "../../../components/priority-icon.js";
import { StatusIcon } from "../../../components/status-icon.js";
import type { Priority, StatusCategory } from "../../../lib/index-api.js";
import { cn } from "../../../lib/utils.js";
import { t } from "../../../strings/index.js";
import { MemberAvatar } from "../../views/issue-bits.js";
import { useViewsWorkspace } from "../../views/data/use-workspace.js";
import { useDashboardsApi, type BreakdownBar } from "../api.js";
import { barFilters } from "../drill.js";
import { NoMatchNote, StateView } from "../state-view.js";
import { useWidgetData } from "../use-widget-data.js";
import { HeaderNote } from "../widget-frame.js";
import { keyOf, queryOf, type WidgetProps } from "./shared.js";

/** Dimensions where each issue lands in one bar, so the bars add up to the issues. */
const ONE_BAR_EACH = new Set(["STATUS", "PRIORITY", "PROJECT"]);

export function BreakdownWidget(props: WidgetProps) {
  const { values, context, actions } = props;
  const { drill } = actions;
  const api = useDashboardsApi();
  const filters = values.filters as FilterSet;
  const by = values.by as string;
  const measure = values.measure as "COUNT" | "POINTS";
  const { state, retry } = useWidgetData(
    api
      ? () => api.issueBreakdown(queryOf(context, filters), by, measure)
      : undefined,
    {
      key: keyOf(context, filters, by, measure),
      workspaceId: context.workspaceId,
      signal: props.signal,
    },
  );
  const data = useViewsWorkspace();
  const project =
    context.projectId === null
      ? null
      : {
          labels:
            data?.projects.find((p) => p.id === context.projectId)?.labels ??
            [],
        };
  return (
    <StateView state={state} retry={retry} shape="bars">
      {(bars) => {
        const total = bars.reduce((sum, bar) => sum + bar.value, 0);
        if (bars.length === 0 || total === 0)
          return <NoMatchNote onEditFilters={actions.editFilters} />;
        return (
          <>
            {ONE_BAR_EACH.has(by) && (
              <HeaderNote>
                {measure === "POINTS"
                  ? t("dashboards.context.points", { count: total })
                  : t("dashboards.context.issues", { count: total })}
              </HeaderNote>
            )}
            <Bars
              bars={bars}
              by={by}
              total={total}
              projectId={context.projectId}
              open={(bar) => {
                const next = drill && barFilters(filters, by, bar.key, project);
                return next ? () => drill(next) : undefined;
              }}
            />
          </>
        );
      }}
    </StateView>
  );
}

function Bars(props: {
  bars: BreakdownBar[];
  by: string;
  total: number;
  projectId: string | null;
  open: (bar: BreakdownBar) => (() => void) | undefined;
}) {
  const data = useViewsWorkspace();
  const statuses =
    data?.projects.find((p) => p.id === props.projectId)?.statuses ?? [];
  const max = Math.max(1, ...props.bars.map((bar) => bar.value));
  const statusBar = props.by === "STATUS" && props.projectId !== null;
  const mark = (bar: BreakdownBar): ReactNode => {
    if (props.by === "STATUS") {
      const status = statuses.find((s) => s.id === bar.key);
      const category = (status?.category ?? bar.key) as StatusCategory;
      return (
        <StatusIcon
          category={category}
          color={status?.color ?? bar.color ?? "var(--muted-foreground)"}
        />
      );
    }
    if (props.by === "PRIORITY")
      return <PriorityIcon priority={bar.key as Priority} />;
    if (props.by === "ASSIGNEE")
      return bar.key === "none" || !data ? (
        <span className="size-4 shrink-0 rounded-full border border-dashed border-input" />
      ) : (
        <MemberAvatar address={bar.key} data={data} size={16} />
      );
    return (
      <span
        className="size-1.5 shrink-0 rounded-full bg-muted-foreground"
        style={bar.color ? { backgroundColor: bar.color } : undefined}
      />
    );
  };
  return (
    <ul className="-mx-1.5 flex min-h-0 flex-1 flex-col gap-0.5 overflow-auto text-sm">
      {props.bars.map((bar) => {
        const onOpen = props.open(bar);
        const share = Math.round((bar.value / props.total) * 100);
        const row = (
          <>
            <span className="flex min-w-0 items-center gap-2">
              {mark(bar)}
              <span className="truncate">{bar.label}</span>
            </span>
            <span className="h-2 overflow-hidden rounded-sm bg-muted">
              {bar.value > 0 && (
                <span
                  className="block h-full min-w-0.5 rounded-sm bg-foreground/60"
                  style={{
                    width: `${(bar.value / max) * 100}%`,
                    ...(statusBar && bar.color
                      ? { backgroundColor: bar.color }
                      : {}),
                  }}
                />
              )}
            </span>
            <span className="text-end tabular-nums">{bar.value}</span>
            <span className="text-end text-xs text-muted-foreground tabular-nums">
              {share}%
            </span>
          </>
        );
        const className = cn(
          "grid h-7 w-full grid-cols-[minmax(6.75rem,32%)_minmax(0,1fr)_1.875rem_2.375rem] items-center gap-2.5 rounded-md px-1.5 text-start",
          bar.value === 0 && "text-muted-foreground",
        );
        return (
          <li key={bar.key} data-bar={bar.key}>
            {onOpen ? (
              <button
                type="button"
                title={t("dashboards.breakdown.row", {
                  label: bar.label,
                  value: bar.value,
                })}
                className={cn(className, "hover:bg-accent")}
                onClick={onOpen}
              >
                {row}
              </button>
            ) : (
              <div className={className}>{row}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
