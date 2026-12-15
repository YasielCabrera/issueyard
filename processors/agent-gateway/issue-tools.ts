/**
 * Discovery, search, issue and comment tools (10 "Discovery", "Issues",
 * "Comments"). Each write sends the fewest operations that express it.
 */
import { memberLabel } from "../../document-models/shared/handles.js";
import { generateId, type Action } from "document-model";
import { generateKeyBetween } from "fractional-indexing";
import { sql, type SqlBool } from "kysely";
import { Issue } from "../../document-models/issue/index.js";
import {
  AGENT_REFRESH_MS,
  URL_MAX,
  holdsSessions,
  isSession,
  isSessionId,
  isSessionUrl,
  isStaleAt,
  normalizeTool,
  sessionsOf,
  type AgentSessionRow,
} from "../../packages/agent-sessions/src/index.js";
import { issuePolicy } from "../../document-models/issue/policy.js";
import { liveAgentId } from "../../packages/filters/src/sql.js";
import { fullTextAvailable, tsQuery } from "../issue-index/index.js";
import { workspaceMoving } from "../shared/index.js";
import { denied, invalid, toolError, type ToolError } from "./errors.js";
import {
  EXT_PREFIX,
  issueOfRef,
  liveness,
  type Origin,
  originOfIssue,
  parseOrigin,
  refHolder,
  refInUse,
  refPending,
  refUnreadable,
  isDay,
} from "./external-refs.js";
import { accessName, grantDenial, ownedWorkspaces } from "./grants.js";
import { linkTarget } from "./links.js";
import {
  activeCycles,
  cycleLines,
  resolveCycle,
  resolveInitiative,
  resolveLinkedInitiative,
} from "./planning.js";
import { planSearch } from "./plan-tools.js";
import { postingDenial, publishDecision } from "./posting.js";
import { issueCreateMany } from "./create-many.js";
import { mayCreateLabels, memberToolDenial, roleOf } from "./roles.js";
import { actorText } from "./summary.js";
import {
  archivedDenial,
  attachmentActions,
  base,
  draftDocument,
  fail,
  indexBehind,
  now,
  ok,
  onDocument,
  prepare,
  projectFor,
  projectRequired,
  revisionIdOf,
  str,
  strings,
  summarize,
  issueContext,
  workspaceProjects,
  type Args,
  type Ctx,
  type Perform,
  type IssueContext,
} from "./tools.js";
import type { BatchBody } from "./writes.js";
import {
  isToolError,
  loadProject,
  loadIssue,
  personName,
  resolveMember,
  resolveStatus,
  issueRef,
  type ProjectRecord,
  type IssueRecord,
} from "./world.js";

const NUMBER_WAIT_MS = 2_000;

/** The top of a status column (05 "Editing": a moved issue goes first). */
async function topSortKey(
  ctx: Ctx,
  projectId: string,
  statusId: string,
  tops?: ColumnTops,
): Promise<string> {
  const column = `${projectId}:${statusId}`;
  const first = tops?.has(column)
    ? tops.get(column)!
    : ((
        await ctx.deps.index
          .selectFrom("issues")
          .select(({ fn }) => fn.min("sort_key").as("first"))
          .where("project_id", "=", projectId)
          .where("status_id", "=", statusId)
          .executeTakeFirst()
      )?.first ?? null);
  let key: string;
  try {
    key = generateKeyBetween(null, first);
  } catch {
    key = generateKeyBetween(null, null);
  }
  tops?.set(column, key);
  return key;
}

/**
 * The top sort key each status column got in this call: the items of
 * `iy_issue_create_many` are prepared before any commits, so the index
 * doesn't show the ones before.
 */
export type ColumnTops = Map<string, string>;

type Priority = "URGENT" | "HIGH" | "MEDIUM" | "LOW" | "NONE";
const PRIORITY: Record<string, Priority> = {
  urgent: "URGENT",
  high: "HIGH",
  medium: "MEDIUM",
  low: "LOW",
  none: "NONE",
};

function priorityOf(value: unknown): Priority | ToolError {
  const priority = PRIORITY[str(value) ?? ""] as Priority | undefined;
  return (
    priority ?? invalid("priority", "Use urgent, high, medium, low or none.")
  );
}

/**
 * Label names in the issue's project, case-insensitive; unknown names list
 * the project's labels. Given the writing session, the error also names
 * `iy_label_create` when that session may create the label.
 */
async function labelIds(
  project: ProjectRecord,
  names: string[],
  field: string,
  writer?: Ctx,
): Promise<string[] | ToolError> {
  const ids: string[] = [];
  for (const name of names) {
    const label = project.labels.find(
      (entry) => entry.name.toLowerCase() === name.trim().toLowerCase(),
    );
    if (!label) {
      const create =
        writer && (await mayCreateLabels(writer, project))
          ? " Create it with iy_label_create first."
          : "";
      return invalid(
        field,
        `There is no label "${name}" in ${project.key}. Its labels are: ${project.labels.map((entry) => entry.name).join(", ") || "none"}.${create}`,
        { labels: project.labels.map((entry) => entry.name) },
      );
    }
    ids.push(label.id);
  }
  return ids;
}

function dateOf(value: unknown, field: string): string | null | ToolError {
  if (value === null) return null;
  const text = str(value) ?? "";
  if (!isDay(text)) return invalid(field, "Give a date as YYYY-MM-DD.");
  return text;
}

// ---- Discovery ----

/**
 * The session's workspace, then by slug every other workspace of this
 * Switchboard where a session of the agent's key would open now, each with
 * the unarchived projects that session would see. Lists no grant a call
 * there would refuse. The bridge's own list (`bridgeWorkspaces`) lists
 * projects alike but keeps every unrevoked grant, so the bridge can say why
 * a session there is refused.
 */
async function grantedWorkspaces(ctx: Ctx) {
  const { workspace: current, agent: self } = ctx.session;
  const entry = async (session: Ctx["session"]) => ({
    slug: session.workspace.slug,
    name: session.workspace.name,
    access: session.access,
    current: session.workspace.id === current.id,
    projects: (await workspaceProjects({ deps: ctx.deps, session }))
      .filter((row) => !row.archived)
      .map((row) => ({ key: row.key, name: row.name })),
  });
  const listed = [await entry(ctx.session)];
  const now = new Date();
  const owned = await ownedWorkspaces(ctx.deps, current.switchboard.appKey);
  owned.sort((a, b) => a.slug.localeCompare(b.slug));
  for (const workspace of owned) {
    if (workspace.id === current.id || workspaceMoving(workspace.id)) continue;
    const agent = workspace.agents.find(
      (candidate) => candidate.appKey === self.appKey,
    );
    if (
      !agent ||
      agent.onBehalfOf !== self.onBehalfOf ||
      (await grantDenial(ctx.deps, workspace, agent, now))
    )
      continue;
    listed.push(
      await entry({ agent, workspace, access: accessName(agent.access) }),
    );
  }
  return listed;
}

async function workspaceGet(ctx: Ctx): Promise<Perform> {
  const { workspace, agent } = ctx.session;
  const projects = await workspaceProjects(ctx);
  const project = await projectFor(ctx, undefined);
  const member = workspace.members.find(
    (entry) => entry.address === agent.onBehalfOf,
  );
  return ok({
    name: workspace.name,
    slug: workspace.slug,
    url: `${(workspace.switchboard.url ?? ctx.deps.origin).replace(/\/$/, "")}/api/issueyard/mcp`,
    caller: {
      ...(member ? { memberName: memberLabel(member) } : {}),
      address: agent.onBehalfOf,
      agentLabel: agent.label,
      access: ctx.session.access,
      role: await roleOf(ctx),
    },
    ...(ctx.session.projectHint || ctx.session.label
      ? {
          context: {
            ...(ctx.session.projectHint
              ? { project: ctx.session.projectHint }
              : {}),
            ...(ctx.session.label ? { label: ctx.session.label } : {}),
          },
        }
      : {}),
    ...(project && !isToolError(project)
      ? { defaultProject: { key: project.key, name: project.name } }
      : {}),
    projects: projects.map((row) => ({
      key: row.key,
      name: row.name,
      archived: row.archived,
    })),
    workspaces: await grantedWorkspaces(ctx),
  });
}

async function projectGet(ctx: Ctx, args: Args): Promise<Perform> {
  const project = await projectRequired(ctx, str(args.project));
  if (isToolError(project)) return fail(project);
  const groups = new Map(
    project.labelGroups.map((group) => [group.id, group.name]),
  );
  const { automation } = project;
  return ok({
    key: project.key,
    name: project.name,
    statuses: project.statuses.map((status) => ({
      id: status.id,
      name: status.name,
      category: status.category.toLowerCase(),
      default: status.isDefault,
      ...(status.closeReason
        ? { closeReason: status.closeReason.toLowerCase() }
        : {}),
    })),
    labels: project.labels.map((label) => ({
      name: label.name,
      color: label.color,
      ...(label.groupId && groups.has(label.groupId)
        ? { group: groups.get(label.groupId) }
        : {}),
    })),
    canCreateLabels: await mayCreateLabels(ctx, project),
    members: ctx.session.workspace.members.map((member) => ({
      name: memberLabel(member),
      address: member.address,
      ...(member.githubLogin ? { githubLogin: member.githubLogin } : {}),
    })),
    repositories: project.repositories.map((repository) => ({
      owner: repository.owner,
      name: repository.name,
      syncMode: repository.syncMode.toLowerCase(),
    })),
    settingsUrl: `${base(ctx)}/${ctx.session.workspace.slug}/${encodeURIComponent(project.key)}/settings/repositories`,
    cycles: cycleLines(project),
    automation: {
      ...(automation.agentStartedStatusId
        ? { agentStartedStatusId: automation.agentStartedStatusId }
        : {}),
      ...(automation.prOpenedStatusId
        ? { prOpenedStatusId: automation.prOpenedStatusId }
        : {}),
      ...(automation.prMergedStatusId
        ? { prMergedStatusId: automation.prMergedStatusId }
        : {}),
    },
  });
}

async function summaries(ctx: Ctx, ids: string[]) {
  const out = [];
  for (const id of ids) {
    const context = await issueContext(ctx, id);
    if (!isToolError(context)) out.push(await summarize(ctx, context));
  }
  return out;
}

const MARK_START = "\uE000";
const MARK_END = "\uE001";
const SNIPPET =
  "StartSel=\uE000, StopSel=\uE001, MaxWords=24, MinWords=8, ShortWord=0";

/**
 * Ranked full-text search over key, title, description, comments and
 * labels (06 "Search"), in the workspace drive's projects; the degraded
 * mode of 06 matches every word as a substring where the read model has no
 * `tsvector`. A snippet marks the matches with ** around them.
 */
async function searchIssues(
  ctx: Ctx,
  text: string,
  options: { projectId?: string; limit: number },
): Promise<{ id: string; rank?: number; snippet?: string }[]> {
  const ts = tsQuery(text);
  if (!ts) return [];
  const projects = options.projectId
    ? [options.projectId]
    : (await workspaceProjects(ctx)).map((row) => row.id);
  if (projects.length === 0) return [];
  let q = ctx.deps.index
    .selectFrom("issues")
    .innerJoin("issue_search_text", "issue_search_text.issue_id", "issues.id")
    .select(["issues.id"])
    .where("issues.project_id", "in", projects)
    .where("issues.archived_at", "is", null);
  if (!fullTextAvailable()) {
    const words = text
      .split(/\s+/)
      .filter((word) => word && !word.startsWith("-"));
    for (const word of words) {
      const pattern = `%${word.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      q = q.where((eb) =>
        eb.or([
          eb("issues.key", "ilike", pattern),
          eb("issues.title", "ilike", pattern),
          eb("issue_search_text.description", "ilike", pattern),
          eb("issue_search_text.comment_text", "ilike", pattern),
        ]),
      );
    }
    const rows = await q
      .orderBy("issues.updated_at", "desc")
      .limit(options.limit)
      .execute();
    return rows.map((row) => ({ id: row.id }));
  }
  const query = sql`to_tsquery('simple', ${ts})`;
  const rows = await q
    .where(sql<SqlBool>`issues.search @@ ${query}`)
    .select([
      sql<number>`ts_rank_cd('{0.1, 0.2, 0.4, 1.0}', issues.search, ${query})`.as(
        "rank",
      ),
      sql<string>`case when to_tsvector('simple', issue_search_text.description) @@ ${query}
        then ts_headline('simple', issue_search_text.description, ${query}, ${SNIPPET})
        when to_tsvector('simple', issue_search_text.comment_text) @@ ${query}
        then ts_headline('simple', issue_search_text.comment_text, ${query}, ${SNIPPET})
        else null end`.as("snippet"),
    ])
    .orderBy(
      sql`case when upper(issues.key) = ${text.trim().toUpperCase()} then 0 else 1 end`,
    )
    .orderBy(
      sql`ts_rank_cd('{0.1, 0.2, 0.4, 1.0}', issues.search, ${query})`,
      "desc",
    )
    .orderBy("issues.updated_at", "desc")
    .limit(options.limit)
    .execute();
  return rows.map((row) => ({
    id: row.id,
    rank: Number(row.rank),
    ...(row.snippet
      ? {
          snippet: row.snippet
            .replaceAll(MARK_START, "**")
            .replaceAll(MARK_END, "**"),
        }
      : {}),
  }));
}

const REF_QUERY =
  /^([A-Za-z][A-Za-z0-9]{0,9}-(?:\d+|·[0-9A-Za-z_-]+))(?:\/(P\d+|P·[0-9A-Za-z_-]+)?)?$/i;

async function search(ctx: Ctx, args: Args): Promise<Perform> {
  const query = (str(args.query) ?? "").trim();
  const kinds = new Set(
    strings(args.kinds).length > 0 ? strings(args.kinds) : ["issue"],
  );
  const limit = typeof args.limit === "number" ? args.limit : 10;
  let projectId: string | undefined;
  if (str(args.project) && args.project !== "*") {
    const project = await projectRequired(ctx, str(args.project));
    if (isToolError(project)) return fail(project);
    projectId = project.id;
  }
  const issues: { issue: unknown; rank?: number; snippet?: string }[] = [];
  const seen = new Set<string>();
  // A query that parses as a reference puts that issue first.
  const asRef = REF_QUERY.exec(query);
  if (asRef && kinds.has("issue")) {
    const context = await issueContext(ctx, asRef[1]);
    if (
      !isToolError(context) &&
      (!projectId || context.project.id === projectId)
    ) {
      issues.push({ issue: await summarize(ctx, context) });
      seen.add(context.issue.id);
    }
  }
  if (kinds.has("issue")) {
    for (const hit of await searchIssues(ctx, query, { projectId, limit })) {
      if (seen.has(hit.id) || issues.length >= limit) continue;
      const summary = (await summaries(ctx, [hit.id])).at(0);
      if (!summary) continue;
      seen.add(hit.id);
      issues.push({
        issue: summary,
        ...(hit.rank !== undefined ? { rank: hit.rank } : {}),
        ...(hit.snippet ? { snippet: hit.snippet } : {}),
      });
    }
  }
  const plans = kinds.has("plan")
    ? await planSearch(ctx, query, { projectId, limit })
    : [];
  return ok({ issues: issues.slice(0, limit), plans });
}

// ---- Issue reads ----

type ListCursor = { at: string; id: string };

async function issueList(ctx: Ctx, args: Args): Promise<Perform> {
  const limit = typeof args.limit === "number" ? args.limit : 50;
  let project: ProjectRecord | undefined;
  if (args.project !== "*") {
    const found = await projectFor(ctx, str(args.project));
    if (isToolError(found)) return fail(found);
    project = found;
  }
  const projects = await workspaceProjects(ctx);
  const projectIds = project ? [project.id] : projects.map((row) => row.id);
  if (projectIds.length === 0) return ok({ issues: [] });
  const lagging = await indexBehind(
    ctx,
    projects.filter((row) => projectIds.includes(row.id)),
  );
  if (lagging) return fail(lagging);
  let q = ctx.deps.index
    .selectFrom("issues")
    .select(["issues.id", "issues.updated_at"])
    .where("issues.project_id", "in", projectIds);
  if (!args.includeArchived) q = q.where("issues.archived_at", "is", null);
  if (str(args.status)) {
    if (!project)
      return fail(invalid("status", "Name a project to filter by status."));
    const category = str(args.status)!.toUpperCase();
    if (
      ["BACKLOG", "UNSTARTED", "STARTED", "COMPLETED", "CANCELED"].includes(
        category,
      )
    )
      q = q.where("issues.status_category", "=", category);
    else {
      const status = resolveStatus(project, str(args.status)!);
      if (isToolError(status)) return fail(status);
      q = q.where("issues.status_id", "=", status.id);
    }
  }
  if (str(args.priority)) {
    const priority = priorityOf(args.priority);
    if (isToolError(priority)) return fail(priority);
    q = q.where("issues.priority", "=", priority);
  }
  if (str(args.assignee)) {
    if (args.assignee === "none")
      q = q.where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom("issue_assignees")
              .select("issue_id")
              .whereRef("issue_assignees.issue_id", "=", "issues.id"),
          ),
        ),
      );
    else {
      const member = resolveMember(
        ctx.session.workspace,
        str(args.assignee)!,
        ctx.session.agent.onBehalfOf,
      );
      if (isToolError(member)) return fail(member);
      q = q.where((eb) =>
        eb.exists(
          eb
            .selectFrom("issue_assignees")
            .select("issue_id")
            .whereRef("issue_assignees.issue_id", "=", "issues.id")
            .where("issue_assignees.address", "=", member.address),
        ),
      );
    }
  }
  // The agent as the summary reads it: none 30 minutes after its last report.
  const agent = liveAgentId(new Date(now()));
  if (args.agent === "me")
    q = q.where((eb) => eb(agent, "=", ctx.session.agent.id));
  else if (args.agent === "any") q = q.where((eb) => eb(agent, "is not", null));
  else if (args.agent === "none") q = q.where((eb) => eb(agent, "is", null));
  const labelNames = strings(args.labels);
  if (labelNames.length > 0) {
    if (!project)
      return fail(invalid("labels", "Name a project to filter by labels."));
    const ids = await labelIds(project, labelNames, "labels");
    if (isToolError(ids)) return fail(ids);
    for (const id of ids)
      q = q.where((eb) =>
        eb.exists(
          eb
            .selectFrom("issue_labels")
            .select("issue_id")
            .whereRef("issue_labels.issue_id", "=", "issues.id")
            .where("issue_labels.label_id", "=", id),
        ),
      );
  }
  if (str(args.parent)) {
    const parent = await issueContext(ctx, str(args.parent)!);
    if (isToolError(parent)) return fail(parent);
    q = q.where("issues.parent_id", "=", parent.issue.id);
  }
  if (str(args.initiative)) {
    const initiative = await resolveInitiative(
      ctx.deps.index,
      ctx.session.workspace.id,
      str(args.initiative)!,
    );
    if (isToolError(initiative)) return fail(initiative);
    q = q.where("issues.initiative_id", "=", initiative.id);
  }
  if (str(args.cycle)) {
    const ref = str(args.cycle)!;
    if (ref === "current") {
      const active = await activeCycles(ctx.deps.index, projectIds);
      if (active.length === 0)
        return fail(toolError("NOT_FOUND", { kind: "cycle", ref }));
      q = q.where((eb) =>
        eb.or(
          active.map((cycle) =>
            eb.and([
              eb("issues.project_id", "=", cycle.project_id),
              eb("issues.cycle_id", "=", cycle.id),
            ]),
          ),
        ),
      );
    } else {
      if (!project)
        return fail(invalid("cycle", "Name a project to filter by cycle."));
      const cycle = resolveCycle(project, ref);
      if (isToolError(cycle)) return fail(cycle);
      q = q.where("issues.cycle_id", "=", cycle.id);
    }
  }
  if (args.source === "native" || args.source === "github")
    q = q.where("issues.source", "=", args.source.toUpperCase());
  if (str(args.externalRef)) {
    const id = await issueOfRef(
      ctx.deps.db,
      ctx.session.workspace.id,
      str(args.externalRef)!,
    );
    if (!id) return ok({ issues: [] });
    q = q.where("issues.id", "=", id);
  }
  const query = str(args.query)?.trim();
  if (query) {
    const ts = tsQuery(query);
    if (!ts) return ok({ issues: [] });
    q = fullTextAvailable()
      ? q.where(sql<SqlBool>`issues.search @@ to_tsquery('simple', ${ts})`)
      : q.where((eb) =>
          eb.or([
            eb("issues.title", "ilike", `%${query}%`),
            eb("issues.key", "ilike", `%${query}%`),
          ]),
        );
  }
  if (str(args.cursor)) {
    let cursor: ListCursor;
    try {
      cursor = JSON.parse(
        Buffer.from(str(args.cursor)!, "base64url").toString(),
      ) as ListCursor;
    } catch {
      return fail(
        invalid("cursor", "Pass the nextCursor of the previous page."),
      );
    }
    q = q.where((eb) =>
      eb.or([
        eb("issues.updated_at", "<", new Date(cursor.at)),
        eb.and([
          eb("issues.updated_at", "=", new Date(cursor.at)),
          eb("issues.id", "<", cursor.id),
        ]),
      ]),
    );
  }
  const rows = await q
    .orderBy("issues.updated_at", "desc")
    .orderBy("issues.id", "desc")
    .limit(limit + 1)
    .execute();
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return ok({
    issues: await summaries(
      ctx,
      page.map((row) => row.id),
    ),
    ...(rows.length > limit && last
      ? {
          nextCursor: Buffer.from(
            JSON.stringify({
              at: new Date(last.updated_at as never).toISOString(),
              id: last.id,
            }),
          ).toString("base64url"),
        }
      : {}),
    ...(project
      ? {
          statuses: project.statuses.map((status) => ({
            id: status.id,
            name: status.name,
            category: status.category.toLowerCase(),
          })),
        }
      : {}),
  });
}

async function issueGet(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await issueContext(ctx, str(args.issue)!);
  if (isToolError(context)) return fail(context);
  const { issue } = context;
  const { workspace, agent } = ctx.session;
  const caller = agent.onBehalfOf;
  const summary = await summarize(ctx, context);
  const origin = await originOfIssue(ctx.deps.db, issue.id);

  const relations: {
    kind: string;
    issue: { id: string; ref?: string; title: string };
  }[] = [];
  const related = async (id: string) => {
    const other = await loadIssue(ctx.deps.read, id);
    const project = other
      ? await loadProject(ctx.deps.read, other.state.projectId)
      : undefined;
    return {
      id,
      ...(other && project
        ? { ref: issueRef(project.key, other.state.number, id) }
        : {}),
      title: other?.state.title ?? "An issue you can't see",
    };
  };
  for (const relation of issue.state.relations)
    relations.push({
      kind: relation.kind.toLowerCase(),
      issue: await related(relation.targetIssueId),
    });
  const incoming = await ctx.deps.index
    .selectFrom("issue_relations")
    .select(["issue_id", "kind"])
    .where("target_issue_id", "=", issue.id)
    .execute();
  const reverse: Record<string, string> = {
    BLOCKS: "blocked_by",
    DUPLICATES: "duplicate_of",
    RELATES: "relates",
  };
  for (const row of incoming)
    relations.push({
      kind: reverse[row.kind] ?? row.kind.toLowerCase(),
      issue: await related(row.issue_id),
    });

  const usedBy = await ctx.deps.index
    .selectFrom("plan_attachments")
    .select(["attachment_id", "plan_id"])
    .where("issue_id", "=", issue.id)
    .execute();

  const commentsLimit =
    typeof args.commentsLimit === "number" ? args.commentsLimit : 50;
  const before = str(args.commentsBefore);
  // A comment id cuts in document order, so comments that share the
  // boundary's time aren't skipped; anything else is a time.
  const cut = before
    ? issue.state.comments.findIndex((comment) => comment.id === before)
    : -1;
  const beforeAt = before && cut < 0 ? before : undefined;
  type StoredComment = (typeof issue.state.comments)[number];
  const line = (comment: StoredComment) => ({
    id: comment.id,
    author: actorText(workspace, comment.author, caller),
    body: comment.redactedAt ? "(removed)" : comment.body,
    createdAt: comment.createdAt,
  });
  // Threads: a page of top-level comments, each with its replies (one level).
  const comments = issue.state.comments
    .filter(
      (comment, index) =>
        !comment.deletedAt &&
        !comment.parentId &&
        (cut < 0 || index < cut) &&
        (!beforeAt || comment.createdAt < beforeAt),
    )
    .slice(-commentsLimit)
    .map((comment) => ({
      ...line(comment),
      replies: issue.state.comments
        .filter((reply) => reply.parentId === comment.id && !reply.deletedAt)
        .map(line),
    }));

  const activityLimit =
    typeof args.activityLimit === "number" ? args.activityLimit : 20;
  let activityQuery = ctx.deps.index
    .selectFrom("activity")
    .select([
      "id",
      "type",
      "at",
      "actor_address",
      "actor_kind",
      "actor_label",
      "agent_id",
      "summary",
    ])
    .where("issue_id", "=", issue.id);
  const activityBefore = str(args.activityBefore);
  if (activityBefore) {
    // `<time>~<id>` from activityNextBefore, or a bare time: rows that share
    // the boundary's time stay on the next page.
    const cut = activityBefore.indexOf("~");
    const at = new Date(
      cut < 0 ? activityBefore : activityBefore.slice(0, cut),
    );
    const id = cut < 0 ? "" : activityBefore.slice(cut + 1);
    if (Number.isNaN(at.getTime()))
      return fail(
        invalid(
          "activityBefore",
          "Send activityNextBefore from the last iy_issue_get, or an ISO time.",
        ),
      );
    activityQuery = activityQuery.where((eb) =>
      id
        ? eb.or([
            eb("at", "<", at),
            eb.and([eb("at", "=", at), eb("id", "<", id)]),
          ])
        : eb("at", "<", at),
    );
  }
  const activityRows = await activityQuery
    .orderBy("at", "desc")
    .orderBy("id", "desc")
    .limit(activityLimit + 1)
    .execute();
  const activityPage = activityRows.slice(0, activityLimit).reverse();
  const activity = activityPage.map((row) => {
    const agentEntry = row.agent_id
      ? workspace.agents.find((entry) => entry.id === row.agent_id)
      : undefined;
    const who = agentEntry
      ? actorText(workspace, {
          appKey: agentEntry.appKey,
          label: row.actor_label,
        })
      : row.actor_kind === "BOT"
        ? "Automation"
        : personName(workspace, row.actor_address);
    return {
      type: row.type,
      at: new Date(row.at).toISOString(),
      summary: `${who}: ${row.type.replace(/_/g, " ")}`,
    };
  });

  return ok({
    issue: {
      ...summary,
      ...(origin ? { origin } : {}),
      description: issue.state.description,
      relations,
      links: issue.state.links.map((link) => ({
        kind: link.kind.toLowerCase(),
        key: link.key,
        ...(link.url ? { url: link.url } : {}),
        ...(link.title ? { title: link.title } : {}),
      })),
      attachments: issue.state.attachments.map((attachment) => ({
        id: attachment.id,
        name: attachment.name,
        mimeType: attachment.mimeType,
        plans: usedBy
          .filter((row) => row.attachment_id === attachment.id)
          .map((row) => row.plan_id),
      })),
      comments,
      activity,
    },
    ...(activityRows.length > activityLimit && activityPage[0]
      ? {
          activityNextBefore: `${new Date(activityPage[0].at).toISOString()}~${activityPage[0].id}`,
        }
      : {}),
  });
}

// ---- Issue writes ----

/**
 * 10 "External refs": the issue that holds `ref`, as a create's result, or
 * the error a held ref gives; undefined when the ref is free.
 */
function indexedIssue(ctx: Ctx, id: string) {
  return ctx.deps.index
    .selectFrom("issues")
    .select("project_id")
    .where("id", "=", id)
    .executeTakeFirst();
}

async function heldRef(ctx: Ctx, ref: string): Promise<Perform | undefined> {
  const holder = await refHolder(ctx.deps.db, {
    workspaceId: ctx.session.workspace.id,
    ref,
    live: (id) =>
      liveness(id, {
        issue: (issueId) =>
          loadIssue({ get: (id) => ctx.deps.read.find(id) }, issueId),
        indexed: async (issueId) =>
          (await indexedIssue(ctx, issueId)) !== undefined,
      }),
    now: new Date(),
  });
  if (holder.kind === "free") return undefined;
  if (holder.kind === "pending") return fail(refPending());
  const context = await issueContext(ctx, holder.issueId);
  if (isToolError(context)) {
    // "In use" only for an issue the index puts in a project the caller
    // can't see; otherwise the issue's read failed.
    const row = await indexedIssue(ctx, holder.issueId);
    const hidden =
      row &&
      !(await workspaceProjects(ctx)).some(
        (project) => project.id === row.project_id,
      );
    return fail(hidden ? refInUse() : refUnreadable());
  }
  return ok({
    issue: await summarize(ctx, context),
    published: false,
    existing: true,
    applied: [],
    failed: [],
  });
}

export async function issueCreate(
  ctx: Ctx,
  args: Args,
  tops?: ColumnTops,
): Promise<Perform> {
  const externalRef = str(args.externalRef);
  let origin: Origin | undefined;
  if (args.origin !== undefined) {
    if (!externalRef)
      return fail(
        invalid("origin", "origin needs externalRef. Give both, or neither."),
      );
    const parsedOrigin = parseOrigin(args.origin as Record<string, unknown>);
    if (isToolError(parsedOrigin)) return fail(parsedOrigin);
    origin = parsedOrigin;
  }
  if (externalRef) {
    const held = await heldRef(ctx, externalRef);
    if (held) return held;
  }
  const project = await projectRequired(ctx, str(args.project));
  if (isToolError(project)) return fail(project);
  if (project.archivedAt)
    return fail(
      denied("archived", "This project is archived. Pick another project."),
    );
  const status = str(args.status)
    ? resolveStatus(project, str(args.status)!)
    : resolveStatus(project, "unstarted");
  if (isToolError(status)) return fail(status);
  const priority =
    args.priority === undefined ? "NONE" : priorityOf(args.priority);
  if (isToolError(priority)) return fail(priority);
  const assignees = [];
  for (const ref of strings(args.assignees)) {
    const member = resolveMember(
      ctx.session.workspace,
      ref,
      ctx.session.agent.onBehalfOf,
    );
    if (isToolError(member)) return fail(member);
    assignees.push({ address: member.address });
  }
  const labels = await labelIds(project, strings(args.labels), "labels", ctx);
  if (isToolError(labels)) return fail(labels);
  const startDate =
    args.startDate === undefined ? null : dateOf(args.startDate, "startDate");
  if (isToolError(startDate)) return fail(startDate);
  const dueDate =
    args.dueDate === undefined ? null : dateOf(args.dueDate, "dueDate");
  if (isToolError(dueDate)) return fail(dueDate);
  let parentId: string | null = null;
  if (str(args.parent)) {
    const parent = await issueContext(ctx, str(args.parent)!);
    if (isToolError(parent)) return fail(parent);
    parentId = parent.issue.id;
  }
  let cycleId: string | null = null;
  if (str(args.cycle)) {
    const cycle = resolveCycle(project, str(args.cycle)!);
    if (isToolError(cycle)) return fail(cycle);
    cycleId = cycle.id;
  }
  let initiativeId: string | null = null;
  if (str(args.initiative)) {
    const initiative = await resolveLinkedInitiative(
      ctx.deps.index,
      ctx.session.workspace.id,
      str(args.initiative)!,
      project.id,
    );
    if (isToolError(initiative)) return fail(initiative);
    initiativeId = initiative.id;
  }
  const links = [];
  for (const [index, target] of (Array.isArray(args.links)
    ? args.links
    : []
  ).entries()) {
    const link = linkTarget(target as Record<string, unknown>, hostsOf(ctx));
    if (isToolError(link))
      return fail({ ...link, details: { ...link.details, index } });
    links.push(link);
  }
  // 10 "Relations on create": every target resolves before anything is written.
  const related: { kind: string; targetId: string }[] = [];
  for (const [index, item] of (Array.isArray(args.relations)
    ? (args.relations as { kind: string; target: string }[])
    : []
  ).entries()) {
    const atIndex = (error: ToolError) =>
      fail({ ...error, details: { ...error.details, index } });
    if (externalRef && item.target.trim() === `${EXT_PREFIX}${externalRef}`)
      return atIndex(invalid("relations", "An issue can't relate to itself."));
    const target = await issueContext(ctx, item.target);
    if (isToolError(target)) return atIndex(target);
    const archived = archivedTarget(target);
    if (archived) return atIndex(archived);
    related.push({ kind: item.kind, targetId: target.issue.id });
  }
  const publish = publishDecision(
    project,
    ctx.session.agent,
    typeof args.publish === "boolean" ? args.publish : undefined,
  );
  if (isToolError(publish)) return fail(publish);
  const at = now();
  const files = attachmentActions(undefined, args.attachments, at);
  if (isToolError(files)) return fail(files);

  const { workspace } = ctx.session;
  const draft = await draftDocument(
    ctx,
    "issueyard/issue",
    issuePolicy(workspace.rosters, workspace.switchboard.address ?? ""),
  );
  const id = draft.document.header.id;
  const relations = new Map<string, StoredRelation>();
  for (const { kind, targetId } of related) {
    const stored = storedRelation(kind, id, targetId);
    relations.set(
      `${stored.documentId} ${stored.kind} ${stored.targetIssueId}`,
      stored,
    );
  }
  const actions: Action[] = [
    Issue.actions.initIssue({
      projectId: project.id,
      title: str(args.title)!.trim(),
      description: str(args.description) ?? "",
      revisionId: revisionIdOf(ctx, generateId),
      statusId: status.id,
      sortKey: await topSortKey(ctx, project.id, status.id, tops),
      priority,
      source: "NATIVE",
      assignees,
      labelIds: labels,
      estimate: typeof args.estimate === "number" ? args.estimate : null,
      startDate,
      dueDate,
      cycleId,
      initiativeId,
      parentId,
      actorLabel: ctx.session.label ?? null,
      at,
    }),
    ...links.map((link) =>
      Issue.actions.addLink({
        id: generateId(),
        kind: link.kind,
        key: link.key,
        url: link.url,
        title: link.title,
        source: "AGENT",
        closing: link.kind === "PULL_REQUEST" ? true : null,
        at,
      }),
    ),
    ...[...relations.values()]
      .filter((stored) => stored.documentId === id)
      .map((stored) => addRelation(stored, at)),
    ...files,
    ...(publish.publish && publish.repositoryId
      ? [
          Issue.actions.requestPublish({
            repositoryId: publish.repositoryId,
            at,
          }),
        ]
      : []),
  ];
  const onTargets = [...relations.values()]
    .filter((stored) => stored.documentId !== id)
    .map((stored) => ({
      documentId: stored.documentId,
      action: addRelation(stored, at),
    }));
  const sign = [...onDocument(id, actions), ...onTargets];
  return prepare(ctx, "iy_issue_create", args, sign, {
    created: [draft],
    extra: {
      issueId: id,
      published: publish.publish,
      ...(publish.reason ? { publishReason: publish.reason } : {}),
      existing: false,
    },
    ...(externalRef
      ? {
          claim: {
            ref: externalRef,
            issueId: id,
            projectId: project.id,
            ...(origin ? { origin } : {}),
          },
        }
      : {}),
    ...(tops ? { many: true as const } : {}),
  });
}

async function writableIssue(
  ctx: Ctx,
  args: Args,
  commentsAllowed = false,
): Promise<IssueContext | ToolError> {
  const context = await issueContext(ctx, str(args.issue)!);
  if (isToolError(context)) return context;
  return archivedDenial(context, commentsAllowed) ?? context;
}

async function issueUpdate(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await writableIssue(ctx, args);
  if (isToolError(context)) return fail(context);
  const { issue, project } = context;
  const state = issue.state;
  const at = now();
  const actions: Action[] = [];
  const fields: string[] = [];
  let status;
  if (typeof args.title === "string" && args.title.trim() !== state.title) {
    fields.push("title");
    actions.push(Issue.actions.setTitle({ title: args.title, at }));
  }
  if (typeof args.description === "string") {
    const expected = str(args.expectedRevision);
    if (!expected)
      return fail(
        invalid(
          "expectedRevision",
          "Pass the descriptionRevisionId that iy_issue_get returned with the new description.",
        ),
      );
    if (expected !== state.descriptionRevisionId)
      return fail({
        code: "stale_revision",
        message:
          "The description changed since you read it. Read the issue again with iy_issue_get and reapply your change.",
        details: { expected, actual: state.descriptionRevisionId },
      });
    fields.push("description");
    actions.push(
      Issue.actions.setDescription({
        description: args.description,
        expectedRevisionId: expected,
        revisionId: revisionIdOf(ctx, generateId),
        at,
      }),
    );
  }
  if (str(args.status)) {
    const found = resolveStatus(project, str(args.status)!);
    if (isToolError(found)) return fail(found);
    status = found;
    if (found.id !== state.statusId) {
      fields.push("status");
      actions.push(
        Issue.actions.setStatus({
          statusId: found.id,
          sortKey: await topSortKey(ctx, project.id, found.id),
          at,
        }),
      );
    }
  }
  if (args.priority !== undefined) {
    const priority = priorityOf(args.priority);
    if (isToolError(priority)) return fail(priority);
    if (priority !== state.priority) {
      fields.push("priority");
      actions.push(Issue.actions.setPriority({ priority, at }));
    }
  }
  for (const [field, adding] of [
    ["addAssignees", true],
    ["removeAssignees", false],
  ] as const) {
    for (const ref of strings(args[field])) {
      const member = resolveMember(
        ctx.session.workspace,
        ref,
        ctx.session.agent.onBehalfOf,
      );
      if (isToolError(member))
        return fail({ ...member, details: { ...member.details, field } });
      const has = state.assignees.some(
        (assignee) => assignee.address === member.address,
      );
      if (has === adding) continue;
      fields.push("assignees");
      actions.push(
        adding
          ? Issue.actions.addAssignee({ address: member.address, at })
          : Issue.actions.removeAssignee({ address: member.address, at }),
      );
    }
  }
  for (const [field, adding] of [
    ["addLabels", true],
    ["removeLabels", false],
  ] as const) {
    const ids = await labelIds(project, strings(args[field]), field, ctx);
    if (isToolError(ids)) return fail(ids);
    for (const labelId of ids) {
      if (state.labelIds.includes(labelId) === adding) continue;
      fields.push("labels");
      actions.push(
        adding
          ? Issue.actions.addLabel({ labelId, at })
          : Issue.actions.removeLabel({ labelId, at }),
      );
    }
  }
  if (
    args.estimate !== undefined &&
    (args.estimate ?? null) !== state.estimate
  ) {
    fields.push("estimate");
    actions.push(
      Issue.actions.setEstimate({
        estimate: (args.estimate as number | null) ?? null,
        at,
      }),
    );
  }
  if (args.startDate !== undefined || args.dueDate !== undefined) {
    const startDate =
      args.startDate === undefined
        ? (state.startDate ?? null)
        : dateOf(args.startDate, "startDate");
    if (isToolError(startDate)) return fail(startDate);
    const dueDate =
      args.dueDate === undefined
        ? (state.dueDate ?? null)
        : dateOf(args.dueDate, "dueDate");
    if (isToolError(dueDate)) return fail(dueDate);
    if (
      startDate !== (state.startDate ?? null) ||
      dueDate !== (state.dueDate ?? null)
    ) {
      fields.push("dates");
      actions.push(Issue.actions.setDates({ startDate, dueDate, at }));
    }
  }
  if (args.cycle !== undefined) {
    let cycleId: string | null = null;
    if (args.cycle !== null) {
      const cycle = resolveCycle(project, str(args.cycle)!);
      if (isToolError(cycle)) return fail(cycle);
      cycleId = cycle.id;
    }
    if (cycleId !== (state.cycleId ?? null)) {
      fields.push("cycle");
      actions.push(Issue.actions.setCycle({ cycleId, at }));
    }
  }
  if (args.initiative !== undefined) {
    let initiativeId: string | null = null;
    if (args.initiative !== null) {
      const initiative = await resolveLinkedInitiative(
        ctx.deps.index,
        ctx.session.workspace.id,
        str(args.initiative)!,
        project.id,
      );
      if (isToolError(initiative)) return fail(initiative);
      initiativeId = initiative.id;
    }
    if (initiativeId !== (state.initiativeId ?? null)) {
      fields.push("initiative");
      actions.push(Issue.actions.setInitiative({ initiativeId, at }));
    }
  }
  if (args.parent !== undefined) {
    let parentId: string | null = null;
    if (args.parent !== null) {
      const parent = await issueContext(ctx, str(args.parent)!);
      if (isToolError(parent)) return fail(parent);
      parentId = parent.issue.id;
    }
    if (parentId !== (state.parentId ?? null)) {
      fields.push("parent");
      actions.push(Issue.actions.setParent({ parentId, at }));
    }
  }
  const files = attachmentActions(issue, args.attachments, at);
  if (isToolError(files)) return fail(files);
  if (files.length > 0) {
    fields.push("attachments");
    actions.push(...files);
  }
  const removeIds = strings(args.removeAttachmentIds);
  if (removeIds.length > 0) {
    const used = await ctx.deps.index
      .selectFrom("plan_attachments")
      .select("attachment_id")
      .where("issue_id", "=", issue.id)
      .where("attachment_id", "in", removeIds)
      .execute();
    if (used.length > 0)
      return fail(
        denied(
          "used_by_plan",
          "A plan of this issue uses this file. Remove it from the plan first.",
          {
            attachmentIds: used.map((row) => row.attachment_id),
          },
        ),
      );
    for (const id of removeIds) {
      if (!state.attachments.some((attachment) => attachment.id === id))
        return fail(toolError("NOT_FOUND", { kind: "attachment", ref: id }));
      fields.push("attachments");
      actions.push(Issue.actions.removeAttachment({ id, at }));
    }
  }
  const posting = postingDenial({
    tool: "iy_issue_update",
    agent: ctx.session.agent,
    issue,
    project,
    fields: [...new Set(fields)],
    status,
  });
  if (posting) return fail(posting);
  if (actions.length === 0)
    return ok({
      issue: await summarize(ctx, context),
      applied: [],
      failed: [],
    });
  return prepare(ctx, "iy_issue_update", args, onDocument(issue.id, actions), {
    extra: { issueId: issue.id },
  });
}

/** Maps an issue's status and labels into another project (05 "Move to another project"). */
function mapped(issue: IssueRecord, from: ProjectRecord, to: ProjectRecord) {
  const current = from.statuses.find(
    (status) => status.id === issue.state.statusId,
  );
  const status =
    to.statuses.find(
      (entry) =>
        current && entry.name.toLowerCase() === current.name.toLowerCase(),
    ) ??
    to.statuses.find(
      (entry) => entry.category === current?.category && entry.isDefault,
    ) ??
    to.statuses.find((entry) => entry.isDefault)!;
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const id of issue.state.labelIds) {
    const label = from.labels.find((entry) => entry.id === id);
    if (!label) continue;
    const match = to.labels.find(
      (entry) => entry.name.toLowerCase() === label.name.toLowerCase(),
    );
    if (match) kept.push(match.id);
    else dropped.push(label.name);
  }
  return { statusId: status.id, labelIds: kept, dropped };
}

async function issueMove(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await writableIssue(ctx, args);
  if (isToolError(context)) return fail(context);
  const target = await projectRequired(ctx, str(args.project));
  if (isToolError(target)) return fail(target);
  if (target.id === context.project.id)
    return fail(invalid("project", `The issue is already in ${target.key}.`));
  if (target.archivedAt)
    return fail(denied("archived", "That project is archived."));
  const posting = postingDenial({
    tool: "iy_issue_move",
    agent: ctx.session.agent,
    issue: context.issue,
    project: context.project,
  });
  if (posting) return fail(posting);
  // The issue first, then its sub-issues, each after its parent.
  const order: IssueRecord[] = [context.issue];
  for (let index = 0; index < order.length; index++) {
    const children = await ctx.deps.index
      .selectFrom("issues")
      .select("id")
      .where("parent_id", "=", order[index].id)
      .execute();
    for (const child of children) {
      const loaded = await loadIssue(ctx.deps.read, child.id);
      if (loaded && !order.some((entry) => entry.id === loaded.id))
        order.push(loaded);
    }
  }
  const at = now();
  const dropped = new Set<string>();
  const sign = [];
  for (const [index, issue] of order.entries()) {
    const from =
      issue.state.projectId === context.project.id
        ? context.project
        : await loadProject(ctx.deps.read, issue.state.projectId);
    if (!from) continue;
    const map = mapped(issue, from, target);
    let statusId = map.statusId;
    let labels = map.labelIds;
    if (index === 0 && str(args.status)) {
      const status = resolveStatus(target, str(args.status)!);
      if (isToolError(status)) return fail(status);
      statusId = status.id;
    }
    if (index === 0 && Array.isArray(args.labels)) {
      const ids = await labelIds(target, strings(args.labels), "labels", ctx);
      if (isToolError(ids)) return fail(ids);
      labels = ids;
    } else map.dropped.forEach((name) => dropped.add(name));
    sign.push({
      documentId: issue.id,
      action: Issue.actions.moveToProject({
        projectId: target.id,
        statusId,
        labelIds: labels,
        parentId: index === 0 ? null : issue.state.parentId,
        at,
      }),
    });
  }
  return prepare(ctx, "iy_issue_move", args, sign, {
    extra: { issueId: context.issue.id, droppedLabels: [...dropped] },
  });
}

function hostsOf(ctx: Ctx): string[] {
  return ctx.session.workspace.githubConnections.map((connection) =>
    connection.host.toLowerCase(),
  );
}

async function issueLink(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await writableIssue(ctx, args);
  if (isToolError(context)) return fail(context);
  const link = linkTarget(args.target as Record<string, unknown>, hostsOf(ctx));
  if (isToolError(link)) return fail(link);
  const posting = postingDenial({
    tool: "iy_issue_link",
    agent: ctx.session.agent,
    ...context,
  });
  if (posting) return fail(posting);
  const exists = context.issue.state.links.some(
    (entry) => entry.kind === link.kind && entry.key === link.key,
  );
  if (exists)
    return ok({
      issue: await summarize(ctx, context),
      applied: [],
      failed: [],
    });
  const action = Issue.actions.addLink({
    id: generateId(),
    kind: link.kind,
    key: link.key,
    url: link.url,
    title: link.title,
    source: "AGENT",
    closing: link.kind === "PULL_REQUEST" ? true : null,
    at: now(),
  });
  return prepare(
    ctx,
    "iy_issue_link",
    args,
    onDocument(context.issue.id, [action]),
    {
      extra: { issueId: context.issue.id },
    },
  );
}

async function issueUnlink(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await writableIssue(ctx, args);
  if (isToolError(context)) return fail(context);
  const kind = str(args.kind)!.toUpperCase();
  const key = str(args.key)!.trim().toLowerCase();
  const link = context.issue.state.links.find(
    (entry) => entry.kind === kind && entry.key.toLowerCase() === key,
  );
  if (!link)
    return ok({
      issue: await summarize(ctx, context),
      applied: [],
      failed: [],
    });
  return prepare(
    ctx,
    "iy_issue_unlink",
    args,
    onDocument(context.issue.id, [
      Issue.actions.removeLink({ id: link.id, at: now() }),
    ]),
    {
      extra: { issueId: context.issue.id },
    },
  );
}

type StoredRelation = {
  documentId: string;
  kind: "BLOCKS" | "DUPLICATES" | "RELATES";
  targetIssueId: string;
};

/**
 * Where a relation of `iy_issue_relate`'s `kind` lives: `blocked_by` and
 * `duplicate_of` on the target, as its `BLOCKS` or `DUPLICATES`.
 */
function storedRelation(
  kind: string,
  issueId: string,
  targetId: string,
): StoredRelation {
  if (kind === "blocked_by" || kind === "duplicate_of")
    return {
      documentId: targetId,
      kind: kind === "blocked_by" ? "BLOCKS" : "DUPLICATES",
      targetIssueId: issueId,
    };
  return {
    documentId: issueId,
    kind:
      kind === "relates"
        ? "RELATES"
        : kind === "duplicates"
          ? "DUPLICATES"
          : "BLOCKS",
    targetIssueId: targetId,
  };
}

/**
 * 10 `iy_issue_relate` and "Relations on create": a target archived, or in an
 * archived project, takes no new relation.
 */
function archivedTarget({
  issue,
  project,
}: IssueContext): ToolError | undefined {
  if (project.archivedAt)
    return denied(
      "archived",
      "The target issue's project is archived. Relate to an issue of an active project.",
    );
  if (issue.state.archivedAt)
    return denied(
      "archived",
      "The target issue is archived. A member can restore it in Connect.",
    );
  return undefined;
}

function addRelation(stored: StoredRelation, at: string): Action {
  return Issue.actions.addRelation({
    id: generateId(),
    kind: stored.kind,
    targetIssueId: stored.targetIssueId,
    at,
  });
}

async function issueRelate(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await writableIssue(ctx, args);
  if (isToolError(context)) return fail(context);
  const other = await issueContext(ctx, str(args.target)!);
  if (isToolError(other)) return fail(other);
  if (other.issue.id === context.issue.id)
    return fail(invalid("target", "An issue can't relate to itself."));
  // 10 `iy_issue_relate`: adding refuses an archived target; removing doesn't.
  const archived = args.remove === true ? undefined : archivedTarget(other);
  if (archived) return fail(archived);
  const stored = storedRelation(
    str(args.kind)!,
    context.issue.id,
    other.issue.id,
  );
  const source =
    stored.documentId === context.issue.id ? context.issue : other.issue;
  const existing = source.state.relations.find(
    (relation) =>
      relation.kind === stored.kind &&
      relation.targetIssueId === stored.targetIssueId,
  );
  const at = now();
  let action: Action | undefined;
  if (args.remove === true) {
    if (existing)
      action = Issue.actions.removeRelation({ id: existing.id, at });
  } else if (!existing) {
    action = addRelation(stored, at);
  }
  if (!action)
    return ok({
      issue: await summarize(ctx, context),
      applied: [],
      failed: [],
    });
  return prepare(
    ctx,
    "iy_issue_relate",
    args,
    onDocument(source.id, [action]),
    {
      extra: { issueId: context.issue.id },
    },
  );
}

/** A link as the URL parser writes it, or as sent when it doesn't parse. */
function normalizedUrl(raw: string): string {
  try {
    return new URL(raw).href;
  } catch {
    return raw;
  }
}

/**
 * `session` of `iy_issue_set_agent`, checked: the id and link the agent
 * sent, and its tool. A tool the agent names wins; else the session keeps
 * the tool it has, and only one without a tool takes the MCP client's name.
 */
function agentSessionOf(
  ctx: Ctx,
  args: Args,
  known: (sessionId: string | null) => string | null | undefined,
):
  | { sessionId: string | null; tool: string | null; url: string | null }
  | ToolError {
  const session =
    typeof args.session === "object" && args.session !== null
      ? (args.session as Record<string, unknown>)
      : {};
  const sessionId = str(session.id)?.trim() || null;
  if (sessionId !== null && !isSessionId(sessionId))
    return invalid(
      "session.id",
      "session.id has 1 to 128 letters, digits, dots, dashes and underscores, and starts with a letter or digit.",
    );
  const tool =
    normalizeTool(str(session.tool)) ??
    known(sessionId) ??
    normalizeTool(ctx.session.origin?.client);
  const raw = str(session.url)?.trim() || null;
  const url = raw === null ? null : normalizedUrl(raw);
  if (url !== null && !isSessionUrl(url, tool))
    return invalid(
      "session.url",
      `session.url must be an https link, or a thread link of the tool you run in (vetra://threads/<environmentId>/<threadId> for vetra-code, t3code://threads/<a>/<b> for t3-code), of at most ${URL_MAX} characters.`,
    );
  return { sessionId, tool, url };
}

/** The keepalive's answer for a session that isn't stored working: the bridge stops keeping it. */
const notWorking = () =>
  toolError(
    "not_found",
    { kind: "agent_session" },
    "This session isn't working on the issue, so there is nothing to keep live.",
  );

/**
 * 10 "Agent sessions". A report that changes nothing writes only once the
 * session had no update for AGENT_REFRESH_MS, so it stays live while its
 * agent reports. The bridge's own calls (`session.keepalive`) touch only
 * the session they name: `working: true` refreshes it the same way while it
 * is stored working, also when it reads silent, and never starts one or
 * brings a finished one back. Only an agent finishes a session: the bridges
 * of v1.0.12 and v1.0.13 send `working: false` when they close, which says
 * nothing about their agent, so it changes nothing.
 */
async function issueSetAgent(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await writableIssue(ctx, args);
  if (isToolError(context)) return fail(context);
  const posting = postingDenial({
    tool: "iy_issue_set_agent",
    agent: ctx.session.agent,
    ...context,
  });
  if (posting) return fail(posting);
  const state = context.issue.state;
  const agentId = ctx.session.agent.id;
  const rowOf = (sessionId: string | null) =>
    holdsSessions(state)
      ? state.agents.find((entry) => isSession(entry, agentId, sessionId))
      : undefined;
  const session = agentSessionOf(ctx, args, (id) => rowOf(id)?.tool);
  if (isToolError(session)) return fail(session);
  const note = str(args.note)?.trim().slice(0, 200) || null;
  const { host = null, cwd = null } = ctx.session.origin ?? {};
  const keepalive = ctx.session.keepalive === true;
  const unchanged = async () =>
    ok({ issue: await summarize(ctx, context), applied: [], failed: [] });
  if (keepalive && args.working !== true) return unchanged();
  const at = now();
  const live = <T extends Pick<AgentSessionRow, "state" | "updatedAt">>(
    row: T | undefined,
  ): row is T => row?.state === "WORKING" && !isStaleAt(row, at);
  const due = (row: Pick<AgentSessionRow, "updatedAt">) =>
    Date.parse(at) - Date.parse(row.updatedAt) >= AGENT_REFRESH_MS;
  const actions: Action[] = [];
  if (!holdsSessions(state)) {
    // An issue still at Issue v1 holds one agent: its reducer stores the
    // agent of SET_AGENT, since `at`, and drops the session; CLEAR_AGENT
    // clears it.
    const current = sessionsOf(state)[0];
    const mine = current?.agentId === agentId ? current : undefined;
    if (args.working === true) {
      if (keepalive && !mine) return fail(notWorking());
      const kept = keepalive ? (mine?.note ?? null) : note;
      if (!live(mine) || (mine.note ?? null) !== kept || due(mine))
        actions.push(
          Issue.actions.setAgent({ id: generateId(), agentId, note: kept, at }),
        );
    } else if (mine) {
      // Only this agent's own marker: another agent may still be working.
      actions.push(Issue.actions.clearAgent({ id: mine.id, at }));
    }
  } else {
    const row = rowOf(session.sessionId);
    if (args.working === true && keepalive) {
      if (row?.state !== "WORKING") return fail(notWorking());
      // The row's own fields: SET_AGENT replaces the note.
      if (due(row))
        actions.push(
          Issue.actions.setAgent({
            id: generateId(),
            agentId,
            sessionId: row.sessionId ?? null,
            note: row.note ?? null,
            tool: row.tool ?? null,
            host: row.host ?? null,
            cwd: row.cwd ?? null,
            url: row.url ?? null,
            at,
          }),
        );
    } else if (args.working === true) {
      const meta = { tool: session.tool, host, cwd, url: session.url };
      const same =
        live(row) &&
        !due(row) &&
        (row.note ?? null) === note &&
        (Object.keys(meta) as (keyof typeof meta)[]).every(
          (key) => meta[key] === null || (row[key] ?? null) === meta[key],
        );
      if (!same)
        actions.push(
          Issue.actions.setAgent({
            id: generateId(),
            agentId,
            sessionId: session.sessionId,
            note,
            ...meta,
            at,
          }),
        );
    } else {
      // Only this agent's own sessions: other agents may still be working.
      // With no session id, every one of them finishes; with an id that
      // names no working session, the one that never gave an id does.
      const working = state.agents.filter(
        (entry) => entry.agentId === agentId && entry.state === "WORKING",
      );
      const named = row?.state === "WORKING" ? [row] : [];
      const finished =
        session.sessionId === null
          ? working
          : named.length > 0
            ? named
            : working.filter((entry) => (entry.sessionId ?? null) === null);
      for (const entry of finished)
        actions.push(
          Issue.actions.setAgent({
            id: generateId(),
            agentId,
            sessionId: entry.sessionId ?? null,
            state: "FINISHED",
            ...(note !== null ? { note } : {}),
            at,
          }),
        );
    }
  }
  if (actions.length === 0) return unchanged();
  return prepare(
    ctx,
    "iy_issue_set_agent",
    args,
    onDocument(context.issue.id, actions),
    {
      extra: { issueId: context.issue.id },
    },
  );
}

async function commentAdd(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await writableIssue(ctx, args, true);
  if (isToolError(context)) return fail(context);
  const internal = args.internal !== false;
  const posting = postingDenial({
    tool: "iy_comment_add",
    agent: ctx.session.agent,
    ...context,
    internal,
  });
  if (posting) return fail(posting);
  const parentId = str(args.parentCommentId);
  const parent = parentId
    ? context.issue.state.comments.find(
        (comment) => comment.id === parentId && !comment.deletedAt,
      )
    : undefined;
  if (parentId && !parent)
    return fail(
      toolError("COMMENT_NOT_FOUND", { kind: "comment", ref: parentId }),
    );
  const comment = { id: generateId(), createdAt: now() };
  const action = Issue.actions.addComment({
    id: comment.id,
    body: str(args.body)!,
    // Replying to a reply attaches to its top-level comment (05 "Comments").
    parentId: parent ? (parent.parentId ?? parent.id) : null,
    internal,
    actorLabel: ctx.session.label ?? null,
    at: comment.createdAt,
  });
  return prepare(
    ctx,
    "iy_comment_add",
    args,
    onDocument(context.issue.id, [action]),
    {
      extra: { issueId: context.issue.id, comment },
    },
  );
}

async function commentEdit(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await issueContext(ctx, str(args.issue)!);
  if (isToolError(context)) return fail(context);
  const comment = context.issue.state.comments.find(
    (entry) => entry.id === str(args.commentId) && !entry.deletedAt,
  );
  if (!comment)
    return fail(
      toolError("COMMENT_NOT_FOUND", {
        kind: "comment",
        ref: str(args.commentId),
      }),
    );
  if (comment.author.appKey !== ctx.session.agent.appKey)
    return fail(
      denied("not_author", "You can edit only the comments this agent wrote."),
    );
  const action = Issue.actions.editComment({
    id: comment.id,
    body: str(args.body)!,
    at: now(),
  });
  return prepare(
    ctx,
    "iy_comment_edit",
    args,
    onDocument(context.issue.id, [action]),
    {
      extra: { issueId: context.issue.id },
    },
  );
}

/**
 * `iy_attachment_upload` (10 "Attachments"): reserves an upload with the
 * Switchboard's attachment service as the calling agent, whose token the
 * route forwards, and answers where the bridge puts the bytes. A file the
 * Switchboard already holds needs no upload.
 */
async function attachmentUpload(ctx: Ctx, args: Args): Promise<Perform> {
  const sha256 = str(args.sha256)!.toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(sha256))
    return fail(invalid("sha256", "Give the file's SHA-256 as 64 hex digits."));
  const origin = ctx.deps.origin.replace(/\/$/, "");
  const unavailable = (message: string) =>
    fail({ code: "unavailable", message, details: { retryAfter: 60 } });
  let response: Response;
  try {
    response = await fetch(`${origin}/attachments/reservations`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(ctx.session.bearer ? { authorization: ctx.session.bearer } : {}),
      },
      body: JSON.stringify({
        mimeType: str(args.mimeType),
        fileName: str(args.name),
        clientHash: sha256,
        sizeBytes: args.sizeBytes,
      }),
      signal: AbortSignal.timeout(10_000),
    });
  } catch {
    return unavailable(
      "The attachment service can't be reached. Try again shortly.",
    );
  }
  const body = (await response.json().catch(() => ({}))) as {
    ref?: string;
    reservationId?: string;
    expiresAtUtc?: string;
    uploadTarget?: { url: string; headers?: Record<string, string> };
  };
  if (response.status === 409 && body.ref)
    return ok({ ref: body.ref, stored: true });
  if (response.status === 413)
    return fail(
      invalid(
        "sizeBytes",
        "The file is too large: images can be up to 10 MiB and other files up to 50 MiB.",
      ),
    );
  if (response.status === 400)
    return fail(
      invalid(
        "mimeType",
        "Give the file a media type such as image/png and a name without control characters.",
      ),
    );
  if (response.status !== 201 || !body.ref || !body.reservationId)
    return unavailable(
      "This server takes no uploads right now. Leave the file out and describe it in text.",
    );
  const headers = body.uploadTarget?.headers ?? {};
  return ok({
    ref: body.ref,
    uploadUrl:
      body.uploadTarget?.url ??
      `${origin}/attachments/reservations/${body.reservationId}`,
    ...(Object.keys(headers).length > 0 ? { uploadHeaders: headers } : {}),
    expiresAt:
      body.expiresAtUtc ?? new Date(Date.now() + 86_400_000).toISOString(),
  });
}

export async function issueTool(
  ctx: Ctx,
  name: string,
  args: Args,
): Promise<Perform | undefined> {
  const refused = await memberToolDenial(ctx, name);
  if (refused) return fail(refused);
  switch (name) {
    case "iy_workspace_get":
      return workspaceGet(ctx);
    case "iy_project_get":
      return projectGet(ctx, args);
    case "iy_search":
      return search(ctx, args);
    case "iy_issue_list":
      return issueList(ctx, args);
    case "iy_issue_get":
      return issueGet(ctx, args);
    case "iy_issue_create":
      return issueCreate(ctx, args);
    case "iy_issue_create_many":
      return issueCreateMany(ctx, args, issueCreate);
    case "iy_issue_update":
      return issueUpdate(ctx, args);
    case "iy_issue_move":
      return issueMove(ctx, args);
    case "iy_issue_link":
      return issueLink(ctx, args);
    case "iy_issue_unlink":
      return issueUnlink(ctx, args);
    case "iy_issue_relate":
      return issueRelate(ctx, args);
    case "iy_issue_set_agent":
      return issueSetAgent(ctx, args);
    case "iy_comment_add":
      return commentAdd(ctx, args);
    case "iy_comment_edit":
      return commentEdit(ctx, args);
    case "iy_attachment_upload":
      return attachmentUpload(ctx, args);
    default:
      return undefined;
  }
}

/** An issue write's result: the summary after what applied (10 "Results"). */
export async function issueResult(
  ctx: Ctx,
  body: BatchBody,
): Promise<Record<string, unknown> | ToolError | undefined> {
  if (
    !body.tool.startsWith("iy_issue_") &&
    !body.tool.startsWith("iy_comment_")
  )
    return undefined;
  const issueId = str(body.extra?.issueId) ?? "";
  let context = await issueContext(ctx, issueId);
  if (body.tool === "iy_issue_create" && !body.many) {
    // Wait up to 2 seconds for the number; else the provisional key. An
    // item of a create-many call doesn't wait: 25 waits would add up.
    const deadline = Date.now() + NUMBER_WAIT_MS;
    while (
      (isToolError(context) || context.issue.state.number == null) &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      context = await issueContext(ctx, issueId);
    }
  }
  if (isToolError(context)) return context;
  const { issueId: _issueId, ...extra } = body.extra ?? {};
  return { issue: await summarize(ctx, context), ...extra };
}
