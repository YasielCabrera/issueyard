// Groups of 06 "Grouping": their keys, names, order, the empty groups the
// client adds, and whether a group starts collapsed.
import type {
  Priority,
  StatusCategory,
  IssueRow,
} from "../../../lib/index-api.js";
import { CATEGORIES, PRIORITIES } from "../../../lib/statuses.js";
import { cycleState, utcDay } from "../../../../packages/planning/src/index.js";
import { t } from "../../../strings/index.js";
import type { GroupBy } from "./display.js";
import {
  liveAgentOf,
  memberName,
  mergeKey,
  projectById,
  type StatusInfo,
  type ViewsWorkspace,
} from "./workspace.js";

export type Scope =
  | { kind: "project"; projectId: string }
  | { kind: "workspace" };

export type GroupMeta = {
  key: string;
  field: GroupBy;
  label: string;
  status?: { color: string; category: StatusCategory };
  priority?: Priority;
  address?: string;
  /** A drop on this group dispatches an operation (06 "Drag and drop"). */
  droppable: boolean;
};

/** Statuses in scope, each with its group value: a status id, or a merge key in workspace scope. */
export function statusesInScope(data: ViewsWorkspace, scope: Scope) {
  const projects =
    scope.kind === "project"
      ? data.projects.filter((p) => p.id === scope.projectId)
      : data.projects.filter((p) => !p.archived);
  const seen = new Map<
    string,
    { value: string; status: StatusInfo; index: number }
  >();
  for (const project of projects) {
    project.statuses.forEach((status, index) => {
      const value = scope.kind === "project" ? status.id : mergeKey(status);
      if (!seen.has(value)) seen.set(value, { value, status, index });
    });
  }
  return [...seen.values()].sort(
    (a, b) =>
      CATEGORIES.indexOf(a.status.category) -
        CATEGORIES.indexOf(b.status.category) || a.index - b.index,
  );
}

/** Labels by id in project scope, by lowercased name across projects otherwise. */
export function labelChoices(data: ViewsWorkspace, scope: Scope) {
  if (scope.kind === "project")
    return (projectById(data, scope.projectId)?.labels ?? []).map((l) => ({
      value: l.id,
      name: l.name,
      color: l.color,
    }));
  const byName = new Map(
    data.projects
      .flatMap((p) => p.labels)
      .map((l) => [l.name.toLowerCase(), l]),
  );
  return [...byName].map(([name, l]) => ({
    value: `name:${name}`,
    name: l.name,
    color: l.color,
  }));
}

/** The group keys a row sits in; several for several assignees (06 "Grouping"). */
export function groupKeysOf(
  row: IssueRow,
  field: GroupBy,
  data: ViewsWorkspace,
  scope: Scope,
): string[] {
  switch (field) {
    case "none":
      return ["all"];
    case "status": {
      const project = data.projects.find((p) => p.id === row.projectId);
      const status = project?.statuses.find((s) => s.id === row.statusId);
      if (!status) return ["status:none"];
      return [
        `status:${scope.kind === "project" ? status.id : mergeKey(status)}`,
      ];
    }
    case "project":
      return [`project:${row.projectId}`];
    case "assignee":
      return row.assignees.length
        ? row.assignees.map((a) =>
            a.address
              ? `assignee:${a.address.toLowerCase()}`
              : `assignee:gh:${a.githubLogin}`,
          )
        : ["assignee:none"];
    case "agent": {
      const agent = liveAgentOf(row);
      return [agent ? `agent:${agent}` : "agent:none"];
    }
    case "priority":
      return [`priority:${row.priority}`];
    case "cycle": {
      const known = data.projects
        .find((p) => p.id === row.projectId)
        ?.cycles.some((c) => c.id === row.cycleId);
      return [row.cycleId && known ? `cycle:${row.cycleId}` : "cycle:none"];
    }
    case "initiative":
      return [
        row.initiativeId ? `initiative:${row.initiativeId}` : "initiative:none",
      ];
  }
}

const valueOf = (key: string) => key.slice(key.indexOf(":") + 1);

/**
 * The key a group is shown under: the index keys a deleted cycle's issues by
 * its id, and the client shows them as "No cycle" (09 "Cycles on issues").
 */
export function canonicalKey(
  key: string,
  field: GroupBy,
  data: ViewsWorkspace,
): string {
  if (field !== "cycle" || key === "cycle:none") return key;
  const id = valueOf(key);
  return data.projects.some((p) => p.cycles.some((c) => c.id === id))
    ? key
    : "cycle:none";
}

export function describeGroup(
  key: string,
  field: GroupBy,
  data: ViewsWorkspace,
  scope: Scope,
): GroupMeta {
  const value = valueOf(key);
  const base = { key, field, droppable: true };
  if (key === "all")
    return { ...base, label: t("views.group.all"), droppable: false };
  switch (field) {
    case "status": {
      if (value === "none")
        return { ...base, label: t("views.group.noStatus"), droppable: false };
      const found = statusesInScope(data, scope).find((s) => s.value === value);
      return found
        ? {
            ...base,
            label: found.status.name,
            status: {
              color: found.status.color,
              category: found.status.category,
            },
          }
        : { ...base, label: t("views.group.deleted"), droppable: false };
    }
    case "priority":
      return {
        ...base,
        label: t(`priority.${value as Priority}`),
        priority: value as Priority,
      };
    case "project": {
      const project = data.projects.find((p) => p.id === value);
      return {
        ...base,
        label: project?.name ?? t("views.group.deleted"),
        droppable: false,
      };
    }
    case "assignee": {
      if (value === "none")
        return { ...base, label: t("views.group.noAssignee") };
      if (value.startsWith("gh:"))
        return { ...base, label: value.slice(3), address: value };
      const member = data.members.find((m) => m.address === value);
      return { ...base, label: memberName(member, value), address: value };
    }
    case "agent": {
      if (value === "none")
        return { ...base, label: t("views.group.noAgent"), droppable: false };
      const agent = data.agents.find((a) => a.id === value);
      return { ...base, label: agent?.label ?? value, droppable: false };
    }
    case "cycle": {
      if (value === "none") return { ...base, label: t("views.group.noCycle") };
      const cycle = data.projects
        .flatMap((p) => p.cycles)
        .find((c) => c.id === value);
      return { ...base, label: cycle?.name ?? t("views.group.noCycle") };
    }
    case "initiative": {
      if (value === "none")
        return { ...base, label: t("views.group.noInitiative") };
      const initiative = data.initiatives?.get(value);
      return {
        ...base,
        label:
          initiative?.title ??
          (data.initiatives ? t("views.group.deleted") : ""),
      };
    }
    case "none":
      return { ...base, label: t("views.group.all"), droppable: false };
  }
}

/** Groups the client adds with `showEmptyGroups`, in order (06 "Grouping"). */
export function emptyGroupKeys(
  field: GroupBy,
  data: ViewsWorkspace,
  scope: Scope,
): string[] {
  switch (field) {
    case "status":
      return statusesInScope(data, scope).map((s) => `status:${s.value}`);
    case "priority":
      return PRIORITIES.map((p) => `priority:${p}`);
    case "project":
      return scope.kind === "workspace"
        ? data.projects.filter((p) => !p.archived).map((p) => `project:${p.id}`)
        : [];
    case "assignee":
      return [
        ...data.members.map((m) => `assignee:${m.address}`),
        "assignee:none",
      ];
    case "cycle":
      return scope.kind === "project"
        ? (data.projects
            .find((p) => p.id === scope.projectId)
            ?.cycles.filter((c) => c.completedAt == null)
            .map((c) => `cycle:${c.id}`) ?? [])
        : [];
    default:
      return [];
  }
}

/** The order of 06 "Grouping" as a comparator over group keys. */
export function groupOrder(field: GroupBy, data: ViewsWorkspace, scope: Scope) {
  const rank = (key: string): [number, string] => {
    const value = valueOf(key);
    if (value === "none") return [Number.MAX_SAFE_INTEGER, ""];
    switch (field) {
      case "status": {
        const index = statusesInScope(data, scope).findIndex(
          (s) => s.value === value,
        );
        return [index === -1 ? Number.MAX_SAFE_INTEGER - 1 : index, ""];
      }
      case "priority":
        return [PRIORITIES.indexOf(value as Priority), ""];
      case "cycle": {
        const cycle = data.projects
          .flatMap((p) => p.cycles)
          .find((c) => c.id === value);
        if (!cycle) return [3, value];
        const state = cycleState(
          {
            startDate: cycle.startDate ?? "",
            endDate: cycle.endDate ?? "",
            completedAt: cycle.completedAt ?? null,
          },
          utcDay(new Date()),
        );
        const start = cycle.startDate ?? "";
        // Completed cycles come newest first: complement the digits of the start.
        return state === "COMPLETED"
          ? [2, start.replace(/\d/g, (d) => String(9 - Number(d)))]
          : [state === "ACTIVE" ? 0 : 1, start];
      }
      case "assignee":
        return [
          value.startsWith("gh:") ? 1 : 0,
          describeGroup(key, field, data, scope).label.toLowerCase(),
        ];
      default:
        return [0, describeGroup(key, field, data, scope).label.toLowerCase()];
    }
  };
  return (a: string, b: string) => {
    const [ra, la] = rank(a);
    const [rb, lb] = rank(b);
    return ra - rb || la.localeCompare(lb);
  };
}

/**
 * Whether a group starts collapsed when `groupCollapse` has no entry for it:
 * a status with `collapsedByDefault`, and the `COMPLETED` and `CANCELED`
 * groups of My issues (06 "Display schema").
 */
export function collapsedByDefault(
  key: string,
  field: GroupBy,
  data: ViewsWorkspace,
  scope: Scope,
  myIssues: boolean,
): boolean {
  if (field !== "status") return false;
  const found = statusesInScope(data, scope).find(
    (s) => `status:${s.value}` === key,
  );
  if (!found) return false;
  if (
    myIssues &&
    (found.status.category === "COMPLETED" ||
      found.status.category === "CANCELED")
  )
    return true;
  return found.status.collapsedByDefault;
}

export const isCollapsed = (
  collapse: Record<string, boolean>,
  key: string,
  byDefault: boolean,
) => collapse[key] ?? byDefault;
