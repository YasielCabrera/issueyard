/**
 * The client-side matcher of 06 "Live refresh": the same filter set the
 * SQL builder compiles, evaluated over one ticket row the client holds, so
 * an overlay row leaves a column the moment it stops matching. The parity
 * tests run one table of cases through both.
 */
import { effective, resolveDay, type FilterContext } from "./sql.js";
import type { FilterCondition, FilterSet } from "./schema.js";

/** What the client knows of one ticket, from its documents or its last index row. */
export type MatchRow = {
  id: string;
  projectId: string;
  statusId: string;
  statusCategory: string;
  /** The status's name, for the workspace-scope merge key; absent when unknown. */
  statusName?: string | null;
  priority: string;
  assignees: readonly {
    address: string | null;
    githubLogin: string | null;
  }[];
  agentId: string | null;
  /** The creator's address, lowercase. */
  createdBy: string | null;
  createdByKind: string;
  labels: readonly { id: string; name: string }[];
  cycleId: string | null;
  /** False when the ticket's project no longer lists `cycleId`; the ticket then counts as "No cycle" (09). Defaults to true. */
  cycleKnown?: boolean;
  /** The ticket's cycle `ACTIVE` or `UPCOMING` on Connect's UTC date; null with no cycle or an unknown one. */
  cycleState?: string | null;
  initiativeId: string | null;
  /** False when the viewer can't read `initiativeId`'s initiative; the ticket then counts as "No initiative" (09). Defaults to true. */
  initiativeKnown?: boolean;
  /** The ticket's initiative's status, when Connect knows it. */
  initiativeStatus?: string | null;
  parentId: string | null;
  source: string;
  githubRepo: string | null;
  githubState: string | null;
  hasConflict: boolean;
  links: readonly { kind: string; state: string | null }[];
  planCount: number;
  /** From the last index row: another open, unarchived ticket blocks it. */
  blocked: boolean;
  estimate: number | null;
  startDate: string | null;
  dueDate: string | null;
  createdAt: Date | string;
  updatedAt: Date | string;
  /** From the last index row: the day it was completed in the viewer's zone. */
  completedDay: string | null;
  title: string;
};

type Value = string | number | boolean | null;

/** A timestamp's date in a time zone, `YYYY-MM-DD`. */
export function dayIn(at: Date | string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(typeof at === "string" ? new Date(at) : at);
}

/** `is` over a nullable scalar: any of the values, `null` meaning "no value". */
const scalarIs = (actual: Value, values: readonly Value[]) =>
  values.some((value) =>
    value === null ? actual === null : actual !== null && actual === value,
  );

const setOp = (op: string, match: boolean) =>
  op === "is_not" ? !match : match;

function numberMatch(
  actual: number | null,
  op: string,
  values: readonly Value[],
): boolean {
  const numbers = values.filter((v): v is number => typeof v === "number");
  switch (op) {
    case "is_set":
      return actual !== null;
    case "is_not_set":
      return actual === null;
    case "gte":
      return (
        numbers.length > 0 && actual !== null && actual >= Math.min(...numbers)
      );
    case "lte":
      return (
        numbers.length > 0 && actual !== null && actual <= Math.max(...numbers)
      );
    case "is_not":
      return !scalarIs(actual, numbers);
    default:
      return scalarIs(actual, numbers);
  }
}

function dateMatch(
  actual: string | null,
  op: string,
  values: readonly Value[],
  context: FilterContext,
): boolean {
  if (op === "is_set") return actual !== null;
  if (op === "is_not_set") return actual === null;
  if (actual === null) return false;
  return values
    .filter((v): v is string => typeof v === "string")
    .map((v) => resolveDay(v, context.today))
    .some((day) =>
      op === "before"
        ? actual < day
        : op === "after"
          ? actual > day
          : actual === day,
    );
}

function conditionMatches(
  row: MatchRow,
  c: FilterCondition,
  context: FilterContext,
): boolean {
  const values = c.values as Value[];
  switch (c.field) {
    case "project":
      return setOp(c.op, scalarIs(row.projectId, values));
    case "statusCategory":
      return setOp(c.op, scalarIs(row.statusCategory, values));
    case "priority":
      return setOp(c.op, scalarIs(row.priority, values));
    case "source":
      return setOp(c.op, scalarIs(row.source, values));
    case "githubState":
      return setOp(c.op, scalarIs(row.githubState, values));
    case "githubRepo":
      return setOp(
        c.op,
        scalarIs(
          row.githubRepo,
          values.map((v) => (typeof v === "string" ? v.toLowerCase() : v)),
        ),
      );
    case "cycle":
    case "initiative": {
      const isCycle = c.field === "cycle";
      const ids = values.filter(
        (v) => typeof v !== "string" || !v.startsWith("status:"),
      );
      const state = isCycle ? row.cycleState : row.initiativeStatus;
      const byState = values.some(
        (v) =>
          typeof v === "string" &&
          v.startsWith("status:") &&
          state != null &&
          v.slice("status:".length) === state,
      );
      const actual = isCycle
        ? row.cycleKnown === false
          ? null
          : row.cycleId
        : row.initiativeKnown === false
          ? null
          : row.initiativeId;
      return setOp(c.op, scalarIs(actual, ids) || byState);
    }
    case "parent":
      return setOp(c.op, scalarIs(row.parentId, values));
    case "status": {
      if (context.scope === "project")
        return setOp(c.op, scalarIs(row.statusId, values));
      const key =
        row.statusName == null
          ? null
          : `${row.statusCategory}:${row.statusName.toLowerCase()}`;
      return setOp(
        c.op,
        values.some((v) =>
          v === null ? key === null : key !== null && v === key,
        ),
      );
    }
    case "assignee": {
      const addresses = new Set<string>();
      const logins = new Set<string>();
      for (const value of values) {
        if (value === "me") {
          addresses.add(context.viewer);
          for (const login of context.viewerGithubLogins) logins.add(login);
        } else if (typeof value === "string" && value.startsWith("gh:"))
          logins.add(value.slice(3));
        else if (typeof value === "string") addresses.add(value.toLowerCase());
      }
      const match =
        row.assignees.some(
          (a) =>
            (a.address !== null && addresses.has(a.address)) ||
            (a.githubLogin !== null && logins.has(a.githubLogin)),
        ) ||
        (values.includes(null) && row.assignees.length === 0);
      return setOp(c.op, match);
    }
    case "agent":
      return setOp(
        c.op,
        scalarIs(
          row.agentId,
          values.filter((v) => v !== "mine"),
        ),
      );
    case "creator": {
      const match = values.some((value) => {
        if (value === "me") return row.createdBy === context.viewer;
        if (value === "agent") return row.createdByKind === "AGENT";
        if (value === "github") return row.createdByKind === "GITHUB";
        return (
          typeof value === "string" && row.createdBy === value.toLowerCase()
        );
      });
      return setOp(c.op, match);
    }
    case "labels": {
      const match =
        values.some((value) => {
          if (typeof value !== "string") return false;
          if (value.startsWith("name:")) {
            const name = value.slice(5);
            return row.labels.some((l) => l.name.toLowerCase() === name);
          }
          return row.labels.some((l) => l.id === value);
        }) ||
        (values.includes(null) && row.labels.length === 0);
      return setOp(c.op, match);
    }
    case "link":
      return setOp(
        c.op,
        row.links.some((l) => values.includes(l.kind)),
      );
    case "prState":
      return setOp(
        c.op,
        row.links.some(
          (l) =>
            l.kind === "PULL_REQUEST" &&
            l.state !== null &&
            values.includes(l.state),
        ),
      );
    case "plan":
      return setOp(c.op, values.includes("none") && row.planCount === 0);
    case "blocked":
      return values[0] === true ? row.blocked : !row.blocked;
    case "syncConflict":
      return values[0] === true ? row.hasConflict : !row.hasConflict;
    case "estimate":
      return numberMatch(row.estimate, c.op, values);
    case "title": {
      const title = row.title.toLowerCase();
      const match = values.some(
        (v) => typeof v === "string" && title.includes(v.toLowerCase()),
      );
      return c.op === "not_contains" ? !match : match;
    }
    case "startDate":
      return dateMatch(row.startDate, c.op, values, context);
    case "dueDate":
      return dateMatch(row.dueDate, c.op, values, context);
    case "created":
      return dateMatch(
        dayIn(row.createdAt, context.timeZone),
        c.op,
        values,
        context,
      );
    case "updated":
      return dateMatch(
        dayIn(row.updatedAt, context.timeZone),
        c.op,
        values,
        context,
      );
    case "completed":
      return dateMatch(row.completedDay, c.op, values, context);
  }
}

/**
 * Whether the row matches the set, under the rules `compileFilterSet`
 * follows: ineffective conditions are left out, `any` with fewer than two
 * effective conditions acts as `all`, and an empty set matches every row.
 */
export function matchFilterSet(
  row: MatchRow,
  set: FilterSet,
  context: FilterContext,
): boolean {
  const parts = set.conditions.filter((c) => effective(c, context));
  if (parts.length === 0) return true;
  const test = (c: FilterCondition) => conditionMatches(row, c, context);
  return set.match === "any" && parts.length >= 2
    ? parts.some(test)
    : parts.every(test);
}
