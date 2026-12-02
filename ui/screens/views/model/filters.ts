// Filter sets of 06 "Filter schema" as the filter bar edits them, and the
// client matcher that re-matches a locally overlaid row (06 "Live refresh").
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
import type { TicketRow } from "../../../lib/index-client.js";

export type { FilterCondition, FilterField, FilterSet };
export { EMPTY_FILTER_SET, FIELDS };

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

/** What the matcher knows besides the row. */
export type MatchContext = {
  scope: "project" | "workspace";
  viewer: string | undefined;
  viewerGithubLogins?: readonly string[];
  /** The viewer's local date, `YYYY-MM-DD`. */
  today: string;
  /** A status's merge key, `"STARTED:in review"`, by project and status id. */
  statusMergeKey(projectId: string, statusId: string): string | undefined;
  /** A label's `name:<lowercased name>` key, by project and label id. */
  labelNameKey(projectId: string, labelId: string): string | undefined;
};

/** `today`, `today+N`, `today-N` or a calendar day, as a calendar day. */
export function resolveDay(value: string, today: string): string {
  const relative = /^today(?:([+-])(\d+))?$/.exec(value);
  if (!relative) return value;
  const date = new Date(`${today}T00:00:00Z`);
  const days = Number(relative[2] ?? 0) * (relative[1] === "-" ? -1 : 1);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : null);

/** The values a row holds for a field, or undefined when the row can't say. */
function rowValues(
  row: TicketRow,
  field: FilterField,
  context: MatchContext,
): (string | number | boolean | null)[] | undefined {
  switch (field) {
    case "project":
      return [row.projectId];
    case "status":
      return context.scope === "workspace"
        ? [context.statusMergeKey(row.projectId, row.statusId) ?? null]
        : [row.statusId];
    case "statusCategory":
      return [row.statusCategory];
    case "priority":
      return [row.priority];
    case "assignee": {
      const values = row.assignees.map((a) =>
        a.address ? a.address.toLowerCase() : `gh:${a.githubLogin}`,
      );
      return values.length ? values : [null];
    }
    case "agent":
      return [row.agentId ?? null];
    case "creator":
      return [row.createdBy?.toLowerCase() ?? null];
    case "labels": {
      const values = row.labelIds.map((id) =>
        context.scope === "workspace"
          ? (context.labelNameKey(row.projectId, id) ?? id)
          : id,
      );
      return values.length ? values : [null];
    }
    case "cycle":
      return [row.cycleId ?? null];
    case "initiative":
      return [row.initiativeId ?? null];
    case "parent":
      return [row.parentId ?? null];
    case "blocked":
      return [row.blocked];
    case "source":
      return [row.source];
    case "githubRepo":
      return [row.githubRepo ?? null];
    case "githubState":
      return [row.githubState ?? null];
    case "syncConflict":
      return [row.hasConflict];
    case "prState":
      return row.prStates.length ? [...row.prStates] : [null];
    case "estimate":
      return [row.estimate ?? null];
    case "startDate":
      return [row.startDate ?? null];
    case "dueDate":
      return [row.dueDate ?? null];
    case "created":
      return [day(row.createdAt)];
    case "updated":
      return [day(row.updatedAt)];
    case "title":
      return [row.title];
    default:
      return undefined;
  }
}

function expandValue(
  value: unknown,
  field: FilterField,
  context: MatchContext,
): unknown[] {
  if (value === "me" && (field === "assignee" || field === "creator"))
    return [
      context.viewer?.toLowerCase(),
      ...(context.viewerGithubLogins ?? []).map((l) => `gh:${l}`),
    ];
  return [value];
}

function matchCondition(
  row: TicketRow,
  condition: FilterCondition,
  context: MatchContext,
): boolean {
  const held = rowValues(row, condition.field, context);
  if (held === undefined) return true;
  const kind = FIELDS[condition.field].kind;
  const wanted = (condition.values as unknown[]).flatMap((v) =>
    expandValue(v, condition.field, context),
  );
  const present = held.filter((v) => v !== null);
  switch (condition.op) {
    case "is":
      if (kind === "number") return present.some((v) => wanted.includes(v));
      return held.some((v) => wanted.includes(v));
    case "is_not":
      return !held.some((v) => wanted.includes(v));
    case "gte":
      return present.some((v) => (v as number) >= Number(wanted[0]));
    case "lte":
      return present.some((v) => (v as number) <= Number(wanted[0]));
    case "is_set":
      return present.length > 0;
    case "is_not_set":
      return present.length === 0;
    case "before":
    case "after":
    case "on": {
      const target = resolveDay(String(wanted[0]), context.today);
      return present.some((v) => {
        const value = String(v);
        if (condition.op === "before") return value < target;
        if (condition.op === "after") return value > target;
        return value === target;
      });
    }
    case "contains":
    case "not_contains": {
      const first = wanted[0];
      const needle = (typeof first === "string" ? first : "").toLowerCase();
      const has = present.some((v) => String(v).toLowerCase().includes(needle));
      return condition.op === "contains" ? has : !has;
    }
    default:
      return true;
  }
}

/**
 * Whether `row` matches every set (06: fixed and effective sets are AND-ed).
 * Fields the row can't answer (`plan`, `link`, `completed`) match, so an
 * overlay row keeps the place its last index row had.
 */
export function matchesFilters(
  row: TicketRow,
  sets: readonly FilterSet[],
  context: MatchContext,
): boolean {
  return sets.every((set) => {
    const effective = set.conditions.filter(
      (c) =>
        isEffective(c) &&
        !(
          FIELDS[c.field].available === "workspace-scope" &&
          context.scope !== "workspace"
        ),
    );
    if (effective.length === 0) return true;
    const results = effective.map((c) => matchCondition(row, c, context));
    return set.match === "any" && effective.length >= 2
      ? results.some(Boolean)
      : results.every(Boolean);
  });
}

export const isMultiValued = (field: FilterField) =>
  MULTI_VALUED.includes(field);
