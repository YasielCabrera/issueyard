// A breakdown row's drill-down (11 "Widget catalog", breakdown): the widget's
// filters plus one condition for the row, when the row's key is a value the
// scope's filter bar can name and the extra condition can be added with AND.
import type {
  FilterCondition,
  FilterSet,
} from "../../../packages/filters/src/index.js";
import { CATEGORIES, PRIORITIES } from "../../lib/statuses.js";

const oneOf = <T extends string>(
  list: readonly T[],
  value: string,
): value is T => (list as readonly string[]).includes(value);

/** Where a breakdown is drawn: a project, with its labels, or the workspace (null). */
export type DrillProject = {
  labels: readonly { id: string; name: string }[];
} | null;

/** The condition that picks a bar's issues, or null when its key names no filter value. */
export function barCondition(
  by: string,
  key: string,
  project: DrillProject,
): FilterCondition | null {
  const id = "drill";
  const projectScoped = project !== null;
  if (key === "other") return null;
  switch (by) {
    case "STATUS":
      if (projectScoped)
        return { id, field: "status", op: "is", values: [key] };
      return oneOf(CATEGORIES, key)
        ? { id, field: "statusCategory", op: "is", values: [key] }
        : null;
    case "PRIORITY":
      return oneOf(PRIORITIES, key)
        ? { id, field: "priority", op: "is", values: [key] }
        : null;
    case "PROJECT":
      return projectScoped
        ? null
        : { id, field: "project", op: "is", values: [key] };
    case "ASSIGNEE":
      if (key.startsWith("gh:")) return null;
      return {
        id,
        field: "assignee",
        op: "is",
        values: [key === "none" ? null : key],
      };
    case "LABEL": {
      if (key === "none")
        return { id, field: "labels", op: "is", values: [null] };
      if (!key.startsWith("label:")) return null;
      const name = key.slice("label:".length);
      if (!project)
        return { id, field: "labels", op: "is", values: [`name:${name}`] };
      const ids = project.labels
        .filter((label) => label.name.toLowerCase() === name)
        .map((label) => label.id);
      return ids.length ? { id, field: "labels", op: "is", values: ids } : null;
    }
    default:
      return null;
  }
}

/** `filters` AND `condition`, or null when `filters` matches any of several conditions. */
export function withCondition(
  filters: FilterSet,
  condition: FilterCondition,
): FilterSet | null {
  if (filters.match === "any" && filters.conditions.length > 1) return null;
  const taken = new Set(filters.conditions.map((c) => c.id));
  let id = condition.id;
  for (let n = 2; taken.has(id); n += 1) id = `${condition.id}-${n}`;
  return {
    version: filters.version,
    match: "all",
    conditions: [...filters.conditions, { ...condition, id }],
  };
}

/** The filters a breakdown row opens, or null when the row can't be opened. */
export function barFilters(
  filters: FilterSet,
  by: string,
  key: string,
  project: DrillProject,
): FilterSet | null {
  const condition = barCondition(by, key, project);
  return condition ? withCondition(filters, condition) : null;
}
