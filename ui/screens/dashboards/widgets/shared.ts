import type { ConfigValues } from "../config.js";
import type { WidgetQuery } from "../api.js";
import type { FilterSet } from "../../../../packages/filters/src/index.js";

/** Where a dashboard sits and what "today" is for it. */
export type WidgetContext = {
  workspaceId: string;
  projectId: string | null;
  slug: string;
  projectKey: string | null;
  today: string;
  timeZone: string;
  cyclesOn: boolean;
};

export type WidgetProps = {
  values: ConfigValues;
  context: WidgetContext;
  /** Bumped by the widget's Refresh. */
  signal: number;
};

export const queryOf = (
  context: WidgetContext,
  filters?: FilterSet | null,
): WidgetQuery => ({
  workspaceId: context.workspaceId,
  projectId: context.projectId,
  filters: filters ?? null,
  today: context.today,
  timeZone: context.timeZone,
});

export const keyOf = (...parts: unknown[]) => JSON.stringify(parts);
