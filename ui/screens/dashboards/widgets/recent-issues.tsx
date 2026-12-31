import type { FilterSet } from "../../../../packages/filters/src/index.js";
import { daysBetween } from "../../../../packages/planning/src/index.js";
import type { IssueRow } from "../../../lib/index-api.js";
import { useOpenIssue } from "../../../lib/links.js";
import { useIndexApi } from "../../../lib/use-index-api.js";
import { formatRelative, t } from "../../../strings/index.js";
import { IssueStatusIcon, MemberAvatar } from "../../views/issue-bits.js";
import { useViewsWorkspace } from "../../views/data/use-workspace.js";
import { NoMatchNote, StateView } from "../state-view.js";
import { useWidgetData } from "../use-widget-data.js";
import { keyOf, type WidgetProps } from "./shared.js";

const CLOSED = new Set(["COMPLETED", "CANCELED"]);

/** Days an open issue is past its due date on `today`, or 0. */
export const daysLate = (row: IssueRow, today: string) =>
  row.dueDate && !CLOSED.has(row.statusCategory)
    ? Math.max(0, daysBetween(row.dueDate, today))
    : 0;

export function RecentIssuesWidget(props: WidgetProps) {
  const { values, context, actions } = props;
  const api = useIndexApi();
  const open = useOpenIssue();
  const data = useViewsWorkspace();
  const filters = values.filters as FilterSet;
  const sort = values.sort as "CREATED" | "UPDATED";
  const limit = values.limit as number;
  const { state, retry } = useWidgetData<IssueRow[]>(
    api
      ? async () =>
          (
            await api.listIssues({
              query: {
                workspaceId: context.workspaceId,
                projectId: context.projectId,
                filters: [filters],
                includeArchived: false,
                group: "NONE",
                subGroup: "NONE",
                ordering: { field: sort, direction: "DESC" },
                subIssues: "ALL",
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
    <StateView state={state} retry={retry} shape="list">
      {(rows) => {
        const keyWidth = Math.max(
          0,
          ...rows.map((row) => row.key?.length ?? 0),
        );
        return rows.length === 0 ? (
          <NoMatchNote onEditFilters={actions.editFilters} />
        ) : (
          <ul className="-mx-1.5 flex min-h-0 flex-1 flex-col overflow-auto text-sm">
            {rows.map((row) => {
              const late = daysLate(row, context.today);
              const assignee = row.assignees.at(0);
              const person = assignee
                ? (assignee.address ?? `gh:${assignee.githubLogin}`)
                : null;
              return (
                <li key={row.id}>
                  <button
                    type="button"
                    className="flex min-h-7.5 w-full items-center gap-2 rounded-md px-1.5 py-0.5 text-start hover:bg-accent"
                    onClick={() => open(context.slug, row.key ?? row.id)}
                  >
                    {data && <IssueStatusIcon row={row} data={data} />}
                    <span
                      className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums"
                      style={{ width: `${keyWidth + 1}ch` }}
                    >
                      {row.key}
                    </span>
                    <span title={row.title} className="min-w-0 flex-1 truncate">
                      {row.title}
                    </span>
                    {late > 0 && (
                      <span className="shrink-0 text-xs whitespace-nowrap text-warning">
                        {t("dashboards.recent.late", { count: late })}
                      </span>
                    )}
                    {person && data ? (
                      <MemberAvatar address={person} data={data} size={18} />
                    ) : (
                      <span
                        aria-hidden
                        className="size-4.5 shrink-0 rounded-full border border-dashed border-input"
                      />
                    )}
                    <span className="min-w-6.5 shrink-0 text-end text-xs text-muted-foreground tabular-nums">
                      {formatRelative(
                        sort === "CREATED" ? row.createdAt : row.updatedAt,
                      )}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        );
      }}
    </StateView>
  );
}
