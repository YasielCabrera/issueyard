// The values the filter bar offers for each field of 06 "Filter schema", and
// how a stored value reads back, including values that name deleted items.
import type { MessageKey } from "../../../strings/index.js";
import { t } from "../../../strings/index.js";
import { FIELDS, type FilterField } from "./filters.js";
import {
  CATEGORIES,
  PRIORITIES,
  statusesInScope,
  type Scope,
} from "./groups.js";
import {
  memberName,
  type ProjectInfo,
  type ViewsWorkspace,
} from "./workspace.js";

export type ValueOption = {
  value: string | boolean | null;
  label: string;
  /** The heading the option is listed under; options of one group are adjacent. */
  group?: string;
  /** A label's color, shown as a dot. */
  color?: string;
};

type LabelOption = ValueOption & { group: string | undefined };

/** Labels under their label groups in first-seen order, ungrouped ones last. */
function groupLabels(options: LabelOption[]): ValueOption[] {
  if (options.every((o) => o.group === undefined)) return options;
  const ungrouped = t("issue.labels.ungrouped");
  const named = options.map((o) => ({ ...o, group: o.group ?? ungrouped }));
  const order = [...new Set(named.map((o) => o.group))].sort(
    (a, b) => (a === ungrouped ? 1 : 0) - (b === ungrouped ? 1 : 0),
  );
  return order.flatMap((group) => named.filter((o) => o.group === group));
}

/** Fields offered in a scope, in menu order; disabled features are left out. */
export function offeredFields(
  data: ViewsWorkspace,
  scope: Scope,
): FilterField[] {
  const projects =
    scope.kind === "project"
      ? data.projects.filter((p) => p.id === scope.projectId)
      : data.projects;
  const on = (feature: "cycles" | "initiatives" | "estimates" | "subIssues") =>
    projects.some((p) => p.features[feature]);
  return (Object.keys(FIELDS) as FilterField[]).filter((field) => {
    switch (FIELDS[field].available) {
      case "workspace-scope":
        return scope.kind === "workspace";
      case "cycles":
        return on("cycles");
      case "initiatives":
        return on("initiatives");
      case "estimates":
        return on("estimates");
      case "sub-issues":
        return on("subIssues");
      default:
        return true;
    }
  });
}

/** A condition on a field of a feature no project in scope has on is ignored and greyed (06). */
export function fieldDisabled(
  field: FilterField,
  data: ViewsWorkspace,
  scope: Scope,
) {
  return !offeredFields(data, scope).includes(field);
}

export const fieldLabel = (field: FilterField) => t(`views.field.${field}`);

const enumLabel = (field: FilterField, value: string) =>
  t(`views.value.${field}.${value}` as MessageKey);

export function valueOptions(
  field: FilterField,
  data: ViewsWorkspace,
  scope: Scope,
): ValueOption[] {
  const members = data.members.map((m) => ({
    value: m.address,
    label: memberName(m, m.address),
  }));
  switch (field) {
    case "project":
      return data.projects
        .filter((p) => !p.archived)
        .map((p) => ({ value: p.id, label: p.name }));
    case "status":
      return statusesInScope(data, scope).map((s) => ({
        value: s.value,
        label: s.status.name,
      }));
    case "statusCategory":
      return CATEGORIES.map((c) => ({ value: c, label: enumLabel(field, c) }));
    case "priority":
      return PRIORITIES.map((p) => ({ value: p, label: t(`priority.${p}`) }));
    case "assignee":
      return [
        { value: "me", label: t("views.value.me") },
        ...members,
        { value: null, label: t("views.value.noAssignee") },
      ];
    case "agent":
      return [
        { value: "mine", label: t("views.value.mine") },
        ...data.agents.map((a) => ({ value: a.id, label: a.label })),
        { value: null, label: t("views.value.noAgent") },
      ];
    case "creator":
      return [
        { value: "me", label: t("views.value.me") },
        ...members,
        { value: "agent", label: t("views.value.anyAgent") },
        { value: "github", label: t("views.value.github") },
      ];
    case "labels": {
      const groupOf = (p: ProjectInfo, groupId: string | null | undefined) =>
        p.labelGroups.find((g) => g.id === groupId)?.name;
      if (scope.kind === "project") {
        const project = data.projects.find((p) => p.id === scope.projectId);
        return [
          ...groupLabels(
            (project?.labels ?? []).map((l) => ({
              value: l.id,
              label: l.name,
              color: l.color,
              group: project && groupOf(project, l.groupId),
            })),
          ),
          { value: null, label: t("views.value.noLabels") },
        ];
      }
      // One option per name across projects; its color and group come from
      // the first project that has them.
      const byName = new Map<string, LabelOption>();
      for (const p of data.projects)
        for (const l of p.labels) {
          const key = l.name.toLowerCase();
          const seen = byName.get(key);
          byName.set(key, {
            value: `name:${key}`,
            label: l.name,
            color: seen?.color ?? l.color,
            group: seen?.group ?? groupOf(p, l.groupId),
          });
        }
      return [
        ...groupLabels([...byName.values()]),
        { value: null, label: t("views.value.noLabels") },
      ];
    }
    case "cycle": {
      const cycles =
        scope.kind === "project"
          ? (
              data.projects.find((p) => p.id === scope.projectId)?.cycles ?? []
            ).map((c) => ({ value: c.id, label: c.name }))
          : [];
      return [
        { value: "status:ACTIVE", label: t("views.value.activeCycle") },
        { value: "status:UPCOMING", label: t("views.value.upcomingCycle") },
        ...cycles,
        { value: null, label: t("views.value.noCycle") },
      ];
    }
    case "initiative":
      return [
        { value: "status:ACTIVE", label: t("views.value.initiativeActive") },
        { value: "status:PLANNED", label: t("views.value.initiativePlanned") },
        {
          value: "status:PROPOSED",
          label: t("views.value.initiativeProposed"),
        },
        ...[...(data.initiatives ?? [])]
          .map(([id, i]) => ({ value: id, label: i.title }))
          .sort((a, b) => a.label.localeCompare(b.label)),
        { value: null, label: t("views.value.noInitiative") },
      ];
    case "parent":
      return [{ value: null, label: t("views.value.topLevel") }];
    case "blocked":
    case "syncConflict":
      return [
        { value: true, label: t("views.value.yes") },
        { value: false, label: t("views.value.no") },
      ];
    case "source":
      return ["NATIVE", "GITHUB"].map((v) => ({
        value: v,
        label: enumLabel(field, v),
      }));
    case "githubState":
      return ["OPEN", "CLOSED"].map((v) => ({
        value: v,
        label: enumLabel(field, v),
      }));
    case "link":
      return ["PULL_REQUEST", "BRANCH", "GITHUB_ISSUE", "URL"].map((v) => ({
        value: v,
        label: enumLabel(field, v),
      }));
    case "prState":
      return ["open", "draft", "merged", "closed"].map((v) => ({
        value: v,
        label: enumLabel(field, v),
      }));
    case "plan":
      return ["none", "DRAFT", "READY"].map((v) => ({
        value: v,
        label: enumLabel(field, v),
      }));
    default:
      return [];
  }
}

export const DATE_PRESETS = [
  "today",
  "today+7",
  "today-7",
  "today+30",
  "today-30",
] as const;

/** How a stored value reads in a pill; a value naming a deleted item says so. */
export function valueLabel(
  field: FilterField,
  value: unknown,
  data: ViewsWorkspace,
  scope: Scope,
): { label: string; deleted: boolean } {
  const kind = FIELDS[field].kind;
  if (kind === "date") {
    const preset = DATE_PRESETS.find((p) => p === value);
    return {
      label: preset
        ? t(
            `views.date.${preset.replace(/[+-]/, (s) => (s === "+" ? "Plus" : "Minus"))}` as MessageKey,
          )
        : String(value),
      deleted: false,
    };
  }
  if (kind === "number" || kind === "text" || field === "githubRepo")
    return { label: String(value), deleted: false };
  const option = valueOptions(field, data, scope).find(
    (o) => o.value === value,
  );
  if (option) return { label: option.label, deleted: false };
  // An initiative's name arrives after the view opens; until then it isn't deleted.
  if (field === "initiative" && !data.initiatives)
    return { label: "…", deleted: false };
  return { label: t(`views.deleted.${field}` as MessageKey), deleted: true };
}
