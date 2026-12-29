/**
 * The read side of 18 over the `issue-index` tables. Every function takes
 * the caller's `Scope`, built once per resolver, and adds its drive filters
 * to every query, so no row the caller can't read leaves the index.
 */
import {
  compileFilterSet,
  liveCycleId,
  liveAgentId,
  liveInitiativeId,
  excerpt,
  parseSearch,
  readFilterSet,
  type FilterContext,
  type FilterSet,
} from "../../packages/filters/src/index.js";
import {
  readableDocumentsSubquery,
  type ReadableFilter,
} from "@powerhousedao/reactor-api";
import { createHash } from "node:crypto";
import {
  sql,
  type Expression,
  type ExpressionBuilder,
  type Kysely,
  type SqlBool,
} from "kysely";
import { tsQuery, type DB } from "../../processors/issue-index/index.js";
import { consumeSearch } from "../../processors/agent-gateway/index.js";
import { serverToday } from "../../processors/shared/index.js";
import { fail, invalid, limit, notFound } from "./errors.js";

export { tsQuery };

export type IndexReader = Pick<Kysely<DB>, "selectFrom">;

/** What the caller may read in one workspace: its drives, each with the caller's filter. */
export type Scope = {
  workspaceId: string;
  viewer: string;
  drives: { driveId: string; filter: ReadableFilter }[];
};

type IssuesEB = ExpressionBuilder<DB, "issues">;

/** Resolves the caller's scope in a workspace, or NOT_FOUND when they can't read it. */
export async function scopeOf(
  db: IndexReader,
  workspaceId: string,
  viewer: string,
  accessFor: (driveId: string) => Promise<ReadableFilter>,
  primaryDriveId?: string,
): Promise<Scope> {
  const workspace = await db
    .selectFrom("workspaces")
    .select("drive_id")
    .where("id", "=", workspaceId)
    .executeTakeFirst();
  if (
    !workspace ||
    (primaryDriveId !== undefined && workspace.drive_id !== primaryDriveId)
  )
    return notFound("workspace");
  const member = await db
    .selectFrom("members")
    .select("address")
    .where("workspace_id", "=", workspaceId)
    .where("address", "=", viewer)
    .executeTakeFirst();
  if (!member) return notFound("workspace");
  const restricted = primaryDriveId
    ? []
    : await db
        .selectFrom("projects")
        .select("drive_id")
        .distinct()
        .where("workspace_id", "=", workspaceId)
        .where("drive_id", "!=", workspace.drive_id)
        .execute();
  const drives: Scope["drives"] = [];
  for (const driveId of [
    workspace.drive_id,
    ...restricted.map((r) => r.drive_id),
  ]) {
    const filter = await accessFor(driveId);
    if (filter.kind !== "none") drives.push({ driveId, filter });
  }
  if (!drives.some((drive) => drive.driveId === workspace.drive_id))
    return notFound("workspace");
  return { workspaceId, viewer, drives };
}

/** Rows of `table` the scope reads: in one of its drives, and listed by that drive's filter. */
export function readable(scope: Scope, table: string, idColumn: string) {
  const ref = (column: string) => sql.ref(`${table}.${column}`);
  return sql<SqlBool>`(${sql.join(
    scope.drives.map(({ driveId, filter }) =>
      filter.kind === "ids"
        ? sql`(${ref("drive_id")} = ${driveId} and ${ref(idColumn)} in ${readableDocumentsSubquery(filter)})`
        : sql`${ref("drive_id")} = ${driveId}`,
    ),
    sql` or `,
  )})`;
}

// ---- Rows ----

export type IssueRow = Record<string, unknown> & {
  id: string;
  parentId: string | null;
};

/** The index rows `scope` may read, with the agent as it reads at `now`. */
function rowQuery(db: IndexReader, scope: Scope, now = new Date()) {
  return db
    .selectFrom("issues")
    .innerJoin("projects", "projects.id", "issues.project_id")
    .leftJoin("statuses as row_status", (join) =>
      join
        .onRef("row_status.project_id", "=", "issues.project_id")
        .onRef("row_status.id", "=", "issues.status_id"),
    )
    .leftJoin("issue_assignees as first_assignee", (join) =>
      join
        .onRef("first_assignee.issue_id", "=", "issues.id")
        .on("first_assignee.position", "=", 0),
    )
    .where("projects.workspace_id", "=", scope.workspaceId)
    .where(readable(scope, "issues", "id"))
    .select((eb) => [
      "issues.id",
      "issues.project_id",
      "issues.number",
      "issues.key",
      "issues.title",
      "issues.status_id",
      "issues.status_category",
      "issues.priority",
      "issues.sort_key",
      // An agent with no report for 30 minutes reads as none (05 "Agent sessions").
      liveAgentId(now).as("agent_id"),
      "issues.agent_updated_at",
      "issues.estimate",
      "issues.start_date",
      "issues.due_date",
      "issues.cycle_id",
      "issues.initiative_id",
      "issues.parent_id",
      "issues.source",
      "issues.github_repo",
      "issues.github_number",
      "issues.github_state",
      "issues.has_conflict",
      "issues.plan_count",
      "issues.open_plan_comment_count",
      "issues.comment_count",
      "issues.created_at",
      "issues.created_by",
      "issues.created_by_kind",
      "issues.updated_at",
      "issues.archived_at",
      "issues.head_operation_index",
      eb
        .selectFrom("issue_assignees")
        .select(
          sql<string>`coalesce(json_agg(json_build_object('address', issue_assignees.address, 'githubLogin', issue_assignees.github_login) order by issue_assignees.position), '[]'::json)`.as(
            "agg",
          ),
        )
        .whereRef("issue_assignees.issue_id", "=", "issues.id")
        .as("assignees"),
      eb
        .selectFrom("issue_labels")
        .select(
          sql<string>`coalesce(json_agg(issue_labels.label_id), '[]'::json)`.as(
            "agg",
          ),
        )
        .whereRef("issue_labels.issue_id", "=", "issues.id")
        .as("label_ids"),
      eb
        .selectFrom("issue_links")
        .select(
          sql<string>`coalesce(json_agg(issue_links.state), '[]'::json)`.as(
            "agg",
          ),
        )
        .whereRef("issue_links.issue_id", "=", "issues.id")
        .where("issue_links.kind", "=", "PULL_REQUEST")
        .where("issue_links.state", "is not", null)
        .as("pr_states"),
      eb
        .selectFrom("issues as child")
        .select(sql<number>`count(*)`.as("n"))
        .whereRef("child.parent_id", "=", "issues.id")
        .where(readable(scope, "child", "id"))
        .where("child.status_category", "!=", "CANCELED")
        .as("child_count"),
      eb
        .selectFrom("issues as child")
        .select(sql<number>`count(*)`.as("n"))
        .whereRef("child.parent_id", "=", "issues.id")
        .where(readable(scope, "child", "id"))
        .where("child.status_category", "=", "COMPLETED")
        .as("child_done_count"),
      eb
        .selectFrom("issue_relations")
        .innerJoin("issues as source", "source.id", "issue_relations.issue_id")
        .innerJoin(
          "issues as target",
          "target.id",
          "issue_relations.target_issue_id",
        )
        .where(readable(scope, "source", "id"))
        .where(readable(scope, "target", "id"))
        .select(sql<number>`count(*)`.as("n"))
        .where((inner) =>
          inner.or([
            inner("issue_relations.issue_id", "=", inner.ref("issues.id")),
            inner(
              "issue_relations.target_issue_id",
              "=",
              inner.ref("issues.id"),
            ),
          ]),
        )
        .as("relation_count"),
      eb
        .exists(
          eb
            .selectFrom("issue_relations as blocking")
            .innerJoin("issues as blocker", "blocker.id", "blocking.issue_id")
            .select(eb.lit(1).as("one"))
            .whereRef("blocking.target_issue_id", "=", "issues.id")
            .where("blocking.kind", "=", "BLOCKS")
            .where(readable(scope, "blocker", "id"))
            .where("blocker.archived_at", "is", null)
            .where("blocker.status_category", "not in", [
              "COMPLETED",
              "CANCELED",
            ]),
        )
        .as("blocked"),
      eb
        .selectFrom("status_history")
        .select("status_history.entered_at")
        .whereRef("status_history.issue_id", "=", "issues.id")
        .where("status_history.left_at", "is", null)
        .limit(1)
        .as("status_entered_at"),
    ]);
}

type RawRow = Awaited<
  ReturnType<ReturnType<typeof rowQuery>["execute"]>
>[number];

const json = <T>(value: unknown, empty: T): T =>
  value == null
    ? empty
    : ((typeof value === "string" ? JSON.parse(value) : value) as T);
const iso = (value: unknown) =>
  value == null ? null : new Date(value as string).toISOString();

function toRow(raw: RawRow): IssueRow {
  return {
    id: raw.id,
    projectId: raw.project_id,
    number: raw.number,
    key: raw.key,
    title: raw.title,
    statusId: raw.status_id,
    statusCategory: raw.status_category,
    priority: raw.priority,
    sortKey: raw.sort_key,
    assignees: json(raw.assignees, []),
    agentId: raw.agent_id,
    agentUpdatedAt: raw.agent_id
      ? iso(raw.agent_updated_at ?? raw.updated_at)
      : null,
    labelIds: json(raw.label_ids, []),
    estimate: raw.estimate,
    startDate: raw.start_date,
    dueDate: raw.due_date,
    cycleId: raw.cycle_id,
    initiativeId: raw.initiative_id,
    parentId: raw.parent_id,
    parentChain: [],
    childCount: Number(raw.child_count ?? 0),
    childDoneCount: Number(raw.child_done_count ?? 0),
    relationCount: Number(raw.relation_count ?? 0),
    blocked: Boolean(raw.blocked),
    source: raw.source,
    githubRepo: raw.github_repo,
    githubNumber: raw.github_number,
    githubState: raw.github_state,
    hasConflict: raw.has_conflict,
    prStates: json(raw.pr_states, []),
    planCount: raw.plan_count,
    readyPlanCount: 0,
    openPlanCommentCount: raw.open_plan_comment_count,
    commentCount: raw.comment_count,
    createdAt: iso(raw.created_at),
    createdBy: raw.created_by,
    createdByKind: raw.created_by_kind,
    updatedAt: iso(raw.updated_at),
    statusEnteredAt: iso(raw.status_entered_at),
    archivedAt: iso(raw.archived_at),
    headOperationIndex: raw.head_operation_index,
  };
}

/** Fills `parentChain` (root first, at most 8) with one query per level. */
async function withParents(db: IndexReader, scope: Scope, rows: IssueRow[]) {
  const chains = new Map<
    string,
    { id: string; key: string | null; title: string }[]
  >();
  let frontier = new Map<string, string[]>();
  for (const row of rows)
    if (row.parentId) frontier.set(row.id, [row.parentId]);
  const known = new Map<
    string,
    { id: string; key: string | null; title: string; parent: string | null }
  >();
  for (let depth = 0; depth < 8 && frontier.size > 0; depth += 1) {
    const wanted = [
      ...new Set([...frontier.values()].map((path) => path.at(-1)!)),
    ].filter((id) => !known.has(id));
    if (wanted.length)
      for (const parent of await db
        .selectFrom("issues")
        .select(["id", "key", "title", "parent_id"])
        .where("id", "in", wanted)
        .where(readable(scope, "issues", "id"))
        .execute())
        known.set(parent.id, {
          id: parent.id,
          key: parent.key,
          title: parent.title,
          parent: parent.parent_id,
        });
    const next = new Map<string, string[]>();
    for (const [id, path] of frontier) {
      const parent = known.get(path.at(-1)!);
      if (!parent) continue;
      chains.set(
        id,
        [...path]
          .map((p) => known.get(p)!)
          .filter(Boolean)
          .map(({ id: pid, key, title }) => ({ id: pid, key, title })),
      );
      if (parent.parent && !path.includes(parent.parent))
        next.set(id, [...path, parent.parent]);
    }
    frontier = next;
  }
  for (const row of rows) {
    row.parentChain = (chains.get(row.id) ?? []).reverse();
    if (row.parentId && !known.has(row.parentId)) row.parentId = null;
  }
  return rows;
}

// ---- Issue queries ----

export type IssueQueryInput = {
  workspaceId: string;
  projectId?: string | null;
  filters?: unknown[];
  search?: string | null;
  includeArchived?: boolean;
  group?: string;
  subGroup?: string;
  ordering: { field: string; direction: "ASC" | "DESC" };
  subIssues?: "ALL" | "TOP_LEVEL";
  dateWindow?: {
    field: "DUE" | "START" | "SPAN";
    from: string;
    to: string;
  } | null;
  today: string;
  timeZone: string;
};

const CATEGORY_RANK = sql<number>`case issues.status_category when 'BACKLOG' then 0 when 'UNSTARTED' then 1 when 'STARTED' then 2 when 'COMPLETED' then 3 else 4 end`;
const PRIORITY_RANK = sql<number>`case issues.priority when 'URGENT' then 0 when 'HIGH' then 1 when 'MEDIUM' then 2 when 'LOW' then 3 else 4 end`;

/**
 * Group key and its order for one issue (06 "Grouping"). `last` and `order`
 * follow from `key`, except where `inCell` is set: it orders the rows of one
 * key as `last` and `order` do.
 */
type GroupColumns = {
  key: Expression<string>;
  last: Expression<number>;
  order: Expression<string>;
  inCell?: Expression<number | null>;
};

function groupColumns(
  field: string,
  scope: "project" | "workspace",
  now: Date,
  readableInitiatives?: Expression<SqlBool>,
): GroupColumns {
  const statusPosition = sql<number>`row_status.position`;
  const statusName = sql<string>`lower(row_status.name)`;
  switch (field) {
    case "STATUS":
      // A project status key is the status id, and its order also reads the
      // issue's category. The workspace key holds the category, so only the
      // no-status rows differ in order.
      return scope === "project"
        ? {
            key: sql<string>`case when ${statusPosition} is null then 'status:none' else 'status:' || issues.status_id end`,
            last: sql<number>`case when ${statusPosition} is null then 1 else 0 end`,
            order: sql<string>`lpad(${CATEGORY_RANK}::text, 2, '0') || lpad(coalesce(${statusPosition}, 0)::text, 6, '0')`,
            inCell: CATEGORY_RANK,
          }
        : {
            key: sql<string>`case when ${statusName} is null then 'status:none' else 'status:' || issues.status_category || ':' || ${statusName} end`,
            last: sql<number>`case when ${statusName} is null then 1 else 0 end`,
            order: sql<string>`lpad(${CATEGORY_RANK}::text, 2, '0') || coalesce(${statusName}, '')`,
            inCell: sql<
              number | null
            >`case when row_status.name is null then ${CATEGORY_RANK} end`,
          };
    case "PROJECT":
      return {
        key: sql<string>`'project:' || issues.project_id`,
        last: sql<number>`0::int`,
        order: sql<string>`lower(projects.name) || issues.project_id`,
      };
    case "PRIORITY":
      return {
        key: sql<string>`'priority:' || issues.priority`,
        last: sql<number>`0::int`,
        order: sql<string>`${PRIORITY_RANK}::text`,
      };
    case "ASSIGNEE":
      return {
        key: sql<string>`case when group_assignee.address is not null then 'assignee:' || group_assignee.address when group_assignee.github_login is not null then 'assignee:gh:' || group_assignee.github_login else 'assignee:none' end`,
        last: sql<number>`case when group_assignee.address is null and group_assignee.github_login is null then 1 else 0 end`,
        order: sql<string>`case when group_assignee.address is not null then '0' || coalesce(lower(coalesce(group_member.display_name, group_member.handle)), group_assignee.address) else '1' || coalesce(group_assignee.github_login, '') end`,
      };
    case "AGENT":
    case "CYCLE":
    case "INITIATIVE": {
      const column =
        field === "CYCLE"
          ? liveCycleId()
          : field === "INITIATIVE"
            ? liveInitiativeId(readableInitiatives)
            : liveAgentId(now);
      const prefix = field.toLowerCase();
      return {
        key: sql<string>`coalesce(${prefix} || ':' || ${column}, ${prefix} || ':none')`,
        last: sql<number>`case when ${column} is null then 1 else 0 end`,
        order: sql<string>`coalesce(${column}, '')`,
      };
    }
    default:
      return {
        key: sql<string>`'all'`,
        last: sql<number>`0::int`,
        order: sql<string>`''::text`,
      };
  }
}

function orderingValue(field: string): {
  value: Expression<unknown>;
  empty: string;
} {
  const text = (expression: Expression<unknown>) => ({
    value: expression,
    empty: "''",
  });
  switch (field) {
    case "MANUAL":
      return text(sql`issues.sort_key`);
    case "KEY":
      return { value: sql`issues.number`, empty: "0" };
    case "TITLE":
      return text(sql`lower(issues.title)`);
    case "STATUS":
      return text(
        sql`lpad(${CATEGORY_RANK}::text, 2, '0') || lpad(coalesce(row_status.position, 0)::text, 6, '0')`,
      );
    case "PRIORITY":
      return { value: PRIORITY_RANK, empty: "0" };
    case "ASSIGNEE":
      return text(
        sql`coalesce(first_assignee.address, first_assignee.github_login)`,
      );
    case "ESTIMATE":
      return { value: sql`issues.estimate`, empty: "0" };
    case "START_DATE":
      return text(sql`issues.start_date`);
    case "DUE_DATE":
      return text(sql`issues.due_date`);
    case "CREATED":
      return { value: sql`issues.created_at`, empty: "'epoch'::timestamptz" };
    default:
      return { value: sql`issues.updated_at`, empty: "'epoch'::timestamptz" };
  }
}

type Prepared = {
  query: IssueQueryInput;
  sets: FilterSet[];
  context: FilterContext;
  group: GroupColumns;
  subGroup: GroupColumns;
  needsAssigneeJoin: boolean;
};

/** Checks an `IssueQuery` against the limits of 18 and reads its filter sets. */
export async function prepare(
  db: IndexReader,
  scope: Scope,
  query: IssueQueryInput,
  cycleToday: string = serverToday(),
): Promise<Prepared> {
  const filters = query.filters ?? [];
  limit("filters", filters.length, 3);
  if (query.search) limit("search", query.search.length, 200);
  const group = query.group ?? "NONE";
  const subGroup = query.subGroup ?? "NONE";
  if (subGroup !== "NONE" && subGroup === group)
    invalid("subGroup", "subGroup can't equal group.");
  const sets = filters.map((value) => {
    const read = readFilterSet(value);
    return read
      ? read.set
      : invalid("filters", "A filter set must be an object.");
  });
  if (query.projectId) {
    const project = await db
      .selectFrom("projects")
      .select("id")
      .where("id", "=", query.projectId)
      .where("workspace_id", "=", scope.workspaceId)
      .where(readable(scope, "projects", "id"))
      .executeTakeFirst();
    if (!project) notFound("project");
  }
  const features = await db
    .selectFrom("projects")
    .select("features")
    .where("workspace_id", "=", scope.workspaceId)
    .$if(!!query.projectId, (q) => q.where("id", "=", query.projectId!))
    .execute();
  const on = (name: string) =>
    features.some(
      (row) => json<Record<string, boolean>>(row.features, {})[name],
    );
  const logins = await db
    .selectFrom("members")
    .select("github_login")
    .where("workspace_id", "=", scope.workspaceId)
    .where("address", "=", scope.viewer)
    .where("github_login", "is not", null)
    .execute();
  const scopeKind = query.projectId ? "project" : "workspace";
  const readableInitiatives = readable(scope, "initiatives", "id");
  const now = new Date();
  return {
    query,
    sets,
    context: {
      scope: scopeKind,
      viewer: scope.viewer,
      viewerGithubLogins: logins.map((row) => row.github_login!),
      today: query.today,
      timeZone: query.timeZone,
      cycleToday,
      readableInitiatives,
      now,
      features: {
        cycles: on("cycles"),
        initiatives: on("initiatives"),
        estimates: on("estimates"),
        subIssues: on("subIssues"),
      },
    },
    group: groupColumns(group, scopeKind, now, readableInitiatives),
    subGroup: groupColumns(subGroup, scopeKind, now, readableInitiatives),
    needsAssigneeJoin: group === "ASSIGNEE" || subGroup === "ASSIGNEE",
  };
}

function base(db: IndexReader, scope: Scope, prepared: Prepared) {
  const { query, sets, context } = prepared;
  const rows = rowQuery(db, scope, context.now);
  let q = (prepared.needsAssigneeJoin
    ? rows
        .leftJoin(
          "issue_assignees as group_assignee",
          "group_assignee.issue_id",
          "issues.id",
        )
        .leftJoin("members as group_member", (join) =>
          join
            .onRef("group_member.workspace_id", "=", "projects.workspace_id")
            .onRef("group_member.address", "=", "group_assignee.address"),
        )
    : rows) as unknown as typeof rows;
  if (query.projectId) q = q.where("issues.project_id", "=", query.projectId);
  if (!query.includeArchived) q = q.where("issues.archived_at", "is", null);
  if (query.subIssues === "TOP_LEVEL")
    q = q.where("issues.parent_id", "is", null);
  for (const set of sets)
    q = q.where((eb) =>
      compileFilterSet(
        eb as unknown as Parameters<typeof compileFilterSet>[0],
        set,
        context,
      ),
    );
  const ts = query.search ? tsQuery(query.search) : null;
  if (query.search && ts)
    q = q.where(sql<SqlBool>`issues.search @@ to_tsquery('simple', ${ts})`);
  if (query.dateWindow) {
    const { field, from, to } = query.dateWindow;
    if (field === "DUE")
      q = q
        .where("issues.due_date", ">=", from)
        .where("issues.due_date", "<=", to);
    else if (field === "START")
      q = q
        .where("issues.start_date", ">=", from)
        .where("issues.start_date", "<=", to);
    else
      q = q.where(
        sql<SqlBool>`coalesce(issues.start_date, issues.due_date) <= ${to} and coalesce(issues.due_date, issues.start_date) >= ${from}`,
      );
  }
  return q;
}

type Cursor = { h: string; k: unknown[] };

const argsHash = (value: unknown) =>
  createHash("sha256")
    .update(JSON.stringify(value))
    .digest("base64url")
    .slice(0, 16);

function sortTuple(prepared: Prepared) {
  const { value, empty } = orderingValue(prepared.query.ordering.field);
  return [
    { expr: prepared.group.last, desc: false },
    { expr: prepared.group.order, desc: false },
    { expr: prepared.subGroup.last, desc: false },
    { expr: prepared.subGroup.order, desc: false },
    { expr: sql`case when ${value} is null then 1 else 0 end`, desc: false },
    {
      expr: sql`coalesce(${value}, ${sql.raw(empty)})`,
      desc: prepared.query.ordering.direction === "DESC",
    },
    {
      expr: sql`case when issues.number is null then 1 else 0 end`,
      desc: false,
    },
    { expr: sql`coalesce(issues.number, 0)`, desc: false },
    { expr: sql`issues.id`, desc: false },
  ];
}

/**
 * The order of `sortTuple` among the rows of one group cell, with fewer sort
 * keys: the group parts reduce to `inCell`, and each null flag with its
 * `coalesce` to one `nulls last` key.
 */
function cellOrder(prepared: Prepared) {
  const { value } = orderingValue(prepared.query.ordering.field);
  const direction =
    prepared.query.ordering.direction === "DESC" ? "desc" : "asc";
  return sql.join([
    ...[prepared.group.inCell, prepared.subGroup.inCell]
      .filter((expr) => expr !== undefined)
      .map((expr) => sql`${expr} asc nulls last`),
    sql`${value} ${sql.raw(direction)} nulls last`,
    sql`issues.number asc nulls last`,
    sql`issues.id asc`,
  ]);
}

/** `listIssues`: one page of one group, one cell or the whole view, by keyset. */
export async function listIssues(
  db: IndexReader,
  scope: Scope,
  query: IssueQueryInput,
  args: {
    groupKey?: string | null;
    subGroupKey?: string | null;
    first: number;
    after?: string | null;
  },
) {
  limit("first", args.first, 500);
  const prepared = await prepare(db, scope, query);
  const hash = argsHash({
    query,
    groupKey: args.groupKey,
    subGroupKey: args.subGroupKey,
  });
  const tuple = sortTuple(prepared);
  let q = base(db, scope, prepared);
  if (args.groupKey)
    q = q.where(sql<SqlBool>`${prepared.group.key} = ${args.groupKey}`);
  if (args.subGroupKey)
    q = q.where(sql<SqlBool>`${prepared.subGroup.key} = ${args.subGroupKey}`);
  if (args.after) {
    let cursor: Cursor;
    try {
      cursor = JSON.parse(
        Buffer.from(args.after, "base64url").toString(),
      ) as Cursor;
    } catch {
      return invalid("after", "The cursor isn't valid.");
    }
    if (cursor.h !== hash || cursor.k.length !== tuple.length)
      invalid("after", "The cursor comes from other arguments.");
    q = q.where(after(tuple, cursor.k));
  }
  let ordered = q.select(
    tuple.map((part, index) => sql`${part.expr}`.as(`sort_${index}`)),
  );
  for (const part of tuple)
    ordered = ordered.orderBy(sql`(${part.expr})`, part.desc ? "desc" : "asc");
  const raw = await ordered.limit(args.first + 1).execute();
  const page = raw.slice(0, args.first);
  const last = page.at(-1) as Record<string, unknown> | undefined;
  const rows = await withParents(
    db,
    scope,
    page.map((r) => toRow(r)),
  );
  return {
    rows,
    endCursor: last
      ? Buffer.from(
          JSON.stringify({
            h: hash,
            k: tuple.map((_, index) => last[`sort_${index}`]),
          }),
        ).toString("base64url")
      : null,
    hasMore: raw.length > args.first,
  };
}

/** The keyset condition: the row sorts after `values` in the tuple's order. */
function after(
  tuple: { expr: Expression<unknown>; desc: boolean }[],
  values: unknown[],
) {
  const value = (index: number) => {
    const v = values[index];
    return typeof v === "string" && /^\d{4}-\d{2}-\d{2}T/.test(v)
      ? sql`${v}::timestamptz`
      : sql`${v}`;
  };
  let condition: Expression<SqlBool> = sql<SqlBool>`false`;
  for (let index = tuple.length - 1; index >= 0; index -= 1) {
    const part = tuple[index];
    const strictly = part.desc
      ? sql<SqlBool>`${part.expr} < ${value(index)}`
      : sql<SqlBool>`${part.expr} > ${value(index)}`;
    condition = sql<SqlBool>`(${strictly} or (${part.expr} = ${value(index)} and ${condition}))`;
  }
  return condition;
}

/** `issueGroups`: each group or lane-column cell with its count, estimate sum and first page. */
export async function issueGroups(
  db: IndexReader,
  scope: Scope,
  query: IssueQueryInput,
  firstPerGroup: number,
) {
  limit("firstPerGroup", firstPerGroup, 100);
  const prepared = await prepare(db, scope, query);
  const estimates = prepared.context.features.estimates;
  const subGrouped = (query.subGroup ?? "NONE") !== "NONE";
  const entry = (row: {
    key: string;
    sub_key: string;
    count: number | string;
    estimate_sum: number | string | null;
  }) => ({
    key: row.key,
    subKey: subGrouped ? row.sub_key : null,
    count: Number(row.count),
    estimateSum: estimates ? Number(row.estimate_sum ?? 0) : null,
    firstPage: null as Awaited<ReturnType<typeof listIssues>> | null,
  });
  if (firstPerGroup === 0) {
    const groups = await base(db, scope, prepared)
      .clearSelect()
      .select([
        sql<string>`${prepared.group.key}`.as("key"),
        sql<string>`${prepared.subGroup.key}`.as("sub_key"),
        sql<number>`min(${prepared.group.last})`.as("g_last"),
        sql<string>`min(${prepared.group.order})`.as("g_order"),
        sql<number>`min(${prepared.subGroup.last})`.as("s_last"),
        sql<string>`min(${prepared.subGroup.order})`.as("s_order"),
        sql<number>`count(distinct issues.id)`.as("count"),
        sql<number | null>`sum(issues.estimate)`.as("estimate_sum"),
      ])
      .groupBy([sql`1`, sql`2`])
      .orderBy(sql`3`)
      .orderBy(sql`4`)
      .orderBy(sql`5`)
      .orderBy(sql`6`)
      .execute();
    limit("groups", groups.length, 500);
    return groups.map(entry);
  }

  // One scan aggregates each group: its count, its estimate sum and the ids
  // of its first page, in the order `listIssues` pages them; `hasMore` is
  // the count above the page. Two lookups per group then read its first
  // row, whose sort tuple head orders the groups as the aggregate above
  // does, and its page's last row, whose tuple is the cursor. Full rows are
  // read afterwards, for the paged ids only.
  const tuple = sortTuple(prepared);
  const cells = base(db, scope, prepared)
    .clearSelect()
    .select([
      sql<string>`${prepared.group.key}`.as("key"),
      sql<string>`${prepared.subGroup.key}`.as("sub_key"),
      sql<number>`count(*)`.as("count"),
      sql<number | null>`sum(issues.estimate)`.as("estimate_sum"),
      sql<
        string[]
      >`(array_agg(issues.id order by ${cellOrder(prepared)}))[1:${firstPerGroup}]`.as(
        "ids",
      ),
    ])
    .groupBy([sql`1`, sql`2`]);
  const rowOf = (id: Expression<string>, parts: number) =>
    base(db, scope, prepared)
      .clearSelect()
      .select(
        tuple
          .slice(0, parts)
          .map((part, index) => sql`${part.expr}`.as(`sort_${index}`)),
      )
      .where(sql<SqlBool>`issues.id = ${id}`)
      .where(sql<SqlBool>`${prepared.group.key} = cells.key`)
      .where(sql<SqlBool>`${prepared.subGroup.key} = cells.sub_key`)
      // Keeps the lookup a probe per group: once flattened into the join,
      // the planner reads every issue for it.
      .limit(1);
  const groups = await db
    .selectFrom(cells.as("cells"))
    .innerJoinLateral(
      () => rowOf(sql`cells.ids[1]`, 4).as("head"),
      (join) => join.onTrue(),
    )
    .innerJoinLateral(
      () =>
        rowOf(
          sql`cells.ids[least(cells.count, ${firstPerGroup})::int]`,
          tuple.length,
        ).as("tail"),
      (join) => join.onTrue(),
    )
    .select([
      "cells.key",
      "cells.sub_key",
      "cells.count",
      "cells.estimate_sum",
      "cells.ids",
    ])
    .select(
      tuple.map((_, index) =>
        sql.ref(`tail.sort_${index}`).as(`sort_${index}`),
      ),
    )
    .orderBy(sql`head.sort_0`)
    .orderBy(sql`head.sort_1`)
    .orderBy(sql`head.sort_2`)
    .orderBy(sql`head.sort_3`)
    .orderBy("cells.key")
    .orderBy("cells.sub_key")
    .execute();
  limit("groups", groups.length, 500);
  const entries = groups.map(entry);

  // First pages fill group by group until the response holds 2,000 rows (06).
  let filled = 0;
  let paged = 0;
  while (paged < entries.length && filled < 2000) {
    filled += Math.min(entries[paged].count, firstPerGroup);
    paged += 1;
  }
  const ids = [
    ...new Set(groups.slice(0, paged).flatMap((group) => group.ids)),
  ];
  const full = ids.length
    ? await rowQuery(db, scope, prepared.context.now)
        .where(sql<SqlBool>`issues.id = any(${ids})`)
        .execute()
    : [];
  const byId = new Map(
    (await withParents(db, scope, full.map(toRow))).map((row) => [row.id, row]),
  );
  groups.slice(0, paged).forEach((row, index) => {
    const group = entries[index];
    group.firstPage = {
      rows: row.ids.map((id) => byId.get(id)!),
      endCursor: Buffer.from(
        JSON.stringify({
          h: argsHash({
            query,
            groupKey: group.key,
            subGroupKey: group.subKey,
          }),
          k: tuple.map((_, index) => row[`sort_${index}`]),
        }),
      ).toString("base64url"),
      hasMore: group.count > firstPerGroup,
    };
  });
  return entries;
}

const calls = new Map<string, number[]>();

/** A per-caller rate limit of 14 §9: `max` calls in a sliding window. */
export function rateLimit(
  key: string,
  max: number,
  windowMs: number,
  now = Date.now(),
) {
  const recent = (calls.get(key) ?? []).filter((at) => now - at < windowMs);
  if (recent.length >= max)
    fail("RATE_LIMITED", "Too many calls; try again shortly.", {
      retryAfter: Math.ceil((windowMs - (now - recent[0])) / 1000),
    });
  recent.push(now);
  calls.set(key, recent);
}

export async function listIssueIds(
  db: IndexReader,
  scope: Scope,
  query: IssueQueryInput,
  max: number,
): Promise<string[]> {
  limit("limit", max, 5000);
  rateLimit(`listIssueIds:${scope.viewer}`, 10, 60_000);
  const page = await listIssues(db, scope, query, { first: 500 });
  const ids = page.rows.map((row) => row.id);
  let cursor = page.endCursor;
  let more = page.hasMore;
  while (more && ids.length < max) {
    const next = await listIssues(db, scope, query, {
      first: 500,
      after: cursor,
    });
    ids.push(...next.rows.map((row) => row.id));
    cursor = next.endCursor;
    more = next.hasMore;
  }
  return [...new Set(ids)].slice(0, max);
}

/** Every issue a query matches, as id, creation instant and estimate, in one statement. */
export async function matchingIssues(
  db: IndexReader,
  scope: Scope,
  query: IssueQueryInput,
) {
  const prepared = await prepare(db, scope, query);
  return base(db, scope, prepared)
    .clearSelect()
    .select(["issues.id", "issues.created_at", "issues.estimate"])
    .execute();
}

export async function issuesByIds(
  db: IndexReader,
  scope: Scope,
  ids: readonly string[],
) {
  limit("ids", ids.length, 500);
  if (ids.length === 0) return [];
  const raw = await rowQuery(db, scope).where("issues.id", "in", ids).execute();
  const rows = await withParents(db, scope, raw.map(toRow));
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids.map((id) => byId.get(id)).filter((row) => row !== undefined);
}

export async function issueChildren(
  db: IndexReader,
  scope: Scope,
  parentIds: readonly string[],
  includeArchived: boolean,
) {
  limit("parentIds", parentIds.length, 100);
  const rows: IssueRow[] = [];
  for (const parentId of parentIds) {
    let q = rowQuery(db, scope).where("issues.parent_id", "=", parentId);
    if (!includeArchived) q = q.where("issues.archived_at", "is", null);
    const raw = await q
      .orderBy("issues.sort_key")
      .orderBy("issues.id")
      .limit(100)
      .execute();
    rows.push(...raw.map(toRow));
  }
  return withParents(db, scope, rows);
}

export async function issueRelations(
  db: IndexReader,
  scope: Scope,
  issueIds: readonly string[],
) {
  limit("issueIds", issueIds.length, 500);
  if (issueIds.length === 0) return [];
  const rows = await db
    .selectFrom("issue_relations")
    .innerJoin("issues as source", "source.id", "issue_relations.issue_id")
    .innerJoin(
      "issues as target",
      "target.id",
      "issue_relations.target_issue_id",
    )
    .select([
      "issue_relations.id",
      "issue_relations.kind",
      "source.id as source_id",
      "source.key as source_key",
      "source.title as source_title",
      "source.status_category as source_category",
      "target.id as target_id",
      "target.key as target_key",
      "target.title as target_title",
      "target.status_category as target_category",
    ])
    .where((eb) =>
      eb.or([
        eb("issue_relations.issue_id", "in", issueIds),
        eb("issue_relations.target_issue_id", "in", issueIds),
      ]),
    )
    .where(readable(scope, "source", "id"))
    .where(readable(scope, "target", "id"))
    .execute();
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    source: { id: row.source_id, key: row.source_key, title: row.source_title },
    target: { id: row.target_id, key: row.target_key, title: row.target_title },
    sourceStatusCategory: row.source_category,
    targetStatusCategory: row.target_category,
  }));
}

export async function firstSortKey(
  db: IndexReader,
  scope: Scope,
  projectId: string,
  statusId: string,
): Promise<string | null> {
  const row = await db
    .selectFrom("issues")
    .select("sort_key")
    .where("project_id", "=", projectId)
    .where("status_id", "=", statusId)
    .where("archived_at", "is", null)
    .where(readable(scope, "issues", "id"))
    .orderBy("sort_key")
    .limit(1)
    .executeTakeFirst();
  return row?.sort_key ?? null;
}

export async function issueCounts(
  db: IndexReader,
  scope: Scope,
  projectId: string,
) {
  const byStatus = await db
    .selectFrom("issues")
    .select(["status_id as id", sql<number>`count(*)`.as("count")])
    .where("project_id", "=", projectId)
    .where(readable(scope, "issues", "id"))
    .groupBy("status_id")
    .execute();
  const byLabel = await db
    .selectFrom("issue_labels")
    .innerJoin("issues", "issues.id", "issue_labels.issue_id")
    .select(["issue_labels.label_id as id", sql<number>`count(*)`.as("count")])
    .where("issues.project_id", "=", projectId)
    .where(readable(scope, "issues", "id"))
    .groupBy("issue_labels.label_id")
    .execute();
  const count = (rows: { id: string; count: number }[]) =>
    rows.map((row) => ({ id: row.id, count: Number(row.count) }));
  return { byStatus: count(byStatus), byLabel: count(byLabel) };
}

// ---- Search ----

type SearchArgs = {
  text: string;
  projectId?: string | null;
  includeArchived: boolean;
  first: number;
};

/**
 * `searchIssues`: full text where the read model has `tsvector`, the
 * degraded mode of 06 otherwise. `mode` defaults to what the index found.
 */
export async function searchIssues(
  db: IndexReader,
  scope: Scope,
  args: SearchArgs,
  mode: "full-text" | "degraded" = "full-text",
) {
  limit("text", args.text.length, 200);
  limit("first", args.first, 50);
  // One bucket with `iy_search` and `iy_issue_list` with `query` (14 §9).
  const searchSlot = consumeSearch(scope.viewer, 1);
  if (!searchSlot.ok)
    fail("RATE_LIMITED", "Too many calls; try again shortly.", {
      retryAfter: searchSlot.retryAfter,
    });
  if (mode === "degraded") return degradedSearch(db, scope, args);
  const ts = tsQuery(args.text);
  if (!ts) return [];
  const query = sql`to_tsquery('simple', ${ts})`;
  const marks = "StartSel=\uE000, StopSel=\uE001, HighlightAll=true";
  const snippetOptions =
    "StartSel=\uE000, StopSel=\uE001, MaxWords=24, MinWords=8, ShortWord=0";
  // Rank on `issues` alone, then read rows, marks and snippets for the
  // hits kept: a common word matches most issues, and the search text is
  // needed only for the `first` shown. The scope's drives are the
  // workspace's own; the row query below still checks the workspace.
  const rank = sql<number>`ts_rank_cd('{0.1, 0.2, 0.4, 1.0}', issues.search, ${query})`;
  let hits = db
    .selectFrom("issues")
    .where(readable(scope, "issues", "id"))
    .where(sql<SqlBool>`issues.search @@ ${query}`)
    .select(["issues.id", rank.as("rank")]);
  if (args.projectId)
    hits = hits.where("issues.project_id", "=", args.projectId);
  if (!args.includeArchived)
    hits = hits.where("issues.archived_at", "is", null);
  const ranked = await hits
    .orderBy(
      sql`case when upper(issues.key) = ${args.text.trim().toUpperCase()} then 0 else 1 end`,
    )
    .orderBy("rank", "desc")
    .orderBy("issues.updated_at", "desc")
    .limit(args.first)
    .execute();
  if (ranked.length === 0) return [];
  const marked = await rowQuery(db, scope)
    .innerJoin("issue_search_text", "issue_search_text.issue_id", "issues.id")
    .where(
      "issues.id",
      "in",
      ranked.map((hit) => hit.id),
    )
    .select([
      sql<string>`ts_headline('simple', issues.title, ${query}, ${marks})`.as(
        "title_marked",
      ),
      sql<boolean>`to_tsvector('simple', issue_search_text.description) @@ ${query}`.as(
        "in_description",
      ),
      sql<string>`ts_headline('simple', issue_search_text.description, ${query}, ${snippetOptions})`.as(
        "description_snippet",
      ),
      sql<boolean>`to_tsvector('simple', issue_search_text.comment_text) @@ ${query}`.as(
        "in_comments",
      ),
      sql<string>`ts_headline('simple', issue_search_text.comment_text, ${query}, ${snippetOptions})`.as(
        "comment_snippet",
      ),
    ])
    .execute();
  const byId = new Map(marked.map((row) => [row.id, row]));
  const rows = ranked.flatMap((hit) => {
    const row = byId.get(hit.id);
    return row ? [{ ...row, rank: hit.rank }] : [];
  });
  const issueRows = await withParents(db, scope, rows.map(toRow));
  return rows.map((row, index) => ({
    row: issueRows[index],
    rank: Number(row.rank),
    titleMarked: row.title_marked,
    snippet: row.in_description
      ? row.description_snippet
      : row.in_comments
        ? row.comment_snippet
        : null,
    snippetSource: row.in_description
      ? "DESCRIPTION"
      : row.in_comments
        ? "COMMENT"
        : null,
  }));
}

/** `%term%` for ILIKE, with the pattern characters escaped. */
const like = (term: string) => `%${term.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;

/**
 * 06 "Degraded search": every required word or phrase is a substring of
 * the key, the title, a label name, the description or the comments, and
 * no excluded one is. Hits rank by the best field they reach, then by
 * update; the server marks nothing and the client marks the hits.
 */
async function degradedSearch(db: IndexReader, scope: Scope, args: SearchArgs) {
  const { required, excluded } = parseSearch(args.text);
  if (required.length === 0) return [];
  type SearchEB = ExpressionBuilder<
    DB & {
      issues: DB["issues"];
      issue_search_text: DB["issue_search_text"];
    },
    "issues" | "issue_search_text"
  >;
  const fields = (eb: SearchEB, term: string) => {
    const pattern = like(term);
    return [
      eb("issues.key", "ilike", pattern),
      eb("issues.title", "ilike", pattern),
      eb.exists(
        eb
          .selectFrom("issue_labels")
          .innerJoin("labels", (join) =>
            join
              .onRef("labels.id", "=", "issue_labels.label_id")
              .onRef("labels.project_id", "=", "issues.project_id"),
          )
          .select(eb.lit(1).as("one"))
          .whereRef("issue_labels.issue_id", "=", "issues.id")
          .where("labels.name", "ilike", pattern),
      ),
      eb("issue_search_text.description", "ilike", pattern),
      eb("issue_search_text.comment_text", "ilike", pattern),
    ];
  };
  const tier = (eb: SearchEB) =>
    sql<number>`least(${sql.join(
      fields(eb, required[0]).map(
        (match, position) =>
          sql`case when ${match} then ${position} else 5 end`,
      ),
    )})`;
  let q = rowQuery(db, scope)
    .innerJoin("issue_search_text", "issue_search_text.issue_id", "issues.id")
    .where((eb) =>
      eb.and([
        ...required.map((term) => eb.or(fields(eb as SearchEB, term))),
        ...excluded.map((term) =>
          eb.not(
            eb.fn.coalesce(eb.or(fields(eb as SearchEB, term)), eb.lit(false)),
          ),
        ),
      ]),
    )
    .select((eb) => [
      tier(eb as SearchEB).as("tier"),
      "issue_search_text.description as search_description",
      "issue_search_text.comment_text as search_comments",
    ]);
  if (args.projectId) q = q.where("issues.project_id", "=", args.projectId);
  if (!args.includeArchived) q = q.where("issues.archived_at", "is", null);
  const rows = await q
    .orderBy(
      sql`case when upper(issues.key) = ${args.text.trim().toUpperCase()} then 0 else 1 end`,
    )
    .orderBy("tier")
    .orderBy("issues.updated_at", "desc")
    .limit(args.first)
    .execute();
  const issueRows = await withParents(db, scope, rows.map(toRow));
  const contains = (text: string | null) =>
    !!text && required.some((term) => text.toLowerCase().includes(term));
  return rows.map((row, index) => {
    const inDescription = contains(row.search_description);
    const inComments = !inDescription && contains(row.search_comments);
    return {
      row: issueRows[index],
      rank: 5 - Number(row.tier),
      titleMarked: null,
      snippet: inDescription
        ? excerpt(row.search_description, args.text)
        : inComments
          ? excerpt(row.search_comments, args.text)
          : null,
      snippetSource: inDescription
        ? "DESCRIPTION"
        : inComments
          ? "COMMENT"
          : null,
    };
  });
}

// ---- resolveRef ----

export type RefResult = {
  kind: "ISSUE" | "PLAN" | "MOVED" | "DELETED" | "NOT_FOUND";
  issueId?: string | null;
  planId?: string | null;
  projectId?: string | null;
  key?: string | null;
};

const NOT_FOUND: RefResult = { kind: "NOT_FOUND" };

/** A provisional key's fragment is the start of a base64url document id, where `_` is a letter, not a LIKE wildcard. */
const idStartsWith = (column: string, fragment: string) =>
  sql<SqlBool>`lower(substr(${sql.ref(column)}, 1, ${fragment.length})) = ${fragment.toLowerCase()}`;

/** The allocator's row for a key the index can't resolve; only the owner has it. */
export type NumberLookup = (
  projectId: string,
  number: number,
) => Promise<{ issue_id: string; state: string } | undefined>;

/** 18 `resolveRef`: keys, provisional keys, document ids, `owner/repo#n` and GitHub URLs. */
export async function resolveRef(
  db: IndexReader,
  scope: Scope,
  ref: string,
  lookup?: NumberLookup,
): Promise<RefResult> {
  limit("ref", ref.length, 500);
  const text = ref.trim();
  const issueById = async (id: string) =>
    db
      .selectFrom("issues")
      .select(["id", "project_id", "key"])
      .where("id", "=", id)
      .where(readable(scope, "issues", "id"))
      .executeTakeFirst();
  const asIssue = (
    row: { id: string; project_id: string; key: string | null } | undefined,
  ): RefResult =>
    row
      ? {
          kind: "ISSUE",
          issueId: row.id,
          projectId: row.project_id,
          key: row.key,
        }
      : NOT_FOUND;
  const asPlan = (
    row:
      | {
          id: string;
          issue_id: string;
          project_id: string;
          key: string | null;
        }
      | undefined,
  ): RefResult =>
    row
      ? {
          kind: "PLAN",
          issueId: row.issue_id,
          planId: row.id,
          projectId: row.project_id,
          key: row.key,
        }
      : NOT_FOUND;
  const plans = () =>
    db
      .selectFrom("plans")
      .innerJoin("issues", "issues.id", "plans.issue_id")
      .select(["plans.id", "plans.issue_id", "issues.project_id", "issues.key"])
      .where(readable(scope, "plans", "id"));

  // 07 "Numbering and references": `<issue ref>/P1` or `<issue ref>/P·a1b2`,
  // where the issue ref is any form below, an old moved key included.
  const planRef = /^(.+)\/P(?:(\d+)|·([0-9A-Za-z_-]+))$/i.exec(text);
  if (planRef) {
    const issue = await resolveRef(db, scope, planRef[1], lookup);
    if (issue.kind !== "ISSUE" && issue.kind !== "MOVED") return NOT_FOUND;
    const query = plans().where("plans.issue_id", "=", issue.issueId!);
    if (planRef[2])
      return asPlan(
        await query
          .where("plans.number", "=", Number(planRef[2]))
          .executeTakeFirst(),
      );
    const matches = await query
      .where(idStartsWith("plans.id", planRef[3]))
      .limit(2)
      .execute();
    return matches.length === 1 ? asPlan(matches[0]) : NOT_FOUND;
  }

  const github =
    /^(?:https?:\/\/)?github\.com\/([\w.-]+)\/([\w.-]+)\/(?:issues|pull)\/(\d+)/i.exec(
      text,
    ) ?? /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(text);
  if (github) {
    const repo = `${github[1]}/${github[2]}`.toLowerCase();
    const number = Number(github[3]);
    const githubIssue = await db
      .selectFrom("issues")
      .select(["id", "project_id", "key"])
      .where("github_repo", "=", repo)
      .where("github_number", "=", number)
      .where(readable(scope, "issues", "id"))
      .executeTakeFirst();
    if (githubIssue) return asIssue(githubIssue);
    const link = await db
      .selectFrom("issue_links")
      .innerJoin("issues", "issues.id", "issue_links.issue_id")
      .select(["issues.id", "issues.project_id", "issues.key"])
      .where(
        sql<SqlBool>`lower(issue_links.key) = ${`github.com/${repo}#${number}`}`,
      )
      .where(readable(scope, "issues", "id"))
      .executeTakeFirst();
    return asIssue(link);
  }

  const key = /^([A-Za-z][A-Za-z0-9]{0,9})-(?:(\d+)|·([0-9A-Za-z_-]+))$/i.exec(
    text,
  );
  if (!key) {
    const issue = await issueById(text);
    if (issue) return asIssue(issue);
    return asPlan(
      await plans().where("plans.id", "=", text).executeTakeFirst(),
    );
  }
  const project = await db
    .selectFrom("projects")
    .select(["id", "key"])
    .where("workspace_id", "=", scope.workspaceId)
    .where(sql<SqlBool>`lower(key) = ${key[1].toLowerCase()}`)
    .where(readable(scope, "projects", "id"))
    .executeTakeFirst();
  if (!project) return NOT_FOUND;

  if (key[3] !== undefined) {
    const matches = await db
      .selectFrom("issues")
      .select(["id", "project_id", "key"])
      .where("project_id", "=", project.id)
      .where(idStartsWith("id", key[3]))
      .where(readable(scope, "issues", "id"))
      .limit(2)
      .execute();
    return matches.length === 1 ? asIssue(matches[0]) : NOT_FOUND;
  }
  const number = Number(key[2]);
  const rows = await db
    .selectFrom("issue_keys")
    .innerJoin("issues", "issues.id", "issue_keys.issue_id")
    .select([
      "issue_keys.issue_id",
      "issue_keys.state",
      "issue_keys.assigned_at",
      "issues.project_id",
      "issues.key",
    ])
    .where("issue_keys.project_id", "=", project.id)
    .where("issue_keys.number", "=", number)
    .where(readable(scope, "issues", "id"))
    .execute();
  const active = rows
    .filter((row) => row.state === "ACTIVE")
    .sort(
      (a, b) =>
        new Date(a.assigned_at).getTime() - new Date(b.assigned_at).getTime() ||
        (a.issue_id < b.issue_id ? -1 : 1),
    );
  if (active[0])
    return {
      kind: "ISSUE",
      issueId: active[0].issue_id,
      projectId: active[0].project_id,
      key: active[0].key,
    };
  const moved = rows
    .filter((row) => row.state === "MOVED_OUT")
    .sort(
      (a, b) =>
        new Date(b.assigned_at).getTime() - new Date(a.assigned_at).getTime(),
    );
  if (moved[0])
    return {
      kind: "MOVED",
      issueId: moved[0].issue_id,
      projectId: moved[0].project_id,
      key: moved[0].key,
    };
  const deleted = await db
    .selectFrom("issue_keys")
    .select(["issue_id"])
    .where("project_id", "=", project.id)
    .where("number", "=", number)
    .where("state", "=", "DELETED")
    .where((eb) =>
      eb.or(scope.drives.map((drive) => eb("drive_id", "=", drive.driveId))),
    )
    .executeTakeFirst();
  if (deleted) return { kind: "DELETED", projectId: project.id };
  if (lookup) {
    const row = await lookup(project.id, number);
    if (row?.state === "DELETED")
      return { kind: "DELETED", projectId: project.id };
    if (row) {
      const current = await issueById(row.issue_id);
      if (current)
        return {
          kind: row.state === "ACTIVE" ? "ISSUE" : "MOVED",
          issueId: current.id,
          projectId: current.project_id,
          key: current.key,
        };
    }
  }
  return NOT_FOUND;
}

// ---- Status and changes ----

/** The newest change cursor of the scope's drives, `"0"` for an empty feed. */
export async function newestCursor(
  db: IndexReader,
  scope: Scope,
): Promise<string> {
  const row = await db
    .selectFrom("index_changes")
    .select(sql<string | null>`max(seq)::text`.as("seq"))
    .where(
      "drive_id",
      "in",
      scope.drives.map((drive) => drive.driveId),
    )
    .executeTakeFirst();
  return row?.seq ?? "0";
}

export async function indexStatus(
  db: IndexReader,
  scope: Scope,
  total: number | undefined,
  newestError: { error: string } | undefined,
) {
  const indexed = await db
    .selectFrom("issues")
    .select(sql<number>`count(*)`.as("n"))
    .where(readable(scope, "issues", "id"))
    .executeTakeFirstOrThrow();
  const count = Number(indexed.n);
  const all = Math.max(total ?? count, count);
  return {
    state: newestError ? "ERROR" : count < all ? "BUILDING" : "READY",
    indexed: count,
    total: all,
    cursor: await newestCursor(db, scope),
    error: newestError?.error ?? null,
  };
}

export const CHANGE_BATCH = 1000;

/** The changes after `cursor` that the scope can read (18 `indexChanges`). */
export async function changesAfter(
  db: IndexReader,
  scope: Scope,
  cursor: string,
) {
  const oldest = await db
    .selectFrom("index_changes")
    .select(sql<string | null>`min(seq)::text`.as("seq"))
    .executeTakeFirst();
  const rows = await db
    .selectFrom("index_changes")
    .select(["seq", "kind", "entity_id", "project_id"])
    .where("seq", ">", cursor)
    .where(
      "drive_id",
      "in",
      scope.drives.map((drive) => drive.driveId),
    )
    .where("kind", "!=", "notification")
    .orderBy("seq")
    .limit(CHANGE_BATCH + 1)
    .execute();
  // 18: `reset` when the cursor is older than the 24 h prune, that is when
  // the row it names is gone, even if no later row went with it: the
  // subscriber has been away for a day and refetches what it shows.
  const pruned =
    oldest?.seq != null &&
    BigInt(cursor) < BigInt(oldest.seq) &&
    cursor !== "0";
  const reset = pruned || rows.length > CHANGE_BATCH;
  const kept = rows.slice(0, CHANGE_BATCH);
  const issueIds = kept
    .filter((r) => r.kind === "issue")
    .map((r) => r.entity_id);
  const present = issueIds.length
    ? await db
        .selectFrom("issues")
        .select("id")
        .select(readable(scope, "issues", "id").as("readable"))
        .where("id", "in", issueIds)
        .execute()
    : [];
  // A deleted issue has no row: its change goes out, so lists drop it.
  const hidden = new Set(
    present.filter((row) => !row.readable).map((row) => row.id),
  );
  return {
    cursor: kept.at(-1)?.seq.toString() ?? cursor,
    reset,
    changes: kept
      .filter((row) => row.kind !== "issue" || !hidden.has(row.entity_id))
      .map((row) => ({
        kind: row.kind.toUpperCase(),
        id: row.entity_id,
        projectId: row.project_id,
      })),
  };
}
