// 06 "How a view builds its query": one TicketQuery per view.
import type {
  GroupField,
  OrderField,
  TicketQuery,
} from "../../../lib/index-api.js";
import type { Display, GroupBy, ListLayout, OrderBy } from "./display.js";
import type { FilterSet } from "./filters.js";
import type { Scope } from "./groups.js";

const ORDER: Record<OrderBy, OrderField> = {
  manual: "MANUAL",
  key: "KEY",
  title: "TITLE",
  status: "STATUS",
  priority: "PRIORITY",
  assignee: "ASSIGNEE",
  estimate: "ESTIMATE",
  startDate: "START_DATE",
  dueDate: "DUE_DATE",
  created: "CREATED",
  updated: "UPDATED",
};

export const groupField = (group: GroupBy) => group.toUpperCase() as GroupField;

/** The viewer's local date and IANA time zone. */
export function viewerClock(now = new Date()) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return {
    today: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}

export function buildQuery(options: {
  workspaceId: string;
  scope: Scope;
  /** The page's fixed or locked set, then the view's effective set. */
  filterSets: readonly FilterSet[];
  search: string;
  display: Display;
  layout: ListLayout | "timeline";
  now?: Date;
}): TicketQuery {
  const list = options.display[options.layout];
  const search = options.search.trim();
  return {
    workspaceId: options.workspaceId,
    projectId:
      options.scope.kind === "project" ? options.scope.projectId : null,
    filters: options.filterSets
      .filter((set) => set.conditions.length > 0)
      .map((set) => set as unknown as Record<string, unknown>),
    search: search ? search.slice(0, 200) : null,
    includeArchived: options.display.showArchived,
    group: groupField(list.group),
    subGroup: groupField(list.subGroup),
    ordering: {
      field: ORDER[list.ordering.field],
      direction: list.ordering.direction === "desc" ? "DESC" : "ASC",
    },
    subTickets: list.subTickets.separate ? "ALL" : "TOP_LEVEL",
    dateWindow: null,
    ...viewerClock(options.now),
  };
}
