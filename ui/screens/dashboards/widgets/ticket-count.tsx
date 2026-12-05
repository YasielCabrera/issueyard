import type { FilterSet } from "../../../../packages/filters/src/index.js";
import { t } from "../../../strings/index.js";
import { useDashboardsApi } from "../api.js";
import { StateView } from "../state-view.js";
import { useWidgetData } from "../use-widget-data.js";
import { keyOf, queryOf, type WidgetProps } from "./shared.js";

export function TicketCountWidget(props: WidgetProps) {
  const { values, context } = props;
  const api = useDashboardsApi();
  const filters = values.filters as FilterSet;
  const measure = values.measure as "COUNT" | "POINTS";
  const { state, retry } = useWidgetData(
    api ? () => api.ticketCount(queryOf(context, filters), measure) : undefined,
    {
      key: keyOf(context, filters, measure),
      workspaceId: context.workspaceId,
      clock: JSON.stringify(filters).includes("today"),
      signal: props.signal,
    },
  );
  return (
    <StateView state={state} retry={retry}>
      {(count) => (
        <p className="flex items-baseline gap-1">
          <span
            data-testid="ticket-count-value"
            className="text-4xl font-semibold tabular-nums"
          >
            {count.value}
          </span>
          {count.measure === "POINTS" && (
            <span className="text-sm text-muted-foreground">
              {t("dashboards.points")}
            </span>
          )}
        </p>
      )}
    </StateView>
  );
}
