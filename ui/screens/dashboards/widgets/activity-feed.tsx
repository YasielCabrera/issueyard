import { memberLabel } from "../../../../document-models/shared/handles.js";
import type { FilterSet } from "../../../../packages/filters/src/index.js";
import { useOpenIssue } from "../../../lib/links.js";
import { formatRelative, t, type MessageKey } from "../../../strings/index.js";
import { useViewsWorkspace } from "../../views/data/use-workspace.js";
import { useDashboardsApi, type ActivityRow } from "../api.js";
import { StateView, WidgetNote } from "../state-view.js";
import { useWidgetData } from "../use-widget-data.js";
import { keyOf, queryOf, type WidgetProps } from "./shared.js";

export function ActivityFeedWidget(props: WidgetProps) {
  const { values, context } = props;
  const api = useDashboardsApi();
  const open = useOpenIssue();
  const members = useViewsWorkspace()?.members ?? [];
  const filters = values.filters as FilterSet;
  const families = values.types as string[];
  const actor = values.actor as string | null;
  const limit = values.limit as number;
  const { state, retry } = useWidgetData(
    api
      ? async () =>
          (
            await api.activityFeed(queryOf(context, filters), {
              actor,
              families,
              first: limit,
            })
          ).rows
      : undefined,
    {
      key: keyOf(context, filters, families, actor, limit),
      workspaceId: context.workspaceId,
      signal: props.signal,
    },
  );
  const nameOf = (row: ActivityRow) => {
    if (row.actor.label) return row.actor.label;
    const member = members.find((m) => m.address === row.actor.address);
    if (member) return memberLabel(member);
    return row.actor.address
      ? row.actor.address.slice(0, 8)
      : t("dashboards.activity.someone");
  };
  return (
    <StateView state={state} retry={retry}>
      {(rows) =>
        rows.length === 0 ? (
          <WidgetNote art="empty">{t("dashboards.empty")}</WidgetNote>
        ) : (
          <ul className="flex flex-col overflow-auto text-sm">
            {rows.map((row) => (
              <li key={row.id}>
                <button
                  type="button"
                  className="flex w-full items-baseline gap-2 rounded-sm px-1 py-1 text-start hover:bg-accent"
                  onClick={() =>
                    open(context.slug, row.issueKey ?? row.issueId)
                  }
                >
                  <span className="min-w-0 flex-1 truncate">
                    {t(`dashboards.activity.${row.family}` as MessageKey, {
                      actor: nameOf(row),
                      issue: row.issueKey ?? row.issueTitle,
                    })}
                  </span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {formatRelative(row.at)}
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
