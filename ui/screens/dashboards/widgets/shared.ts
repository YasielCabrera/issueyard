import { useEffect, useState } from "react";
import type { ConfigValues } from "../config.js";
import type { WidgetQuery } from "../api.js";
import type { FilterSet } from "../../../../packages/filters/src/index.js";

/** Where a dashboard sits and what "today" is for it. */
export type WidgetContext = {
  workspaceId: string;
  projectId: string | null;
  slug: string;
  today: string;
  timeZone: string;
};

/** What a body can ask the page to do; absent while editing or without the rights. */
export type WidgetActions = {
  /** Opens these filters as the scope's All tab, as Open as view does. */
  drill?: (filters: FilterSet) => void;
  /** Enters edit mode with this widget's settings open. */
  editFilters?: () => void;
};

export type WidgetProps = {
  values: ConfigValues;
  context: WidgetContext;
  /** Bumped by the widget's Refresh and the page's Refresh all. */
  signal: number;
  actions: WidgetActions;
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

/** The size of the element a callback ref is given, kept current as it resizes. */
export function useSize() {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!node) return;
    const read = () =>
      setSize({ width: node.clientWidth, height: node.clientHeight });
    read();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(read);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [setNode, size] as const;
}
