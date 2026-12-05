import type { FilterSet } from "../../../../packages/filters/src/index.js";
import type { TicketRow } from "../../../lib/index-api.js";
import { useOpenTicket } from "../../../lib/links.js";
import { useIndexApi } from "../../../lib/use-index-api.js";
import { formatRelative, t } from "../../../strings/index.js";
import { StateView } from "../state-view.js";
import { useWidgetData } from "../use-widget-data.js";
import { keyOf, type WidgetProps } from "./shared.js";

export function RecentTicketsWidget(props: WidgetProps) {
  const { values, context } = props;
  const api = useIndexApi();
  const open = useOpenTicket();
  const filters = values.filters as FilterSet;
  const sort = values.sort as "CREATED" | "UPDATED";
  const limit = values.limit as number;
  const { state, retry } = useWidgetData<TicketRow[]>(
    api
      ? async () =>
          (
            await api.listTickets({
              query: {
                workspaceId: context.workspaceId,
                projectId: context.projectId,
                filters: [filters],
                includeArchived: false,
                group: "NONE",
                subGroup: "NONE",
                ordering: { field: sort, direction: "DESC" },
                subTickets: "ALL",
                today: context.today,
                timeZone: context.timeZone,
              },
              first: limit,
            })
          ).rows
      : undefined,
    {
      key: keyOf(context, filters, sort, limit),
      workspaceId: context.workspaceId,
      signal: props.signal,
    },
  );
  return (
    <StateView state={state} retry={retry}>
      {(rows) =>
        rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("dashboards.empty")}
          </p>
        ) : (
          <ul className="flex flex-col overflow-auto text-sm">
            {rows.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  className="flex w-full items-baseline gap-2 rounded-sm px-1 py-1 text-start hover:bg-accent"
                  onClick={() => open(context.slug, row.key ?? row.id)}
                >
                  <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {row.key}
                  </span>
                  <span className="min-w-0 flex-1 truncate">{row.title}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatRelative(
                      sort === "CREATED" ? row.createdAt : row.updatedAt,
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )
      }
    </StateView>
  );
}
