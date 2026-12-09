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
import { memberName, type ViewsWorkspace } from "./workspace.js";

export type ValueOption = { value: string | boolean | null; label: string };

/** Fields offered in a scope, in menu order; disabled features are left out. */
export function offeredFields(
  data: ViewsWorkspace,
  scope: Scope,
): FilterField[] {
  const projects =
    scope.kind === "project"
      ? data.projects.filter((p) => p.id === scope.projectId)
      : data.projects;
  const on = (feature: "cycles" | "initiatives" | "estimates" | "subTickets") =>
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
      case "sub-tickets":
        return on("subTickets");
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
      if (scope.kind === "project") {
        const project = data.projects.find((p) => p.id === scope.projectId);
        return [
          ...(project?.labels ?? []).map((l) => ({
            value: l.id,
            label: l.name,
          })),
          { value: null, label: t("views.value.noLabels") },
        ];
      }
      const names = new Map<string, string>();
      for (const p of data.projects)
        for (const l of p.labels) names.set(l.name.toLowerCase(), l.name);
      return [
        ...[...names].map(([key, name]) => ({
          value: `name:${key}`,
          label: name,
        })),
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
  return { label: t(`views.deleted.${field}` as MessageKey), deleted: true };
}
