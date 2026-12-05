/**
 * `burnup`, `ticketCount`, `ticketBreakdown`, `throughput`, `pulse`,
 * `activityFeed` and `statusHistory` (18, M5 and M6; 11 "Widget catalog").
 * Every function takes the caller's `Scope`, so no row they can't read is
 * counted.
 */
import type {
  SchemaBuilder,
  SubgraphSchemaEntry,
} from "@powerhousedao/reactor-api";
import { createHash } from "node:crypto";
import { sql, type Expression, type SqlBool } from "kysely";
import { ph } from "document-model";
import {
  ACTIVITY_TYPE_FAMILIES,
  ACTIVITY_TYPE_PREFIXES,
  familyOfType,
} from "../../packages/activity/src/index.js";
import { forecast } from "../../packages/planning/src/forecast.js";
import { cycleState, utcDay } from "../../packages/planning/src/cycles.js";
import { serverToday } from "../../processors/shared/index.js";
import { invalid, limit, notFound } from "./errors.js";
import type { TicketLandiaSubgraph } from "./index.js";
import {
  matchingTickets,
  readable,
  ticketGroups,
  type IndexReader,
  type Scope,
  type TicketQueryInput,
} from "./reads.js";
import {
  ActivityFamily,
  ActivityPage,
  BreakdownBar,
  BreakdownBy,
  Burnup,
  BurnupSource,
  Measure,
  MeasuredValue,
  PulseColumn,
  PulseUnit,
  PulseWho,
  StatusStretch,
  ThroughputWeek,
  WidgetQuery,
} from "./schema.js";

type WidgetQueryArgs = {
  workspaceId: string;
  projectId?: string | null;
  filters?: unknown;
  today: string;
  timeZone: string;
};
type MeasureName = "COUNT" | "POINTS";

const DAY_MS = 86_400_000;
const MAX_BARS = 100;
const CHUNK = 5_000;
const WEEK_PACK = 13;

const ms = (value: unknown) => new Date(value as string | Date).getTime();
const iso = (value: unknown) => new Date(value as string | Date).toISOString();
const dayNumber = (day: string) => Math.floor(Date.parse(day) / DAY_MS);
const dayText = (number: number) =>
  new Date(number * DAY_MS).toISOString().slice(0, 10);

function chunks<T>(values: T[], size = CHUNK): T[][] {
  const result: T[][] = [];
  for (let index = 0; index < values.length; index += size)
    result.push(values.slice(index, index + size));
  return result;
}

function ticketQuery(
  query: WidgetQueryArgs,
  includeArchived = false,
): TicketQueryInput {
  return {
    workspaceId: query.workspaceId,
    projectId: query.projectId ?? null,
    filters: query.filters ? [query.filters] : [],
    includeArchived,
    ordering: { field: "CREATED", direction: "ASC" },
    today: query.today,
    timeZone: query.timeZone,
  };
}

async function estimatesOn(
  db: IndexReader,
  scope: Scope,
  projectIds: string[] | null,
) {
  let query = db
    .selectFrom("projects")
    .select("features")
    .where("workspace_id", "=", scope.workspaceId)
    .where(readable(scope, "projects", "id"));
  if (projectIds) query = query.where("id", "in", projectIds);
  const rows = await query.execute();
  return rows.some((row) => {
    const features: unknown =
      typeof row.features === "string"
        ? (JSON.parse(row.features) as unknown)
        : row.features;
    return Boolean((features as Record<string, boolean> | null)?.estimates);
  });
}

async function effectiveMeasure(
  db: IndexReader,
  scope: Scope,
  measure: MeasureName,
  projectIds: string[] | null,
): Promise<MeasureName> {
  if (measure === "COUNT") return "COUNT";
  return (await estimatesOn(db, scope, projectIds)) ? "POINTS" : "COUNT";
}

// ---- ticketCount, ticketBreakdown ----

export async function ticketCount(
  db: IndexReader,
  scope: Scope,
  args: { query: WidgetQueryArgs; measure: MeasureName },
) {
  const groups = await ticketGroups(
    db,
    scope,
    { ...ticketQuery(args.query), group: "NONE", subGroup: "NONE" },
    0,
  );
  const measure = await effectiveMeasure(
    db,
    scope,
    args.measure,
    args.query.projectId ? [args.query.projectId] : null,
  );
  const group = groups[0];
  const count = Number(group?.count ?? 0);
  return {
    value: measure === "POINTS" ? Number(group?.estimateSum ?? 0) : count,
    measure,
  };
}

type Bar = { key: string; label: string; color: string | null; value: number };

const CATEGORIES = ["BACKLOG", "UNSTARTED", "STARTED", "COMPLETED", "CANCELED"];
const CATEGORY_LABELS: Record<string, string> = {
  BACKLOG: "Backlog",
  UNSTARTED: "Unstarted",
  STARTED: "Started",
  COMPLETED: "Completed",
  CANCELED: "Canceled",
};
const PRIORITIES = ["URGENT", "HIGH", "MEDIUM", "LOW", "NONE"];
const PRIORITY_LABELS: Record<string, string> = {
  URGENT: "Urgent",
  HIGH: "High",
  MEDIUM: "Medium",
  LOW: "Low",
  NONE: "No priority",
};

/** At most 100 bars: the largest kept, the rest summed under `other`. */
function capBars(bars: Bar[]): Bar[] {
  if (bars.length <= MAX_BARS) return bars;
  const sorted = [...bars].sort((a, b) => b.value - a.value);
  const rest = sorted.slice(MAX_BARS - 1);
  return [
    ...sorted.slice(0, MAX_BARS - 1),
    {
      key: "other",
      label: "Other",
      color: null,
      value: rest.reduce((sum, bar) => sum + bar.value, 0),
    },
  ];
}

const largestFirst = (bars: Bar[]) =>
  [...bars].sort((a, b) => b.value - a.value || a.label.localeCompare(b.label));

export async function ticketBreakdown(
  db: IndexReader,
  scope: Scope,
  args: { query: WidgetQueryArgs; by: string; measure: MeasureName },
): Promise<Bar[]> {
  const { query, by } = args;
  if (by === "PROJECT" && query.projectId)
    return invalid("by", "PROJECT is offered only in the workspace.");
  const measure = await effectiveMeasure(
    db,
    scope,
    args.measure,
    query.projectId ? [query.projectId] : null,
  );
  const amount = (count: number, estimate: number | null) =>
    measure === "POINTS" ? Number(estimate ?? 0) : count;

  if (by === "LABEL")
    return capBars(await labelBars(db, scope, query, measure));

  const groups = await ticketGroups(
    db,
    scope,
    { ...ticketQuery(query), group: by, subGroup: "NONE" },
    0,
  );
  const value = (group: (typeof groups)[number]) =>
    amount(group.count as number, group.estimateSum as number | null);

  if (by === "STATUS" && query.projectId) {
    const statuses = await db
      .selectFrom("statuses")
      .select(["id", "name", "color", "category", "position"])
      .where("project_id", "=", query.projectId)
      .where(readable(scope, "statuses", "project_id"))
      .execute();
    const rank = (category: string) => CATEGORIES.indexOf(category);
    const counted = new Map(
      groups.map((group) => [group.key as string, value(group)]),
    );
    return capBars(
      statuses
        .sort(
          (a, b) =>
            rank(a.category) - rank(b.category) || a.position - b.position,
        )
        .map((status) => ({
          key: status.id,
          label: status.name,
          color: status.color,
          value: counted.get(`status:${status.id}`) ?? 0,
        })),
    );
  }

  if (by === "STATUS") {
    const totals = new Map<string, number>();
    for (const group of groups) {
      const category = (group.key as string).split(":")[1] ?? "none";
      totals.set(category, (totals.get(category) ?? 0) + value(group));
    }
    return CATEGORIES.filter((category) => totals.has(category)).map(
      (category) => ({
        key: category,
        label: CATEGORY_LABELS[category],
        color: null,
        value: totals.get(category)!,
      }),
    );
  }

  if (by === "PRIORITY") {
    const counted = new Map(
      groups.map((group) => [
        (group.key as string).slice("priority:".length),
        value(group),
      ]),
    );
    return PRIORITIES.filter((priority) => counted.has(priority)).map(
      (priority) => ({
        key: priority,
        label: PRIORITY_LABELS[priority],
        color: null,
        value: counted.get(priority)!,
      }),
    );
  }

  if (by === "PROJECT") {
    const projects = await db
      .selectFrom("projects")
      .select(["id", "name"])
      .where("workspace_id", "=", scope.workspaceId)
      .where(readable(scope, "projects", "id"))
      .execute();
    const names = new Map(
      projects.map((project) => [project.id, project.name]),
    );
    return capBars(
      largestFirst(
        groups.map((group) => {
          const id = (group.key as string).slice("project:".length);
          return {
            key: id,
            label: names.get(id) ?? id,
            color: null,
            value: value(group),
          };
        }),
      ),
    );
  }

  const members = await db
    .selectFrom("members")
    .select(["address", "display_name", "handle"])
    .where("workspace_id", "=", scope.workspaceId)
    .execute();
  const names = new Map(
    members.map((member) => [
      member.address,
      member.display_name ?? member.handle,
    ]),
  );
  return capBars(
    largestFirst(
      groups.map((group) => {
        const key = (group.key as string).slice("assignee:".length);
        if (key === "none")
          return { key, label: "Unassigned", color: null, value: value(group) };
        const login = key.startsWith("gh:") ? key.slice(3) : null;
        return {
          key,
          label: login ?? names.get(key) ?? key,
          color: null,
          value: value(group),
        };
      }),
    ),
  );
}

async function labelBars(
  db: IndexReader,
  scope: Scope,
  query: WidgetQueryArgs,
  measure: MeasureName,
): Promise<Bar[]> {
  const rows = await matchingTickets(db, scope, ticketQuery(query));
  const labelsOf = new Map<string, string[]>();
  for (const ids of chunks(rows.map((row) => row.id)))
    for (const link of await db
      .selectFrom("ticket_labels")
      .select(["ticket_id", "label_id"])
      .where("ticket_id", "in", ids)
      .execute())
      labelsOf.set(link.ticket_id, [
        ...(labelsOf.get(link.ticket_id) ?? []),
        link.label_id,
      ]);
  const labels = await db
    .selectFrom("labels")
    .select(["id", "name", "color"])
    .where(readable(scope, "labels", "project_id"))
    .execute();
  const byId = new Map(labels.map((label) => [label.id, label]));
  const bars = new Map<string, Bar>();
  const add = (
    key: string,
    label: string,
    color: string | null,
    by: number,
  ) => {
    const bar = bars.get(key);
    if (bar) bar.value += by;
    else bars.set(key, { key, label, color, value: by });
  };
  for (const row of rows) {
    const by = measure === "POINTS" ? Number(row.estimate ?? 0) : 1;
    const ids = labelsOf.get(row.id) ?? [];
    if (ids.length === 0) add("none", "No label", null, by);
    for (const id of ids) {
      const label = byId.get(id);
      const name = label?.name ?? id;
      add(`label:${name.toLowerCase()}`, name, label?.color ?? null, by);
    }
  }
  return largestFirst([...bars.values()]);
}

// ---- throughput ----

const mondayOf = (day: string) => {
  const number = dayNumber(day);
  return dayText(number - ((new Date(number * DAY_MS).getUTCDay() + 6) % 7));
};

/**
 * The moment a ticket completed: the start of the unbroken run of
 * `COMPLETED` stretches it is still in (11 "Widget catalog"), or null when it
 * is not completed now.
 */
export function completionMoment(
  stretches: { category: string; entered_at: unknown }[],
): number | null {
  let start: number | null = null;
  for (let index = stretches.length - 1; index >= 0; index -= 1) {
    const stretch = stretches[index];
    if (stretch.category !== "COMPLETED") break;
    start = ms(stretch.entered_at);
  }
  return start;
}

async function stretchesOf(db: IndexReader, ticketIds: string[]) {
  const rows = [];
  for (const ids of chunks(ticketIds))
    rows.push(
      ...(await db
        .selectFrom("status_history")
        .select(["ticket_id", "status_id", "category", "entered_at", "left_at"])
        .where("ticket_id", "in", ids)
        .orderBy("entered_at")
        .execute()),
    );
  return rows;
}

export async function throughput(
  db: IndexReader,
  scope: Scope,
  args: { query: WidgetQueryArgs; weeks: number },
  today: string,
) {
  if (args.weeks < 4 || args.weeks > 52)
    invalid("weeks", "weeks is between 4 and 52.");
  const lastWeek = dayNumber(mondayOf(today));
  const firstWeek = lastWeek - 7 * (args.weeks - 1);
  const rows = await matchingTickets(db, scope, ticketQuery(args.query, true));
  const created = new Array<number>(args.weeks).fill(0);
  const completed = new Array<number>(args.weeks).fill(0);
  const week = (moment: number) =>
    Math.floor((Math.floor(moment / DAY_MS) - firstWeek) / 7);
  const bump = (counts: number[], moment: number) => {
    const index = week(moment);
    if (index >= 0 && index < args.weeks) counts[index] += 1;
  };
  for (const row of rows) bump(created, ms(row.created_at));
  const history = new Map<
    string,
    { category: string; entered_at: unknown }[]
  >();
  for (const stretch of await stretchesOf(
    db,
    rows.map((row) => row.id),
  ))
    history.set(stretch.ticket_id, [
      ...(history.get(stretch.ticket_id) ?? []),
      stretch,
    ]);
  for (const stretches of history.values()) {
    const moment = completionMoment(stretches);
    if (moment !== null) bump(completed, moment);
  }
  return Array.from({ length: args.weeks }, (_, index) => ({
    weekStart: dayText(firstWeek + 7 * index),
    created: created[index],
    completed: completed[index],
  }));
}

// ---- pulse and activityFeed ----

function checkZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone });
  } catch {
    invalid("timeZone", "timeZone isn't a time zone name.");
  }
}

/** The instant a calendar day starts in `timeZone`. */
function zonedStart(day: string, timeZone: string): Date {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const offsetAt = (instant: number) => {
    const values = Object.fromEntries(
      parts.formatToParts(instant).map((part) => [part.type, part.value]),
    );
    const local = Date.UTC(
      Number(values.year),
      Number(values.month) - 1,
      Number(values.day),
      Number(values.hour),
      Number(values.minute),
      Number(values.second),
    );
    return local - instant;
  };
  const guess = Date.parse(`${day}T00:00:00.000Z`);
  const first = guess - offsetAt(guess);
  return new Date(guess - offsetAt(first));
}

/** The ids of the tickets a widget's filters match, or null when it has none. */
async function filteredIds(
  db: IndexReader,
  scope: Scope,
  query: WidgetQueryArgs,
): Promise<string[] | null> {
  const filters = query.filters as Record<string, unknown> | null | undefined;
  const conditions = filters?.conditions;
  if (!Array.isArray(conditions) || conditions.length === 0) return null;
  const rows = await matchingTickets(db, scope, ticketQuery(query, true));
  return rows.map((row) => row.id);
}

function activityBase(db: IndexReader, scope: Scope, query: WidgetQueryArgs) {
  let activity = db
    .selectFrom("activity")
    .innerJoin("tickets", "tickets.id", "activity.ticket_id")
    .innerJoin("projects", "projects.id", "tickets.project_id")
    .where("projects.workspace_id", "=", scope.workspaceId)
    .where(readable(scope, "tickets", "id"));
  if (query.projectId)
    activity = activity.where("tickets.project_id", "=", query.projectId);
  return activity;
}

export async function pulse(
  db: IndexReader,
  scope: Scope,
  args: {
    query: WidgetQueryArgs;
    unit: string;
    columns: number;
    who: string;
  },
) {
  const { query, unit, columns } = args;
  if (columns < 1 || columns > 60)
    invalid("columns", "columns is between 1 and 60.");
  checkZone(query.timeZone);
  const today = dayNumber(query.today);
  const monday = dayNumber(mondayOf(query.today));
  const hourly = unit === "HOUR";

  const starts = Array.from({ length: columns }, (_, index) => {
    const back = columns - 1 - index;
    if (unit === "HOUR") return today - back;
    if (unit === "DAY") return monday - 7 * back;
    return monday - 7 * (WEEK_PACK - 1) - 7 * WEEK_PACK * back;
  });
  const from = zonedStart(dayText(starts[0]), query.timeZone);
  const ids = await filteredIds(db, scope, query);
  const counts = new Map<string, number>();
  if (ids === null || ids.length > 0) {
    const bucket = hourly
      ? sql<string>`to_char(date_trunc('hour', activity.at at time zone ${query.timeZone}), 'YYYY-MM-DD"T"HH24')`
      : sql<string>`to_char(date_trunc('day', activity.at at time zone ${query.timeZone}), 'YYYY-MM-DD')`;
    for (const part of ids ? chunks(ids) : [null]) {
      let rows = activityBase(db, scope, query)
        .select([bucket.as("bucket"), sql<number>`count(*)`.as("n")])
        .where("activity.at", ">=", from)
        .groupBy(sql`1`);
      if (args.who === "ME")
        rows = rows.where("activity.actor_address", "=", scope.viewer);
      if (part) rows = rows.where("activity.ticket_id", "in", part);
      for (const row of await rows.execute())
        counts.set(row.bucket, (counts.get(row.bucket) ?? 0) + Number(row.n));
    }
  }
  const dayCount = (number: number) => counts.get(dayText(number)) ?? 0;
  return starts.map((start) => ({
    start: zonedStart(dayText(start), query.timeZone).toISOString(),
    cells: hourly
      ? Array.from(
          { length: 24 },
          (_, hour) =>
            counts.get(`${dayText(start)}T${String(hour).padStart(2, "0")}`) ??
            0,
        )
      : unit === "DAY"
        ? Array.from({ length: 7 }, (_, offset) => dayCount(start + offset))
        : Array.from({ length: WEEK_PACK }, (_, week) =>
            Array.from({ length: 7 }, (_, offset) =>
              dayCount(start + 7 * week + offset),
            ).reduce((sum, n) => sum + n, 0),
          ),
  }));
}

const likePrefix = (prefix: string) => `${prefix.replaceAll("_", "\\_")}%`;
const typeLike = (prefix: string, negate: boolean) =>
  sql<SqlBool>`activity.type ${sql.raw(negate ? "not like" : "like")} ${likePrefix(prefix)}`;
const typeIn = (types: string[], negate: boolean) =>
  sql<SqlBool>`activity.type ${sql.raw(negate ? "not in" : "in")} (${sql.join(types)})`;

/** The rows of one activity family, from the static type list of `packages/activity`. */
function familyCondition(family: string): Expression<SqlBool> {
  if (family === "FIELDS")
    return sql<SqlBool>`(${sql.join(
      [
        typeIn(Object.keys(ACTIVITY_TYPE_FAMILIES), true),
        ...ACTIVITY_TYPE_PREFIXES.map(([prefix]) => typeLike(prefix, true)),
      ],
      sql` and `,
    )})`;
  const exact = Object.keys(ACTIVITY_TYPE_FAMILIES).filter(
    (type) => ACTIVITY_TYPE_FAMILIES[type] === family,
  );
  const parts = [
    ...(exact.length ? [typeIn(exact, false)] : []),
    ...ACTIVITY_TYPE_PREFIXES.filter(([, of]) => of === family).map(
      ([prefix]) => typeLike(prefix, false),
    ),
  ];
  return parts.length
    ? sql<SqlBool>`(${sql.join(parts, sql` or `)})`
    : sql<SqlBool>`false`;
}

function readActivityCursor(after: string, hash: string) {
  let value: { h?: unknown; at?: unknown; id?: unknown };
  try {
    value = JSON.parse(
      Buffer.from(after, "base64url").toString(),
    ) as typeof value;
  } catch {
    return invalid("after", "The cursor isn't valid.");
  }
  if (
    typeof value?.at !== "string" ||
    typeof value.id !== "string" ||
    Number.isNaN(Date.parse(value.at))
  )
    return invalid("after", "The cursor isn't valid.");
  if (value.h !== hash)
    return invalid("after", "The cursor comes from other arguments.");
  return { at: new Date(value.at), id: value.id };
}

export async function activityFeed(
  db: IndexReader,
  scope: Scope,
  args: {
    query: WidgetQueryArgs;
    ticketId?: string | null;
    actor?: string | null;
    families?: string[] | null;
    first: number;
    after?: string | null;
  },
) {
  limit("first", args.first, 100);
  let rows = activityBase(db, scope, args.query)
    .leftJoin("plans", "plans.id", "activity.plan_id")
    .select([
      "activity.id",
      "activity.ticket_id",
      "activity.plan_id",
      "activity.operation_id",
      "activity.type",
      "activity.actor_kind",
      "activity.actor_address",
      "activity.agent_id",
      "activity.actor_label",
      "activity.agent_call_id",
      "activity.at",
      "activity.summary",
      "tickets.key as ticket_key",
      "tickets.title as ticket_title",
      "plans.number as plan_number",
    ])
    .orderBy("activity.at", "desc")
    .orderBy("activity.id", "desc");
  if (args.ticketId)
    rows = rows.where("activity.ticket_id", "=", args.ticketId);
  if (args.actor)
    rows = rows.where("activity.actor_address", "=", args.actor.toLowerCase());
  if (args.families?.length) {
    rows = rows.where(
      sql<SqlBool>`(${sql.join(args.families.map(familyCondition), sql` or `)})`,
    );
  }
  const ids = await filteredIds(db, scope, args.query);
  if (ids) {
    if (ids.length === 0) return { rows: [], endCursor: null, hasMore: false };
  }
  const hash = createHash("sha256")
    .update(
      JSON.stringify({
        query: args.query,
        ticketId: args.ticketId,
        actor: args.actor,
        families: args.families,
      }),
    )
    .digest("base64url")
    .slice(0, 16);
  if (args.after) {
    const cursor = readActivityCursor(args.after, hash);
    rows = rows.where((eb) =>
      eb.or([
        eb("activity.at", "<", cursor.at),
        eb.and([
          eb("activity.at", "=", cursor.at),
          eb("activity.id", "<", cursor.id),
        ]),
      ]),
    );
  }
  const parts: Awaited<ReturnType<typeof rows.execute>>[] = [];
  for (const part of ids ? chunks(ids) : [null])
    parts.push(
      await (part ? rows.where("activity.ticket_id", "in", part) : rows)
        .limit(args.first + 1)
        .execute(),
    );
  const found = parts
    .flat()
    .sort(
      (a, b) =>
        new Date(b.at).getTime() - new Date(a.at).getTime() ||
        (a.id < b.id ? 1 : a.id > b.id ? -1 : 0),
    )
    .slice(0, args.first + 1);
  const page = found.slice(0, args.first);
  const last = page.at(-1);
  return {
    rows: page.map((row) => ({
      id: row.id,
      ticketId: row.ticket_id,
      ticketKey: row.ticket_key,
      ticketTitle: row.ticket_title,
      planId: row.plan_id,
      planNumber: row.plan_number,
      operationId: row.operation_id,
      type: row.type,
      family: familyOfType(row.type),
      actor: {
        kind: row.actor_kind,
        address: row.actor_address,
        agentId: row.agent_id,
        label: row.actor_label,
      },
      agentCallId: row.agent_call_id,
      at: row.at,
      summary: (typeof row.summary === "string"
        ? JSON.parse(row.summary)
        : row.summary) as Record<string, unknown>,
    })),
    endCursor: last
      ? Buffer.from(
          JSON.stringify({ h: hash, at: iso(last.at), id: last.id }),
        ).toString("base64url")
      : null,
    hasMore: found.length > args.first,
  };
}

// ---- statusHistory ----

export async function statusHistory(
  db: IndexReader,
  scope: Scope,
  args: { ticketId: string },
) {
  const ticket = await db
    .selectFrom("tickets")
    .select("id")
    .where("id", "=", args.ticketId)
    .where(readable(scope, "tickets", "id"))
    .executeTakeFirst();
  if (!ticket) return notFound("ticket");
  const rows = await db
    .selectFrom("status_history")
    .select(["status_id", "category", "entered_at", "left_at"])
    .where("ticket_id", "=", args.ticketId)
    .orderBy("entered_at")
    .execute();
  return rows.map((row) => ({
    statusId: row.status_id,
    category: row.category,
    enteredAt: iso(row.entered_at),
    leftAt: row.left_at ? iso(row.left_at) : null,
  }));
}

// ---- burnup ----

type Stretch = { entered: number; left: number | null };
const covers = (stretch: Stretch, end: number) =>
  stretch.entered < end && (stretch.left === null || stretch.left >= end);

export async function burnup(
  db: IndexReader,
  scope: Scope,
  args: {
    query: WidgetQueryArgs;
    source: {
      kind: string;
      cycleId?: string | null;
      initiativeId?: string | null;
    };
    measure: MeasureName;
    days: number;
    forecastWeeks: number;
  },
  today: string,
) {
  const { query, source } = args;
  if (args.days < 30 || args.days > 365)
    invalid("days", "days is between 30 and 365.");
  if (args.forecastWeeks < 1 || args.forecastWeeks > 8)
    invalid("forecastWeeks", "forecastWeeks is between 1 and 8.");

  const empty = (measure: MeasureName) => ({
    measure,
    days: [],
    unestimated: 0,
    endDate: null,
    forecast: null,
    noForecast: null,
  });

  let start: string;
  let end: string | null = null;
  let last = today;
  let finished = false;
  let membership: Map<string, Stretch[]> | null = null;
  let projectIds: string[] | null = query.projectId ? [query.projectId] : null;
  let tickets: {
    id: string;
    estimate: number | null;
    created_at: unknown;
    archived_at: unknown;
  }[] = [];
  const ticketColumns = [
    "tickets.id",
    "tickets.estimate",
    "tickets.created_at",
    "tickets.archived_at",
  ] as const;
  const scoped = () =>
    db
      .selectFrom("tickets")
      .innerJoin("projects", "projects.id", "tickets.project_id")
      .where("projects.workspace_id", "=", scope.workspaceId)
      .where(readable(scope, "tickets", "id"))
      .select(ticketColumns);

  if (source.kind === "CYCLE" || source.kind === "ACTIVE_CYCLE") {
    let cycleQuery = db
      .selectFrom("cycles")
      .selectAll()
      .where(readable(scope, "cycles", "project_id"));
    if (source.kind === "CYCLE") {
      if (!source.cycleId) invalid("source", "CYCLE needs a cycleId.");
      cycleQuery = cycleQuery.where("id", "=", source.cycleId!);
    } else {
      if (!query.projectId)
        invalid("source", "ACTIVE_CYCLE needs a project dashboard.");
      cycleQuery = cycleQuery
        .where("project_id", "=", query.projectId!)
        .where("completed_at", "is", null)
        .where("start_date", "<=", today)
        .where("end_date", ">=", today);
    }
    const cycle = await cycleQuery.executeTakeFirst();
    if (!cycle) {
      if (source.kind === "CYCLE") return notFound("cycle");
      return empty(await effectiveMeasure(db, scope, args.measure, projectIds));
    }
    projectIds = [cycle.project_id];
    start = cycle.start_date;
    end = cycle.end_date;
    const completedAt = cycle.completed_at ? iso(cycle.completed_at) : null;
    finished =
      cycleState({ startDate: start, endDate: end, completedAt }, today) ===
      "COMPLETED";
    last = completedAt ? utcDay(completedAt) : end < today ? end : today;
    const stretches = await db
      .selectFrom("ticket_cycles")
      .select(["ticket_id", "entered_at", "left_at"])
      .where("cycle_id", "=", cycle.id)
      .execute();
    membership = new Map();
    for (const row of stretches)
      membership.set(row.ticket_id, [
        ...(membership.get(row.ticket_id) ?? []),
        {
          entered: ms(row.entered_at),
          left: row.left_at ? ms(row.left_at) : null,
        },
      ]);
    for (const ids of chunks([...membership.keys()]))
      tickets.push(
        ...(await scoped().where("tickets.id", "in", ids).execute()),
      );
  } else if (source.kind === "INITIATIVE") {
    if (!source.initiativeId)
      invalid("source", "INITIATIVE needs an initiativeId.");
    const initiative = await db
      .selectFrom("initiatives")
      .selectAll()
      .where("id", "=", source.initiativeId!)
      .where("workspace_id", "=", scope.workspaceId)
      .where(readable(scope, "initiatives", "id"))
      .executeTakeFirst();
    if (!initiative) return notFound("initiative");
    start = initiative.start_date ?? utcDay(iso(initiative.created_at));
    end = initiative.target_date;
    tickets = await scoped()
      .where("tickets.initiative_id", "=", initiative.id)
      .execute();
  } else {
    start = dayText(dayNumber(today) - (args.days - 1));
    let rows = scoped();
    if (query.projectId)
      rows = rows.where("tickets.project_id", "=", query.projectId);
    tickets = await rows.execute();
  }

  const measure = await effectiveMeasure(db, scope, args.measure, projectIds);
  if (dayNumber(last) - dayNumber(start) > 365)
    start = dayText(dayNumber(last) - 365);
  if (last < start) return empty(measure);

  const history = new Map<string, (Stretch & { category: string })[]>();
  for (const stretch of await stretchesOf(
    db,
    tickets.map((ticket) => ticket.id),
  ))
    history.set(stretch.ticket_id, [
      ...(history.get(stretch.ticket_id) ?? []),
      {
        category: stretch.category,
        entered: ms(stretch.entered_at),
        left: stretch.left_at ? ms(stretch.left_at) : null,
      },
    ]);

  const weight = (ticket: (typeof tickets)[number]) =>
    measure === "POINTS" ? Number(ticket.estimate ?? 0) : 1;
  /** What counts toward a day's scope: its category, or null when it doesn't. */
  const countedCategory = (
    ticket: (typeof tickets)[number],
    dayEnd: number,
  ): string | null => {
    const member = membership
      ? (membership.get(ticket.id) ?? []).some((stretch) =>
          covers(stretch, dayEnd),
        )
      : ms(ticket.created_at) < dayEnd;
    if (!member) return null;
    const category = (history.get(ticket.id) ?? []).find((stretch) =>
      covers(stretch, dayEnd),
    )?.category;
    if (!category || category === "CANCELED") return null;
    if (
      ticket.archived_at &&
      ms(ticket.archived_at) < dayEnd &&
      category !== "COMPLETED"
    )
      return null;
    return category;
  };
  const rowOf = (day: number) => {
    const dayEnd = (day + 1) * DAY_MS;
    const row = { date: dayText(day), scope: 0, started: 0, completed: 0 };
    for (const ticket of tickets) {
      const category = countedCategory(ticket, dayEnd);
      if (!category) continue;
      const by = weight(ticket);
      row.scope += by;
      if (category === "STARTED" || category === "COMPLETED") row.started += by;
      if (category === "COMPLETED") row.completed += by;
    }
    return row;
  };
  const series: ReturnType<typeof rowOf>[] = [];
  for (let day = dayNumber(start); day <= dayNumber(last); day += 1)
    series.push(rowOf(day));

  const finalEnd = (dayNumber(last) + 1) * DAY_MS;
  const unestimated =
    measure === "POINTS"
      ? tickets.filter(
          (ticket) =>
            ticket.estimate == null && countedCategory(ticket, finalEnd),
        ).length
      : 0;

  let projection = null;
  let noForecast: string | null = null;
  if (!finished) {
    const before = rowOf(dayNumber(start) - 1);
    const result = forecast(
      series.map((row) => ({ day: row.date, ...row })),
      {
        start,
        today: last,
        weeks: args.forecastWeeks,
        baseline: before.scope > 0 ? before : null,
      },
    );
    if (result.none) noForecast = result.none;
    else
      projection = {
        velocity: result.velocity,
        growth: result.growth,
        projected: result.projected,
        optimistic: result.optimistic,
        pessimistic: result.pessimistic,
      };
  }
  return {
    measure,
    days: series,
    unestimated,
    endDate: end,
    forecast: projection,
    noForecast,
  };
}

const required = { required: true } as const;

export function widgetEntries(
  schema: SchemaBuilder<TicketLandiaSubgraph>,
): SubgraphSchemaEntry<TicketLandiaSubgraph>[] {
  const query = ph.ref(WidgetQuery, required);
  const measure = ph.ref(Measure, { required: true, defaultValue: "COUNT" });
  return [
    schema.query("burnup", {
      args: {
        query,
        source: ph.ref(BurnupSource, required),
        measure,
        days: ph.Int({ required: true, defaultValue: 90 }),
        forecastWeeks: ph.Int({ required: true, defaultValue: 4 }),
      },
      type: ph.ref(Burnup, required),
      resolve: async ({ args, request, subgraph }) =>
        burnup(
          subgraph.index(),
          await subgraph.scope(request, args.query.workspaceId),
          args as never,
          serverToday(),
        ) as never,
    }),
    schema.query("ticketCount", {
      args: { query, measure },
      type: ph.ref(MeasuredValue, required),
      resolve: async ({ args, request, subgraph }) =>
        ticketCount(
          subgraph.index(),
          await subgraph.scope(request, args.query.workspaceId),
          args as never,
        ) as never,
    }),
    schema.query("ticketBreakdown", {
      args: { query, by: ph.ref(BreakdownBy, required), measure },
      type: ph.list(ph.ref(BreakdownBar, required), required),
      resolve: async ({ args, request, subgraph }) =>
        ticketBreakdown(
          subgraph.index(),
          await subgraph.scope(request, args.query.workspaceId),
          args as never,
        ) as never,
    }),
    schema.query("throughput", {
      args: { query, weeks: ph.Int({ required: true, defaultValue: 12 }) },
      type: ph.list(ph.ref(ThroughputWeek, required), required),
      resolve: async ({ args, request, subgraph }) =>
        throughput(
          subgraph.index(),
          await subgraph.scope(request, args.query.workspaceId),
          args as never,
          serverToday(),
        ) as never,
    }),
    schema.query("pulse", {
      args: {
        query,
        unit: ph.ref(PulseUnit, required),
        columns: ph.Int(required),
        who: ph.ref(PulseWho, { required: true, defaultValue: "EVERYONE" }),
      },
      type: ph.list(ph.ref(PulseColumn, required), required),
      resolve: async ({ args, request, subgraph }) =>
        pulse(
          subgraph.index(),
          await subgraph.scope(request, args.query.workspaceId),
          args as never,
        ) as never,
    }),
    schema.query("activityFeed", {
      args: {
        query,
        ticketId: ph.PHID(),
        actor: ph.EthereumAddress(),
        families: ph.list(ph.ref(ActivityFamily, required)),
        first: ph.Int({ required: true, defaultValue: 20 }),
        after: ph.String(),
      },
      type: ph.ref(ActivityPage, required),
      resolve: async ({ args, request, subgraph }) =>
        activityFeed(
          subgraph.index(),
          await subgraph.scope(request, args.query.workspaceId),
          args as never,
        ) as never,
    }),
    schema.query("statusHistory", {
      args: { workspaceId: ph.PHID(required), ticketId: ph.PHID(required) },
      type: ph.list(ph.ref(StatusStretch, required), required),
      resolve: async ({ args, request, subgraph }) =>
        statusHistory(
          subgraph.index(),
          await subgraph.scope(request, args.workspaceId),
          args,
        ) as never,
    }),
  ];
}
