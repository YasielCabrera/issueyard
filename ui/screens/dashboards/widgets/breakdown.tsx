import type { FilterSet } from "../../../../packages/filters/src/index.js";
import { t } from "../../../strings/index.js";
import { useDashboardsApi, type BreakdownBar } from "../api.js";
import { StateView } from "../state-view.js";
import { useWidgetData } from "../use-widget-data.js";
import { keyOf, queryOf, type WidgetProps } from "./shared.js";

const ENTITY_BY = new Set(["STATUS", "PRIORITY"]);

export function BreakdownWidget(props: WidgetProps) {
  const { values, context } = props;
  const api = useDashboardsApi();
  const filters = values.filters as FilterSet;
  const by = values.by as string;
  const measure = values.measure as "COUNT" | "POINTS";
  const { state, retry } = useWidgetData(
    api
      ? () => api.ticketBreakdown(queryOf(context, filters), by, measure)
      : undefined,
    {
      key: keyOf(context, filters, by, measure),
      workspaceId: context.workspaceId,
      signal: props.signal,
    },
  );
  return (
    <StateView state={state} retry={retry}>
      {(bars) =>
        bars.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("dashboards.empty")}
          </p>
        ) : (
          <Bars bars={bars} entity={ENTITY_BY.has(by)} />
        )
      }
    </StateView>
  );
}

function Bars(props: { bars: BreakdownBar[]; entity: boolean }) {
  const max = Math.max(1, ...props.bars.map((bar) => bar.value));
  return (
    <ul className="flex flex-col gap-1.5 overflow-auto text-sm">
      {props.bars.map((bar) => (
        <li key={bar.key} className="flex items-center gap-2">
          <span className="w-28 shrink-0 truncate">{bar.label}</span>
          <span className="h-2 min-w-0 flex-1 rounded-sm bg-muted">
            <span
              className="block h-full rounded-sm bg-foreground/60"
              style={{
                width: `${(bar.value / max) * 100}%`,
                ...(props.entity && bar.color
                  ? { backgroundColor: bar.color }
                  : {}),
              }}
            />
          </span>
          <span className="w-10 text-end tabular-nums">{bar.value}</span>
        </li>
      ))}
    </ul>
  );
}
