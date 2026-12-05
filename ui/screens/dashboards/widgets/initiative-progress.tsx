import { AppLink } from "../../../lib/links.js";
import { t } from "../../../strings/index.js";
import { useDashboardsApi, type InitiativeProgressRow } from "../api.js";
import { StateView } from "../state-view.js";
import { useWidgetData } from "../use-widget-data.js";
import { keyOf, type WidgetProps } from "./shared.js";

const OPEN_STATUSES = ["PLANNED", "ACTIVE"];

const HEALTH_DOT = {
  ON_TRACK: "bg-health-on-track",
  AT_RISK: "bg-health-at-risk",
  OFF_TRACK: "bg-health-off-track",
} as const;

export function HealthBadge(props: {
  health: InitiativeProgressRow["health"];
}) {
  return (
    <span className="flex items-center gap-1.5 text-xs">
      <span
        className={`size-2 rounded-full ${props.health ? HEALTH_DOT[props.health] : "border border-muted-foreground"}`}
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
    <StateView state={state} retry={retry}>
      {(rows) =>
        rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("dashboards.empty")}
          </p>
        ) : (
          <ul className="flex flex-col gap-2 overflow-auto text-sm">
            {rows.map((row) => {
              const total = row.progress.total - row.progress.canceled;
              const share = total > 0 ? row.progress.completed / total : 0;
              return (
                <li key={row.id} className="flex items-center gap-3">
                  <AppLink
                    href={`/${context.slug}/initiatives/${row.id}`}
                    className="w-40 shrink-0 truncate hover:underline"
                  >
                    {row.title}
                  </AppLink>
                  <span className="h-2 min-w-0 flex-1 rounded-sm bg-muted">
                    <span
                      className="block h-full rounded-sm bg-foreground/60"
                      style={{ width: `${Math.round(share * 100)}%` }}
                    />
                  </span>
                  <span className="w-10 text-end tabular-nums">
                    {Math.round(share * 100)}%
                  </span>
                  <HealthBadge health={row.health} />
                </li>
              );
            })}
          </ul>
        )
      }
    </StateView>
  );
}
