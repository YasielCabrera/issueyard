// The built-in Overview (11 "Dashboards page"): the layout a scope shows while
// it has no dashboard document, as widgets ready to save.
import type {
  FilterCondition,
  FilterSet,
} from "../../../packages/filters/src/index.js";
import { t } from "../../strings/index.js";
import type { DashboardScope } from "./catalog.js";
import { OPEN_FILTERS, writeWidgetConfig } from "./config.js";

/** A widget as `SET_LAYOUT` stores it. */
export type Widget = {
  id: string;
  type: string;
  title: string | null;
  x: number;
  y: number;
  w: number;
  h: number;
  config: string;
};

export const OVERVIEW_ID = "overview";

type Condition = { field: string; op: string; values: readonly unknown[] };

const set = (...conditions: Condition[]): FilterSet => ({
  version: 1,
  match: "all",
  conditions: conditions.map((c, index) => ({
    ...c,
    id: `c${index}`,
  })) as unknown as FilterCondition[],
});

export function defaultOverview(
  scope: DashboardScope,
  cyclesOn: boolean,
): Widget[] {
  const widget = (
    id: string,
    type: string,
    title: string | null,
    box: [number, number, number, number],
    config: Record<string, unknown>,
  ): Widget => ({
    id: `overview-${id}`,
    type,
    title,
    x: box[0],
    y: box[1],
    w: box[2],
    h: box[3],
    config: writeWidgetConfig({}, config),
  });
  const project = scope === "PROJECT";
  const widgets = [
    widget("open", "issue_count", t("dashboards.overview.open"), [0, 0, 3, 2], {
      filters: OPEN_FILTERS,
    }),
    widget(
      "progress",
      "issue_count",
      t("dashboards.overview.progress"),
      [3, 0, 3, 2],
      {
        filters: set({
          field: "statusCategory",
          op: "is",
          values: ["STARTED"],
        }),
      },
    ),
    widget(
      "overdue",
      "issue_count",
      t("dashboards.overview.overdue"),
      [6, 0, 3, 2],
      {
        filters: set(
          { field: "dueDate", op: "before", values: ["today"] },
          ...OPEN_FILTERS.conditions,
        ),
      },
    ),
    widget(
      "completed",
      "issue_count",
      t("dashboards.overview.completed"),
      [9, 0, 3, 2],
      {
        filters: set({ field: "completed", op: "after", values: ["today-7"] }),
      },
    ),
    widget("breakdown", "breakdown", null, [0, 2, 6, 5], {
      by: project ? "STATUS" : "PROJECT",
    }),
    widget("throughput", "throughput", null, [6, 2, 6, 5], {}),
  ];
  if (project) {
    if (cyclesOn)
      widgets.push(
        widget("burnup", "burnup", null, [0, 7, 6, 6], {
          source: "CYCLE",
          cycleId: "active",
        }),
        widget("recent", "recent_issues", null, [6, 7, 6, 6], {}),
        widget("activity", "activity_feed", null, [0, 13, 12, 6], {}),
      );
    else
      widgets.push(
        widget("recent", "recent_issues", null, [0, 7, 6, 6], {}),
        widget("activity", "activity_feed", null, [6, 7, 6, 6], {}),
      );
  } else {
    widgets.push(
      widget("initiatives", "initiative_progress", null, [0, 7, 6, 6], {}),
      widget("activity", "activity_feed", null, [6, 7, 6, 6], {}),
    );
  }
  return widgets;
}
