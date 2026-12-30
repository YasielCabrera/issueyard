import { AppLink } from "../../../lib/links.js";
import { formatDate, t } from "../../../strings/index.js";
import { useDashboardsApi, type InitiativeProgressRow } from "../api.js";
import { HEALTH_COLOR } from "../../initiatives/health-badge.js";
import { StateView, WidgetNote } from "../state-view.js";
import { useWidgetData } from "../use-widget-data.js";
import { keyOf, type WidgetProps } from "./shared.js";

const OPEN_STATUSES = ["PLANNED", "ACTIVE"];

export function HealthBadge(props: {
  health: InitiativeProgressRow["health"];
}) {
  return (
    <span className="flex items-center gap-1.5 text-xs whitespace-nowrap">
      <span
        className={`size-2 rounded-full ${props.health ? HEALTH_COLOR[props.health] : "border border-muted-foreground"}`}
      />
      {props.health
        ? t(`dashboards.health.${props.health}`)
        : t("dashboards.health.NONE")}
    </span>
  );
}

export function InitiativeProgressWidget(props: WidgetProps) {
  const { values, context } = props;
  const api = useDashboardsApi();
  const ids = values.initiativeIds as string[];
  const sort = values.sort as string;
  const { state, retry } = useWidgetData(
    api
      ? () =>
          api.initiativeProgress({
            workspaceId: context.workspaceId,
            projectId: context.projectId,
            ids: ids.length ? ids : null,
            status: ids.length ? null : OPEN_STATUSES,
            sort,
          })
      : undefined,
    {
      key: keyOf(context, ids, sort),
      workspaceId: context.workspaceId,
      clock: true,
      signal: props.signal,
    },
  );
  return (
    <StateView state={state} retry={retry} shape="list">
      {(rows) =>
        rows.length === 0 ? (
          <WidgetNote art="empty">
            {t("dashboards.initiatives.empty")}
          </WidgetNote>
        ) : (
          <ul className="-mx-1.5 flex min-h-0 flex-1 flex-col gap-0.5 overflow-auto text-sm">
            {rows.map((row) => {
              const total = row.progress.total - row.progress.canceled;
              const share = total > 0 ? row.progress.completed / total : 0;
              return (
                <li key={row.id}>
                  <AppLink
                    href={`/${context.slug}/initiatives/${row.id}`}
                    title={row.title}
                    className="grid w-full grid-cols-[minmax(0,1fr)_2.25rem_5.25rem_3.25rem] items-center gap-x-3 rounded-md px-1.5 pt-0.5 pb-1 hover:bg-accent @max-[300px]:grid-cols-[minmax(0,1fr)_2.25rem_5.25rem]"
                  >
                    <span className="col-span-full truncate">{row.title}</span>
                    <span className="h-2 overflow-hidden rounded-sm bg-muted">
                      <span
                        className="block h-full rounded-sm bg-foreground/60"
                        style={{ width: `${Math.round(share * 100)}%` }}
                      />
                    </span>
                    <span className="text-end tabular-nums">
                      {Math.round(share * 100)}%
                    </span>
                    <HealthBadge health={row.health} />
                    <span className="text-end text-xs text-muted-foreground tabular-nums @max-[300px]:hidden">
                      {row.targetDate ? formatDate(row.targetDate) : "\u2014"}
                    </span>
                  </AppLink>
                </li>
              );
            })}
          </ul>
        )
      }
    </StateView>
  );
}
