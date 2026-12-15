/**
 * The filter-to-SQL builder of 06 "Index queries": one filter set becomes
 * one boolean expression over the `issues` row of the index, with
 * sub-queries on its child tables. Everything goes through Kysely's
 * expression builder, so the processor namespace applies to every table.
 */
import {
  expressionBuilder,
  sql,
  type Expression,
  type ExpressionBuilder,
  type RawBuilder,
  type SqlBool,
} from "kysely";
import { SESSION_LIVE_MS } from "../../agent-sessions/src/index.js";
import { FIELDS, type FilterCondition, type FilterSet } from "./schema.js";

/** The index columns the builder reads, a structural subset of the `issue-index` schema. */
export interface FilterDB {
  issues: {
    id: string;
    project_id: string;
    status_id: string;
    status_category: string;
    priority: string;
    agent_id: string | null;
    agent_updated_at: Date | null;
    created_by: string | null;
    created_by_kind: string;
    cycle_id: string | null;
    initiative_id: string | null;
    parent_id: string | null;
    source: string;
    github_repo: string | null;
    github_state: string | null;
    has_conflict: boolean;
    estimate: number | null;
    start_date: string | null;
    due_date: string | null;
    created_at: Date;
    updated_at: Date;
    archived_at: Date | null;
    plan_count: number;
    title: string;
  };
  cycles: {
    project_id: string;
    id: string;
    start_date: string;
    end_date: string;
    completed_at: Date | null;
  };
  initiatives: { id: string; status: string };
  statuses: { project_id: string; id: string; name: string; category: string };
  labels: { project_id: string; id: string; name: string };
  issue_assignees: {
    issue_id: string;
    address: string | null;
    github_login: string | null;
  };
  issue_labels: { issue_id: string; label_id: string };
  issue_links: { issue_id: string; kind: string; state: string | null };
  issue_relations: {
    issue_id: string;
    kind: string;
    target_issue_id: string;
  };
  status_history: { issue_id: string; category: string; entered_at: Date };
}

export type FilterContext = {
  scope: "project" | "workspace";
  /** The viewer's address, lowercase. */
  viewer: string;
  /** The viewer's mapped GitHub logins, for `me` on assignees. */
  viewerGithubLogins: readonly string[];
  /** The viewer's local date, `YYYY-MM-DD`. */
  today: string;
  timeZone: string;
  /**
   * The UTC date that decides a cycle's state: the server's in SQL and
   * Connect's in the matcher (09 "Which clock gives today"). It never comes
   * from the query's `today`.
   */
  cycleToday: string;
  /**
   * Which initiatives the viewer reads, a condition on the `initiatives` row.
   * An issue's initiative outside it counts as "No initiative" (09); without
   * it every indexed initiative counts as readable.
   */
  readableInitiatives?: Expression<SqlBool>;
  /**
   * When the query runs. With it, an agent with no report in the 30
   * minutes before counts as none (05 "Agent sessions"); the matcher's
   * row carries the agent working now instead.
   */
  now?: Date;
  /** Features on in at least one project in scope; a condition on a disabled feature is ignored. */
  features: {
    cycles: boolean;
    initiatives: boolean;
    estimates: boolean;
    subIssues: boolean;
  };
};

type EB = ExpressionBuilder<FilterDB, "issues">;
type Bool = Expression<SqlBool>;

const NEEDS_NO_VALUES = new Set(["is_set", "is_not_set"]);

/** Whether a condition takes part: it has values or needs none, and its feature is on. */
export function effective(
  condition: FilterCondition,
  context: FilterContext,
): boolean {
  const field = FIELDS[condition.field] as { available: string } | undefined;
  if (!field) return false;
  const available = field.available;
  if (available === "workspace-scope" && context.scope !== "workspace")
    return false;
  if (
    available in context.features &&
    !context.features[available as keyof FilterContext["features"]]
  )
    return false;
  if (available === "sub-issues" && !context.features.subIssues) return false;
  return NEEDS_NO_VALUES.has(condition.op) || condition.values.length > 0;
}

/**
 * The issue's agent while it reported in the 30 minutes before `now`, else
 * null (05 "Agent sessions"). A row from before `agent_updated_at` reads its
 * own update time.
 */
export function liveAgentId(now: Date): RawBuilder<string | null> {
  const since = new Date(now.getTime() - SESSION_LIVE_MS).toISOString();
  return sql<
    string | null
  >`case when coalesce(${sql.ref("issues.agent_updated_at")}, ${sql.ref("issues.updated_at")}) >= cast(${since} as timestamptz) then ${sql.ref("issues.agent_id")} end`;
}

/** Resolves `today`, `today+N`, `today-N` against the viewer's date. */
export function resolveDay(value: string, today: string): string {
  const match = /^today([+-]\d+)?$/.exec(value);
  if (!match) return value;
  const day = new Date(`${today}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + Number(match[1] ?? 0));
  return day.toISOString().slice(0, 10);
}

/** `is` over a nullable scalar column: any of the values, `null` meaning "no value". */
function scalarIs(
  eb: EB,
  column: Expression<unknown>,
  values: readonly (string | number | boolean | null)[],
): Bool {
  const present = values.filter((value) => value !== null);
  const parts: Bool[] = [];
  if (present.length > 0) parts.push(eb(column, "in", present));
  if (values.includes(null)) parts.push(eb(column, "is", null));
  return parts.length === 0 ? eb.lit(false) : eb.or(parts);
}

/**
 * A comparison with a NULL column is NULL, and `NOT NULL` is NULL too, so a
 * negation would drop the issues with no value. `is_not` without `null`
 * keeps them (06 "Filter schema").
 */
function not(eb: EB, match: Bool): Bool {
  return eb.not(eb.fn.coalesce(match, eb.lit(false)));
}

/** A set condition: `is` is `match`, `is_not` its negation. */
function setOp(eb: EB, op: string, match: Bool): Bool {
  return op === "is_not" ? not(eb, match) : match;
}

/** The issue's cycle id; a cycle its project no longer lists counts as "No cycle" (09). */
export const liveCycleId = () =>
  sql<string | null>`${expressionBuilder<FilterDB, "issues">()
    .selectFrom("cycles")
    .select("cycles.id")
    .whereRef("cycles.project_id", "=", "issues.project_id")
    .whereRef("cycles.id", "=", "issues.cycle_id")}`;

/** The issue's initiative id; one the viewer can't read, or that no longer exists, counts as "No initiative" (09). */
export const liveInitiativeId = (readable?: Expression<SqlBool>) => {
  const initiative = expressionBuilder<FilterDB, "issues">()
    .selectFrom("initiatives")
    .select("initiatives.id")
    .whereRef("initiatives.id", "=", "issues.initiative_id");
  return sql<
    string | null
  >`${readable ? initiative.where(readable) : initiative}`;
};

/** The issue's cycle, in its own project, is `ACTIVE` or `UPCOMING` on `today` (09 "Derived state"). */
function cycleInState(eb: EB, state: string, today: string): Bool {
  const cycle = eb
    .selectFrom("cycles")
    .select(eb.lit(1).as("one"))
    .whereRef("cycles.project_id", "=", "issues.project_id")
    .whereRef("cycles.id", "=", "issues.cycle_id")
    .where("cycles.completed_at", "is", null);
  if (state === "ACTIVE")
    return eb.exists(
      cycle
        .where("cycles.start_date", "<=", today)
        .where("cycles.end_date", ">=", today),
    );
  if (state === "UPCOMING")
    return eb.exists(cycle.where("cycles.start_date", ">", today));
  return eb.lit(false);
}

function initiativeInState(eb: EB, state: string): Bool {
  return eb.exists(
    eb
      .selectFrom("initiatives")
      .select(eb.lit(1).as("one"))
      .whereRef("initiatives.id", "=", "issues.initiative_id")
      .where("initiatives.status", "=", state),
  );
}

function condition(eb: EB, c: FilterCondition, context: FilterContext): Bool {
  const t = (column: keyof FilterDB["issues"]) => eb.ref(`issues.${column}`);
  const values = c.values as (string | number | boolean | null)[];
  switch (c.field) {
    case "project":
      return setOp(eb, c.op, scalarIs(eb, t("project_id"), values));
    case "statusCategory":
      return setOp(eb, c.op, scalarIs(eb, t("status_category"), values));
    case "priority":
      return setOp(eb, c.op, scalarIs(eb, t("priority"), values));
    case "source":
      return setOp(eb, c.op, scalarIs(eb, t("source"), values));
    case "githubState":
      return setOp(eb, c.op, scalarIs(eb, t("github_state"), values));
    case "githubRepo":
      return setOp(
        eb,
        c.op,
        scalarIs(
          eb,
          t("github_repo"),
          values.map((v) => (typeof v === "string" ? v.toLowerCase() : v)),
        ),
      );
    case "initiative":
    case "cycle": {
      const states = values.filter(
        (v): v is string => typeof v === "string" && v.startsWith("status:"),
      );
      const ids = values.filter(
        (v) => typeof v !== "string" || !v.startsWith("status:"),
      );
      const column =
        c.field === "cycle"
          ? liveCycleId()
          : liveInitiativeId(context.readableInitiatives);
      const parts: Bool[] = [];
      if (ids.length > 0) parts.push(scalarIs(eb, column, ids));
      for (const state of states.map((v) => v.slice("status:".length))) {
        parts.push(
          c.field === "cycle"
            ? cycleInState(eb, state, context.cycleToday)
            : initiativeInState(eb, state),
        );
      }
      return setOp(eb, c.op, parts.length === 0 ? eb.lit(false) : eb.or(parts));
    }
    case "parent":
      return setOp(eb, c.op, scalarIs(eb, t("parent_id"), values));
    case "status": {
      if (context.scope === "project")
        return setOp(eb, c.op, scalarIs(eb, t("status_id"), values));
      // Workspace scope: a merge key "CATEGORY:lowercased name".
      const keys = values.filter((v): v is string => typeof v === "string");
      const byKey = keys.length
        ? eb.exists(
            eb
              .selectFrom("statuses")
              .select(eb.lit(1).as("one"))
              .whereRef("statuses.project_id", "=", "issues.project_id")
              .whereRef("statuses.id", "=", "issues.status_id")
              .where(
                sql<string>`statuses.category || ':' || lower(statuses.name)`,
                "in",
                keys,
              ),
          )
        : eb.lit(false);
      const none = values.includes(null)
        ? eb.not(
            eb.exists(
              eb
                .selectFrom("statuses")
                .select(eb.lit(1).as("one"))
                .whereRef("statuses.project_id", "=", "issues.project_id")
                .whereRef("statuses.id", "=", "issues.status_id"),
            ),
          )
        : eb.lit(false);
      return setOp(eb, c.op, eb.or([byKey, none]));
    }
    case "assignee": {
      const addresses: string[] = [];
      const logins: string[] = [];
      for (const value of values) {
        if (value === "me") {
          addresses.push(context.viewer);
          logins.push(...context.viewerGithubLogins);
        } else if (typeof value === "string" && value.startsWith("gh:"))
          logins.push(value.slice(3));
        else if (typeof value === "string") addresses.push(value.toLowerCase());
      }
      const has = (
        where: (q: ReturnType<typeof assigned>) => ReturnType<typeof assigned>,
      ) => eb.exists(where(assigned()));
      const assigned = () =>
        eb
          .selectFrom("issue_assignees")
          .select(eb.lit(1).as("one"))
          .whereRef("issue_assignees.issue_id", "=", "issues.id");
      const parts: Bool[] = [];
      if (addresses.length)
        parts.push(
          has((q) => q.where("issue_assignees.address", "in", addresses)),
        );
      if (logins.length)
        parts.push(
          has((q) => q.where("issue_assignees.github_login", "in", logins)),
        );
      if (values.includes(null)) parts.push(eb.not(has((q) => q)));
      return setOp(eb, c.op, parts.length ? eb.or(parts) : eb.lit(false));
    }
    case "agent": {
      // `mine` needs the agents table of M4; until then it matches no issue.
      const ids = values.filter((v) => v !== "mine");
      const agent = context.now ? liveAgentId(context.now) : t("agent_id");
      return setOp(eb, c.op, scalarIs(eb, agent, ids));
    }
    case "creator": {
      const parts: Bool[] = [];
      for (const value of values) {
        if (value === "me")
          parts.push(eb(t("created_by"), "=", context.viewer));
        else if (value === "agent")
          parts.push(eb(t("created_by_kind"), "=", "AGENT"));
        else if (value === "github")
          parts.push(eb(t("created_by_kind"), "=", "GITHUB"));
        else if (typeof value === "string")
          parts.push(eb(t("created_by"), "=", value.toLowerCase()));
      }
      return setOp(eb, c.op, parts.length ? eb.or(parts) : eb.lit(false));
    }
    case "labels": {
      const ids: string[] = [];
      const names: string[] = [];
      for (const value of values)
        if (typeof value === "string" && value.startsWith("name:"))
          names.push(value.slice(5));
        else if (typeof value === "string") ids.push(value);
      const labelled = () =>
        eb
          .selectFrom("issue_labels")
          .select(eb.lit(1).as("one"))
          .whereRef("issue_labels.issue_id", "=", "issues.id");
      const parts: Bool[] = [];
      if (ids.length)
        parts.push(
          eb.exists(labelled().where("issue_labels.label_id", "in", ids)),
        );
      if (names.length)
        parts.push(
          eb.exists(
            labelled()
              .innerJoin("labels", (join) =>
                join
                  .onRef("labels.id", "=", "issue_labels.label_id")
                  .onRef("labels.project_id", "=", "issues.project_id"),
              )
              .where(sql<string>`lower(labels.name)`, "in", names),
          ),
        );
      if (values.includes(null)) parts.push(eb.not(eb.exists(labelled())));
      return setOp(eb, c.op, parts.length ? eb.or(parts) : eb.lit(false));
    }
    case "link":
    case "prState": {
      const linked = () =>
        eb
          .selectFrom("issue_links")
          .select(eb.lit(1).as("one"))
          .whereRef("issue_links.issue_id", "=", "issues.id");
      const present = values.filter((v): v is string => typeof v === "string");
      const match = present.length
        ? eb.exists(
            c.field === "link"
              ? linked().where("issue_links.kind", "in", present)
              : linked()
                  .where("issue_links.kind", "=", "PULL_REQUEST")
                  .where("issue_links.state", "in", present),
          )
        : eb.lit(false);
      return setOp(eb, c.op, match);
    }
    case "plan": {
      // Plans arrive with M4: until then every issue has none.
      const none = values.includes("none");
      return setOp(
        eb,
        c.op,
        none ? eb(t("plan_count"), "=", 0) : eb.lit(false),
      );
    }
    case "blocked":
    case "syncConflict": {
      const wanted = values[0] === true;
      const match =
        c.field === "syncConflict"
          ? eb(t("has_conflict"), "=", true)
          : eb.exists(
              eb
                .selectFrom("issue_relations as blocker_relation")
                .innerJoin(
                  "issues as blocker",
                  "blocker.id",
                  "blocker_relation.issue_id",
                )
                .select(eb.lit(1).as("one"))
                .whereRef("blocker_relation.target_issue_id", "=", "issues.id")
                .where("blocker_relation.kind", "=", "BLOCKS")
                .where("blocker.archived_at", "is", null)
                .where("blocker.status_category", "not in", [
                  "COMPLETED",
                  "CANCELED",
                ]),
            );
      return wanted ? match : eb.not(match);
    }
    case "estimate":
      return numberCondition(
        eb,
        eb.ref("issues.estimate"),
        c.op,
        values as (number | null)[],
      );
    case "title": {
      const parts = values
        .filter((v): v is string => typeof v === "string")
        .map((v) =>
          eb(t("title"), "ilike", `%${v.replace(/[\\%_]/g, (m) => `\\${m}`)}%`),
        );
      const match = parts.length ? eb.or(parts) : eb.lit(false);
      return c.op === "not_contains" ? not(eb, match) : match;
    }
    case "startDate":
      return dateCondition(
        eb,
        eb.ref("issues.start_date"),
        c.op,
        values,
        context,
      );
    case "dueDate":
      return dateCondition(
        eb,
        eb.ref("issues.due_date"),
        c.op,
        values,
        context,
      );
    case "created":
    case "updated":
      return dateCondition(
        eb,
        sql<string>`to_char(${t(c.field === "created" ? "created_at" : "updated_at")} at time zone ${context.timeZone}, 'YYYY-MM-DD')`,
        c.op,
        values,
        context,
      );
    case "completed":
      return dateCondition(
        eb,
        completedDay(eb, context),
        c.op,
        values,
        context,
      );
  }
}

/** The start of the unbroken run of COMPLETED stretches the issue is still in (11). */
function completedDay(
  eb: EB,
  context: FilterContext,
): Expression<string | null> {
  const run = eb
    .selectFrom("status_history as stretch")
    .select(sql<Date>`min(stretch.entered_at)`.as("started"))
    .whereRef("stretch.issue_id", "=", "issues.id")
    .where("stretch.category", "=", "COMPLETED")
    .where((inner) =>
      inner.not(
        inner.exists(
          inner
            .selectFrom("status_history as later")
            .select(inner.lit(1).as("one"))
            .whereRef("later.issue_id", "=", "stretch.issue_id")
            .whereRef("later.entered_at", ">", "stretch.entered_at")
            .where("later.category", "!=", "COMPLETED"),
        ),
      ),
    );
  return sql<
    string | null
  >`case when ${eb.ref("issues.status_category")} = 'COMPLETED'
    then to_char((${run}) at time zone ${context.timeZone}, 'YYYY-MM-DD') end`;
}

function numberCondition(
  eb: EB,
  column: Expression<number | null>,
  op: string,
  values: (number | null)[],
): Bool {
  const numbers = values.filter((v): v is number => typeof v === "number");
  switch (op) {
    case "is_set":
      return eb(column, "is not", null);
    case "is_not_set":
      return eb(column, "is", null);
    case "gte":
      return numbers.length
        ? eb(column, ">=", Math.min(...numbers))
        : eb.lit(false);
    case "lte":
      return numbers.length
        ? eb(column, "<=", Math.max(...numbers))
        : eb.lit(false);
    case "is_not":
      return not(eb, scalarIs(eb, column, numbers));
    default:
      return scalarIs(eb, column, numbers);
  }
}

function dateCondition(
  eb: EB,
  column: Expression<string | null>,
  op: string,
  values: readonly unknown[],
  context: FilterContext,
): Bool {
  if (op === "is_set") return eb(column, "is not", null);
  if (op === "is_not_set") return eb(column, "is", null);
  const days = values
    .filter((v): v is string => typeof v === "string")
    .map((v) => resolveDay(v, context.today));
  if (days.length === 0) return eb.lit(false);
  const comparator = op === "before" ? "<" : op === "after" ? ">" : "=";
  return eb.or(days.map((day) => eb(column, comparator, day)));
}

/**
 * One filter set as a boolean expression. Conditions that don't take part
 * are left out; `any` with fewer than two effective conditions acts as
 * `all`. A set with no effective condition matches every issue.
 */
export function compileFilterSet(
  eb: EB,
  set: FilterSet,
  context: FilterContext,
): Bool {
  const parts = set.conditions
    .filter((c) => effective(c, context))
    .map((c) => condition(eb, c, context));
  if (parts.length === 0) return eb.lit(true);
  return set.match === "any" && parts.length >= 2
    ? eb.or(parts)
    : eb.and(parts);
}

/**
 * Reads one stored or sent filter set: unknown fields and operators are
 * dropped (06 "Filter schema"). Returns null when the value isn't a set.
 */
export function readFilterSet(
  value: unknown,
): { set: FilterSet; dropped: number } | null {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return null;
  const raw = value as { match?: unknown; conditions?: unknown };
  const conditions = Array.isArray(raw.conditions) ? raw.conditions : [];
  const kept: FilterCondition[] = [];
  for (const entry of conditions as Record<string, unknown>[]) {
    const field = FIELDS[entry.field as keyof typeof FIELDS] as
      | { kind: string }
      | undefined;
    const ops: Record<string, readonly string[]> = {
      set: ["is", "is_not"],
      boolean: ["is"],
      number: ["is", "is_not", "gte", "lte", "is_set", "is_not_set"],
      date: ["before", "after", "on", "is_set", "is_not_set"],
      text: ["contains", "not_contains"],
    };
    if (
      field &&
      typeof entry.op === "string" &&
      ops[field.kind].includes(entry.op) &&
      Array.isArray(entry.values)
    )
      kept.push(entry as unknown as FilterCondition);
  }
  return {
    set: {
      version: 1,
      match: raw.match === "any" ? "any" : "all",
      conditions: kept,
    },
    dropped: conditions.length - kept.length,
  };
}
