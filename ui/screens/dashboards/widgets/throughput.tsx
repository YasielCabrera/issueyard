import type { FilterSet } from "../../../../packages/filters/src/index.js";
import { formatDate, t } from "../../../strings/index.js";
import { useDashboardsApi } from "../api.js";
import { StateView } from "../state-view.js";
import { useWidgetData } from "../use-widget-data.js";
import { keyOf, queryOf, type WidgetProps } from "./shared.js";

export function ThroughputWidget(props: WidgetProps) {
  const { values, context } = props;
  const api = useDashboardsApi();
  const filters = values.filters as FilterSet;
  const weeks = values.weeks as number;
  const { state, retry } = useWidgetData(
    api ? () => api.throughput(queryOf(context, filters), weeks) : undefined,
    {
      key: keyOf(context, filters, weeks),
      workspaceId: context.workspaceId,
      signal: props.signal,
    },
  );
  return (
    <StateView state={state} retry={retry}>
      {(rows) => {
        const max = Math.max(
          1,
          ...rows.flatMap((r) => [r.created, r.completed]),
        );
        return (
          <div className="flex h-full min-h-0 flex-col gap-2">
            <ul className="flex min-h-0 flex-1 items-end gap-1">
              {rows.map((row) => (
                <li
                  key={row.weekStart}
                  className="flex h-full min-w-0 flex-1 flex-col justify-end"
                  title={`${formatDate(row.weekStart)}: ${t("dashboards.throughput.title", { created: row.created, completed: row.completed })}`}
                >
                  <span className="flex flex-1 items-end gap-px">
                    <span
                      className="w-full rounded-t-sm bg-muted-foreground/40"
                      style={{ height: `${(row.created / max) * 100}%` }}
                    />
                    <span
                      className="w-full rounded-t-sm bg-foreground"
                      style={{ height: `${(row.completed / max) * 100}%` }}
                    />
                  </span>
                </li>
              ))}
            </ul>
            <p className="flex gap-3 text-xs text-muted-foreground">
              <span>{t("dashboards.throughput.created")}</span>
              <span>{t("dashboards.throughput.completed")}</span>
            </p>
          </div>
        );
      }}
    </StateView>
  );
}
