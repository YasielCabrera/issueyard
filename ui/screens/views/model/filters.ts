// Filter sets of 06 "Filter schema" as the filter bar edits them, and how a
// locally overlaid row is matched again (06 "Live refresh") with the shared
// matcher of @ticket-landia/filters.
import {
  EMPTY_FILTER_SET,
  FIELDS,
  FILTER_VERSION,
  MULTI_VALUED,
  OPERATORS,
  type FilterCondition,
  type FilterField,
  type FilterSet,
} from "../../../../packages/filters/src/schema.js";
import {
  dayIn,
  matchFilterSet,
  type MatchRow,
} from "../../../../packages/filters/src/match.js";
import {
  resolveDay,
  type FilterContext,
} from "../../../../packages/filters/src/sql.js";
import { cycleState } from "../../../../packages/planning/src/index.js";
import type { TicketRow } from "../../../lib/index-api.js";
import type { Scope } from "./groups.js";
import { viewerClock } from "./query.js";
import type { ProjectInfo, ViewsWorkspace } from "./workspace.js";

export type { FilterCondition, FilterField, FilterSet };
export { EMPTY_FILTER_SET, FIELDS, resolveDay };

type Raw = Record<string, unknown>;

/**
 * Reads a stored filter set: unknown fields, unknown operators and values
 * that aren't a list are dropped and counted, so the bar can say "1 filter
 * couldn't be read". Anything that isn't an object reads as the empty set.
 */
export function readFilters(value: unknown): {
  set: FilterSet;
  dropped: number;
} {
  let raw = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return { set: EMPTY_FILTER_SET, dropped: 0 };
    }
  }
  if (typeof raw !== "object" || raw === null || Array.isArray(raw))
    return { set: EMPTY_FILTER_SET, dropped: 0 };
  const { match, conditions } = raw as Raw;
  const list = Array.isArray(conditions) ? (conditions as Raw[]) : [];
  const kept: FilterCondition[] = [];
  const ids = new Set<string>();
  for (const entry of list) {
    if (typeof entry !== "object" || entry === null) continue;
    const field = FIELDS[entry.field as FilterField] as
      | { kind: keyof typeof OPERATORS }
      | undefined;
    if (!field) continue;
    if (
      !(OPERATORS[field.kind] as readonly string[]).includes(entry.op as string)
    )
      continue;
    if (!Array.isArray(entry.values)) continue;
    let id =
      typeof entry.id === "string" && entry.id ? entry.id : newConditionId();
    while (ids.has(id)) id = newConditionId();
    ids.add(id);
    kept.push({ ...entry, id } as unknown as FilterCondition);
  }
  return {
    set: {
      version: FILTER_VERSION,
      match: match === "any" ? "any" : "all",
      conditions: kept,
    },
    dropped: list.length - kept.length,
  };
}

let counter = 0;
export function newConditionId(): string {
  counter += 1;
  return `c${Date.now().toString(36)}${counter.toString(36)}`;
}

/** The operator a condition gets when the bar adds it (06 "View toolbar"). */
export function defaultOperator(field: FilterField): FilterCondition["op"] {
  const kind = FIELDS[field].kind;
  if (kind === "text") return "contains";
  if (kind === "date") return "before";
  return "is";
}

export function addCondition(
  set: FilterSet,
  field: FilterField,
  values: unknown[] = [],
): FilterSet {
  const condition = {
    id: newConditionId(),
    field,
    op: defaultOperator(field),
    values,
  } as FilterCondition;
  return { ...set, conditions: [...set.conditions, condition] };
}

export function updateCondition(
  set: FilterSet,
  id: string,
  change: Partial<Pick<FilterCondition, "op" | "values">>,
): FilterSet {
  return {
    ...set,
    conditions: set.conditions.map((c) =>
      c.id === id ? ({ ...c, ...change } as FilterCondition) : c,
    ),
  };
}

export function removeCondition(set: FilterSet, id: string): FilterSet {
  return { ...set, conditions: set.conditions.filter((c) => c.id !== id) };
}

const NO_VALUES = new Set(["is_set", "is_not_set"]);
/** A condition that needs values and has none is ignored (06 "Semantics"). */
export const isEffective = (c: FilterCondition) =>
  NO_VALUES.has(c.op) || c.values.length > 0;

/** Two sets select the same tickets when their effective conditions match, ids aside. */
export function sameFilters(a: FilterSet, b: FilterSet): boolean {
  const shape = (set: FilterSet) => {
    const conditions = set.conditions
      .filter(isEffective)
      .map(({ field, op, values }) =>
        JSON.stringify([field, op, [...values].map(String).sort()]),
      )
      .sort();
    return JSON.stringify([
      conditions.length < 2 ? "all" : set.match,
      conditions,
    ]);
  };
  return shape(a) === shape(b);
}

/**
 * What the matcher knows besides the row: the context of the shared matcher
 * (`matchFilterSet` of @ticket-landia/filters, which the parity tests hold
 * to the SQL builder), and the names behind a row's status and label ids.
 */
export type MatchContext = FilterContext & {
  statusName(projectId: string, statusId: string): string | undefined;
  labelName(projectId: string, labelId: string): string | undefined;
  /** The cycle's state on Connect's UTC date; null when it is completed or unknown. */
  cycleState(projectId: string, cycleId: string): string | null;
  /** Whether the project lists the cycle; a deleted cycle's id counts as "No cycle" (09). */
  cycleKnown(projectId: string, cycleId: string): boolean;
  /** Whether the viewer reads the initiative; true until the list of them has loaded. An unknown id counts as "No initiative" (09). */
  initiativeKnown(initiativeId: string): boolean;
  /** An initiative's status, when its document is loaded; the overlay can't match `status:` values without it. */
  initiativeStatus(initiativeId: string): string | undefined;
};

/** Whether any project in `scope` has each feature on. */
export function featuresIn(data: ViewsWorkspace, scope: Scope) {
  const projects = data.projects.filter(
    (p) => scope.kind === "workspace" || p.id === scope.projectId,
  );
  const on = (feature: keyof ProjectInfo["features"]) =>
    projects.some((p) => p.features[feature]);
  return {
    cycles: on("cycles"),
    initiatives: on("initiatives"),
    estimates: on("estimates"),
    subTickets: on("subTickets"),
  };
}

/** The match context of a view of `scope` in `data`, on the viewer's clock. */
export function matchContext(
  data: ViewsWorkspace,
  scope: Scope,
  now = new Date(),
  initiativeStatuses?: ReadonlyMap<string, string>,
): MatchContext {
  const features = featuresIn(data, scope);
  const project = (id: string) => data.projects.find((p) => p.id === id);
  const cycleToday = now.toISOString().slice(0, 10);
  return {
    scope: scope.kind,
    viewer: data.viewer ?? "",
    // "Assigned to me" also matches the viewer's mapped GitHub login (06).
    viewerGithubLogins: data.members.flatMap((m) =>
      m.address.toLowerCase() === (data.viewer ?? "").toLowerCase() &&
      m.githubLogin
        ? [m.githubLogin]
        : [],
    ),
    ...viewerClock(now),
    cycleToday,
    features,
    statusName: (projectId, statusId) =>
      project(projectId)?.statuses.find((s) => s.id === statusId)?.name,
    labelName: (projectId, labelId) =>
      project(projectId)?.labels.find((l) => l.id === labelId)?.name,
    cycleKnown: (projectId, cycleId) =>
      !!project(projectId)?.cycles.some((c) => c.id === cycleId),
    cycleState: (projectId, cycleId) => {
      const cycle = project(projectId)?.cycles.find((c) => c.id === cycleId);
      if (!cycle) return null;
      const state = cycleState(
        {
          startDate: cycle.startDate ?? "",
          endDate: cycle.endDate ?? "",
          completedAt: cycle.completedAt ?? null,
        },
        cycleToday,
      );
      return state === "COMPLETED" ? null : state;
    },
    initiativeKnown: (id) => !initiativeStatuses || initiativeStatuses.has(id),
    initiativeStatus: (id) => initiativeStatuses?.get(id),
  };
}

/** A ticket's index row as the shared matcher reads it. */
function matchRow(row: TicketRow, context: MatchContext): MatchRow {
  return {
    ...row,
    statusName: context.statusName(row.projectId, row.statusId) ?? null,
    assignees: row.assignees.map((a) => ({
      address: a.address?.toLowerCase() ?? null,
      githubLogin: a.githubLogin ?? null,
    })),
    agentId: row.agentId ?? null,
    createdBy: row.createdBy?.toLowerCase() ?? null,
    labels: row.labelIds.map((id) => ({
      id,
      name: context.labelName(row.projectId, id) ?? "",
    })),
    cycleId:
      row.cycleId && context.cycleKnown(row.projectId, row.cycleId)
        ? row.cycleId
        : null,
    cycleState: row.cycleId
      ? context.cycleState(row.projectId, row.cycleId)
      : null,
    initiativeId: row.initiativeId ?? null,
    initiativeKnown: row.initiativeId
      ? context.initiativeKnown(row.initiativeId)
      : true,
    initiativeStatus: row.initiativeId
      ? (context.initiativeStatus(row.initiativeId) ?? null)
      : null,
    parentId: row.parentId ?? null,
    githubRepo: row.githubRepo ?? null,
    githubState: row.githubState ?? null,
    // The row carries its pull requests' states and whether a GitHub issue is linked.
    links: [
      ...row.prStates.map((state) => ({ kind: "PULL_REQUEST", state })),
      ...(row.githubNumber != null
        ? [{ kind: "GITHUB_ISSUE", state: null }]
        : []),
    ],
    estimate: row.estimate ?? null,
    startDate: row.startDate ?? null,
    dueDate: row.dueDate ?? null,
    completedDay:
      row.statusCategory === "COMPLETED" && row.statusEnteredAt
        ? dayIn(row.statusEnteredAt, context.timeZone)
        : null,
  };
}

/** Whether `row` matches every set (06: fixed and effective sets are AND-ed). */
export function matchesFilters(
  row: TicketRow,
  sets: readonly FilterSet[],
  context: MatchContext,
): boolean {
  const subject = matchRow(row, context);
  return sets.every((set) => matchFilterSet(subject, set, context));
}

export const isMultiValued = (field: FilterField) =>
  MULTI_VALUED.includes(field);
