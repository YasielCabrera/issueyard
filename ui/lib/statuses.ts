// Statuses as 05 "Statuses" orders them: by category, then by their order in
// `statuses` within the category.
import type { Priority, StatusCategory } from "./index-api.js";
import type { ProjectState, Status } from "./workspace.js";

export const CATEGORIES: readonly StatusCategory[] = [
  "BACKLOG",
  "UNSTARTED",
  "STARTED",
  "COMPLETED",
  "CANCELED",
];
export const PRIORITIES: readonly Priority[] = [
  "URGENT",
  "HIGH",
  "MEDIUM",
  "LOW",
  "NONE",
];

export const isClosed = (category: StatusCategory) =>
  category === "COMPLETED" || category === "CANCELED";

export function orderedStatuses(statuses: readonly Status[]): Status[] {
  return CATEGORIES.flatMap((category) =>
    statuses.filter((s) => s.category === category),
  );
}

/** The default status of a category, else its first. */
export function defaultStatus(
  statuses: readonly Status[],
  category: StatusCategory,
) {
  const inCategory = statuses.filter((s) => s.category === category);
  return inCategory.find((s) => s.isDefault) ?? inCategory[0];
}

/**
 * The status an issue shows (05 "Statuses"): its own, else the replacement
 * the project recorded when the status was deleted, else none.
 */
export function shownStatus(
  project: ProjectState,
  statusId: string,
): Status | undefined {
  const own = project.statuses.find((s) => s.id === statusId);
  if (own) return own;
  const replaced = project.deletedStatuses.find((d) => d.id === statusId);
  return replaced
    ? project.statuses.find((s) => s.id === replaced.reassignTo)
    : undefined;
}
