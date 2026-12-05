/**
 * Discovery, search, ticket and comment tools (10 "Discovery", "Tickets",
 * "Comments"). Each write sends the fewest operations that express it.
 */
import { generateId, type Action } from "document-model";
import { generateKeyBetween } from "fractional-indexing";
import { sql, type SqlBool } from "kysely";
import { Ticket } from "../../document-models/ticket/index.js";
import { ticketPolicy } from "../../document-models/ticket/policy.js";
import { fullTextAvailable, tsQuery } from "../ticket-index/index.js";
import { denied, invalid, toolError, type ToolError } from "./errors.js";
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
import { actorText } from "./summary.js";
import {
  archivedDenial,
  attachmentActions,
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
  ticketContext,
  workspaceProjects,
  type Args,
  type Ctx,
  type Perform,
  type TicketContext,
} from "./tools.js";
import type { BatchBody } from "./writes.js";
import {
  isToolError,
  loadProject,
  loadTicket,
  personName,
  resolveMember,
  resolveStatus,
  ticketRef,
  type ProjectRecord,
  type TicketRecord,
} from "./world.js";

const NUMBER_WAIT_MS = 2_000;

/** The top of a status column (05 "Editing": a moved ticket goes first). */
async function topSortKey(
  ctx: Ctx,
  projectId: string,
  statusId: string,
): Promise<string> {
  const row = await ctx.deps.index
    .selectFrom("tickets")
    .select(({ fn }) => fn.min("sort_key").as("first"))
    .where("project_id", "=", projectId)
    .where("status_id", "=", statusId)
    .executeTakeFirst();
  try {
    return generateKeyBetween(null, row?.first ?? null);
  } catch {
    return generateKeyBetween(null, null);
  }
}

type Priority = "URGENT" | "HIGH" | "MEDIUM" | "LOW" | "NONE";
const PRIORITY: Record<string, Priority> = {
  urgent: "URGENT",
  high: "HIGH",
  medium: "MEDIUM",
  low: "LOW",
  none: "NONE",
};

function priorityOf(value: unknown): Priority | ToolError {
  const priority = PRIORITY[str(value)?.toLowerCase() ?? ""] as
    | Priority
    | undefined;
  return (
    priority ?? invalid("priority", "Use urgent, high, medium, low or none.")
  );
}

/** Label names in the ticket's project, case-insensitive; unknown names list the project's labels. */
function labelIds(
  project: ProjectRecord,
  names: string[],
  field: string,
): string[] | ToolError {
  const ids: string[] = [];
  for (const name of names) {
    const label = project.labels.find(
      (entry) => entry.name.toLowerCase() === name.trim().toLowerCase(),
    );
    if (!label)
      return invalid(
        field,
        `There is no label "${name}" in ${project.key}. Its labels are: ${project.labels.map((entry) => entry.name).join(", ") || "none"}.`,
        { labels: project.labels.map((entry) => entry.name) },
      );
    ids.push(label.id);
  }
  return ids;
}

function dateOf(value: unknown, field: string): string | null | ToolError {
  if (value === null) return null;
  const text = str(value) ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text) || Number.isNaN(Date.parse(text)))
    return invalid(field, "Give a date as YYYY-MM-DD.");
  return text;
}

// ---- Discovery ----

async function roleOf(ctx: Ctx): Promise<string> {
  const { rosters } = ctx.session.workspace;
  const address = ctx.session.agent.onBehalfOf;
  for (const [role, id] of [
    ["owner", rosters.owners],
    ["admin", rosters.admins],
    ["member", rosters.members],
    ["guest", rosters.guests],
  ] as const) {
    const roster = await ctx.deps.read.get(id);
    const members =
      (roster?.state.global as { members?: string[] } | undefined)?.members ??
      [];
    if (members.some((item) => item.toLowerCase() === address)) return role;
  }
  return "member";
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
    url: `${(workspace.switchboard.url ?? ctx.deps.origin).replace(/\/$/, "")}/api/ticket-landia/mcp`,
    caller: {
      ...(member ? { memberName: member.displayName || member.handle } : {}),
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
    members: ctx.session.workspace.members.map((member) => ({
      name: member.displayName || member.handle,
      address: member.address,
      ...(member.githubLogin ? { githubLogin: member.githubLogin } : {}),
    })),
    repositories: project.repositories.map((repository) => ({
      owner: repository.owner,
      name: repository.name,
      syncMode: repository.syncMode.toLowerCase(),
    })),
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
    const context = await ticketContext(ctx, id);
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
async function searchTickets(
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
    .selectFrom("tickets")
    .innerJoin(
      "ticket_search_text",
      "ticket_search_text.ticket_id",
      "tickets.id",
    )
    .select(["tickets.id"])
    .where("tickets.project_id", "in", projects)
    .where("tickets.archived_at", "is", null);
  if (!fullTextAvailable()) {
    const words = text
      .split(/\s+/)
      .filter((word) => word && !word.startsWith("-"));
    for (const word of words) {
      const pattern = `%${word.replace(/[\\%_]/g, (m) => `\\${m}`)}%`;
      q = q.where((eb) =>
        eb.or([
          eb("tickets.key", "ilike", pattern),
          eb("tickets.title", "ilike", pattern),
          eb("ticket_search_text.description", "ilike", pattern),
          eb("ticket_search_text.comment_text", "ilike", pattern),
        ]),
      );
    }
    const rows = await q
      .orderBy("tickets.updated_at", "desc")
      .limit(options.limit)
      .execute();
    return rows.map((row) => ({ id: row.id }));
  }
  const query = sql`to_tsquery('simple', ${ts})`;
  const rows = await q
    .where(sql<SqlBool>`tickets.search @@ ${query}`)
    .select([
      sql<number>`ts_rank_cd('{0.1, 0.2, 0.4, 1.0}', tickets.search, ${query})`.as(
        "rank",
      ),
      sql<string>`case when to_tsvector('simple', ticket_search_text.description) @@ ${query}
        then ts_headline('simple', ticket_search_text.description, ${query}, ${SNIPPET})
        when to_tsvector('simple', ticket_search_text.comment_text) @@ ${query}
        then ts_headline('simple', ticket_search_text.comment_text, ${query}, ${SNIPPET})
        else null end`.as("snippet"),
    ])
    .orderBy(
      sql`case when upper(tickets.key) = ${text.trim().toUpperCase()} then 0 else 1 end`,
    )
    .orderBy(
      sql`ts_rank_cd('{0.1, 0.2, 0.4, 1.0}', tickets.search, ${query})`,
      "desc",
    )
    .orderBy("tickets.updated_at", "desc")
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
    strings(args.kinds).length > 0 ? strings(args.kinds) : ["ticket"],
  );
  const limit = typeof args.limit === "number" ? args.limit : 10;
  let projectId: string | undefined;
  if (str(args.project) && args.project !== "*") {
    const project = await projectRequired(ctx, str(args.project));
    if (isToolError(project)) return fail(project);
    projectId = project.id;
  }
  const tickets: { ticket: unknown; rank?: number; snippet?: string }[] = [];
  const seen = new Set<string>();
  // A query that parses as a reference puts that ticket first.
  const asRef = REF_QUERY.exec(query);
  if (asRef && kinds.has("ticket")) {
    const context = await ticketContext(ctx, asRef[1]);
    if (
      !isToolError(context) &&
      (!projectId || context.project.id === projectId)
    ) {
      tickets.push({ ticket: await summarize(ctx, context) });
      seen.add(context.ticket.id);
    }
  }
  if (kinds.has("ticket")) {
    for (const hit of await searchTickets(ctx, query, { projectId, limit })) {
      if (seen.has(hit.id) || tickets.length >= limit) continue;
      const summary = (await summaries(ctx, [hit.id])).at(0);
      if (!summary) continue;
      seen.add(hit.id);
      tickets.push({
        ticket: summary,
        ...(hit.rank !== undefined ? { rank: hit.rank } : {}),
        ...(hit.snippet ? { snippet: hit.snippet } : {}),
      });
    }
  }
  const plans = kinds.has("plan")
    ? await planSearch(ctx, query, { projectId, limit })
    : [];
  return ok({ tickets: tickets.slice(0, limit), plans });
}

// ---- Ticket reads ----

type ListCursor = { at: string; id: string };

async function ticketList(ctx: Ctx, args: Args): Promise<Perform> {
  const limit = typeof args.limit === "number" ? args.limit : 50;
  let project: ProjectRecord | undefined;
  if (args.project !== "*") {
    const found = await projectFor(ctx, str(args.project));
    if (isToolError(found)) return fail(found);
    project = found;
  }
  const projects = await workspaceProjects(ctx);
  const projectIds = project ? [project.id] : projects.map((row) => row.id);
  if (projectIds.length === 0) return ok({ tickets: [] });
  const lagging = await indexBehind(
    ctx,
    projects.filter((row) => projectIds.includes(row.id)),
  );
  if (lagging) return fail(lagging);
  let q = ctx.deps.index
    .selectFrom("tickets")
    .select(["tickets.id", "tickets.updated_at"])
    .where("tickets.project_id", "in", projectIds);
  if (!args.includeArchived) q = q.where("tickets.archived_at", "is", null);
  if (str(args.status)) {
    if (!project)
      return fail(invalid("status", "Name a project to filter by status."));
    const category = str(args.status)!.toUpperCase();
    if (
      ["BACKLOG", "UNSTARTED", "STARTED", "COMPLETED", "CANCELED"].includes(
        category,
      )
    )
      q = q.where("tickets.status_category", "=", category);
    else {
      const status = resolveStatus(project, str(args.status)!);
      if (isToolError(status)) return fail(status);
      q = q.where("tickets.status_id", "=", status.id);
    }
  }
  if (str(args.priority)) {
    const priority = priorityOf(args.priority);
    if (isToolError(priority)) return fail(priority);
    q = q.where("tickets.priority", "=", priority);
  }
  if (str(args.assignee)) {
    if (args.assignee === "none")
      q = q.where((eb) =>
        eb.not(
          eb.exists(
            eb
              .selectFrom("ticket_assignees")
              .select("ticket_id")
              .whereRef("ticket_assignees.ticket_id", "=", "tickets.id"),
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
            .selectFrom("ticket_assignees")
            .select("ticket_id")
            .whereRef("ticket_assignees.ticket_id", "=", "tickets.id")
            .where("ticket_assignees.address", "=", member.address),
        ),
      );
    }
  }
  if (args.agent === "me")
    q = q.where("tickets.agent_id", "=", ctx.session.agent.id);
  else if (args.agent === "any")
    q = q.where("tickets.agent_id", "is not", null);
  else if (args.agent === "none") q = q.where("tickets.agent_id", "is", null);
  const labelNames = strings(args.labels);
  if (labelNames.length > 0) {
    if (!project)
      return fail(invalid("labels", "Name a project to filter by labels."));
    const ids = labelIds(project, labelNames, "labels");
    if (isToolError(ids)) return fail(ids);
    for (const id of ids)
      q = q.where((eb) =>
        eb.exists(
          eb
            .selectFrom("ticket_labels")
            .select("ticket_id")
            .whereRef("ticket_labels.ticket_id", "=", "tickets.id")
            .where("ticket_labels.label_id", "=", id),
        ),
      );
  }
  if (str(args.parent)) {
    const parent = await ticketContext(ctx, str(args.parent)!);
    if (isToolError(parent)) return fail(parent);
    q = q.where("tickets.parent_id", "=", parent.ticket.id);
  }
  if (str(args.initiative)) {
    const initiative = await resolveInitiative(
      ctx.deps.index,
      ctx.session.workspace.id,
      str(args.initiative)!,
    );
    if (isToolError(initiative)) return fail(initiative);
    q = q.where("tickets.initiative_id", "=", initiative.id);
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
              eb("tickets.project_id", "=", cycle.project_id),
              eb("tickets.cycle_id", "=", cycle.id),
            ]),
          ),
        ),
      );
    } else {
      if (!project)
        return fail(invalid("cycle", "Name a project to filter by cycle."));
      const cycle = resolveCycle(project, ref);
      if (isToolError(cycle)) return fail(cycle);
      q = q.where("tickets.cycle_id", "=", cycle.id);
    }
  }
  if (args.source === "native" || args.source === "github")
    q = q.where("tickets.source", "=", args.source.toUpperCase());
  const query = str(args.query)?.trim();
  if (query) {
    const ts = tsQuery(query);
    if (!ts) return ok({ tickets: [] });
    q = fullTextAvailable()
      ? q.where(sql<SqlBool>`tickets.search @@ to_tsquery('simple', ${ts})`)
      : q.where((eb) =>
          eb.or([
            eb("tickets.title", "ilike", `%${query}%`),
            eb("tickets.key", "ilike", `%${query}%`),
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
        eb("tickets.updated_at", "<", new Date(cursor.at)),
        eb.and([
          eb("tickets.updated_at", "=", new Date(cursor.at)),
          eb("tickets.id", "<", cursor.id),
        ]),
      ]),
    );
  }
  const rows = await q
    .orderBy("tickets.updated_at", "desc")
    .orderBy("tickets.id", "desc")
    .limit(limit + 1)
    .execute();
  const page = rows.slice(0, limit);
  const last = page.at(-1);
  return ok({
    tickets: await summaries(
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

async function ticketGet(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await ticketContext(ctx, str(args.ticket)!);
  if (isToolError(context)) return fail(context);
  const { ticket } = context;
  const { workspace, agent } = ctx.session;
  const caller = agent.onBehalfOf;
  const summary = await summarize(ctx, context);

  const relations: {
    kind: string;
    ticket: { id: string; ref?: string; title: string };
  }[] = [];
  const related = async (id: string) => {
    const other = await loadTicket(ctx.deps.read, id);
    const project = other
      ? await loadProject(ctx.deps.read, other.state.projectId)
      : undefined;
    return {
      id,
      ...(other && project
        ? { ref: ticketRef(project.key, other.state.number, id) }
        : {}),
      title: other?.state.title ?? "A ticket you can't see",
    };
  };
  for (const relation of ticket.state.relations)
    relations.push({
      kind: relation.kind.toLowerCase(),
      ticket: await related(relation.targetTicketId),
    });
  const incoming = await ctx.deps.index
    .selectFrom("ticket_relations")
    .select(["ticket_id", "kind"])
    .where("target_ticket_id", "=", ticket.id)
    .execute();
  const reverse: Record<string, string> = {
    BLOCKS: "blocked_by",
    DUPLICATES: "duplicate_of",
    RELATES: "relates",
  };
  for (const row of incoming)
    relations.push({
      kind: reverse[row.kind] ?? row.kind.toLowerCase(),
      ticket: await related(row.ticket_id),
    });

  const usedBy = await ctx.deps.index
    .selectFrom("plan_attachments")
    .select(["attachment_id", "plan_id"])
    .where("ticket_id", "=", ticket.id)
    .execute();

  const commentsLimit =
    typeof args.commentsLimit === "number" ? args.commentsLimit : 50;
  const before = str(args.commentsBefore);
  const beforeAt = before
    ? (ticket.state.comments.find((comment) => comment.id === before)
        ?.createdAt ?? before)
    : undefined;
  type StoredComment = (typeof ticket.state.comments)[number];
  const line = (comment: StoredComment) => ({
    id: comment.id,
    author: actorText(workspace, comment.author, caller),
    body: comment.redactedAt ? "(removed)" : comment.body,
    createdAt: comment.createdAt,
  });
  // Threads: a page of top-level comments, each with its replies (one level).
  const comments = ticket.state.comments
    .filter(
      (comment) =>
        !comment.deletedAt &&
        !comment.parentId &&
        (!beforeAt || comment.createdAt < beforeAt),
    )
    .slice(-commentsLimit)
    .map((comment) => ({
      ...line(comment),
      replies: ticket.state.comments
        .filter((reply) => reply.parentId === comment.id && !reply.deletedAt)
        .map(line),
    }));

  const activityLimit =
    typeof args.activityLimit === "number" ? args.activityLimit : 20;
  let activityQuery = ctx.deps.index
    .selectFrom("activity")
    .select([
      "type",
      "at",
      "actor_address",
      "actor_kind",
      "actor_label",
      "agent_id",
      "summary",
    ])
    .where("ticket_id", "=", ticket.id);
  if (str(args.activityBefore))
    activityQuery = activityQuery.where(
      "at",
      "<",
      new Date(str(args.activityBefore)!),
    );
  const activityRows = await activityQuery
    .orderBy("at", "desc")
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
    ...summary,
    description: ticket.state.description,
    relations,
    links: ticket.state.links.map((link) => ({
      kind: link.kind.toLowerCase(),
      key: link.key,
      ...(link.url ? { url: link.url } : {}),
      ...(link.title ? { title: link.title } : {}),
    })),
    attachments: ticket.state.attachments.map((attachment) => ({
      id: attachment.id,
      name: attachment.name,
      mimeType: attachment.mimeType,
      plans: usedBy
        .filter((row) => row.attachment_id === attachment.id)
        .map((row) => row.plan_id),
    })),
    comments,
    activity,
    ...(activityRows.length > activityLimit && activityPage[0]
      ? { activityNextBefore: activityPage[0].at }
      : {}),
  });
}

// ---- Ticket writes ----

async function ticketCreate(ctx: Ctx, args: Args): Promise<Perform> {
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
  const labels = labelIds(project, strings(args.labels), "labels");
  if (isToolError(labels)) return fail(labels);
  const startDate =
    args.startDate === undefined ? null : dateOf(args.startDate, "startDate");
  if (isToolError(startDate)) return fail(startDate);
  const dueDate =
    args.dueDate === undefined ? null : dateOf(args.dueDate, "dueDate");
  if (isToolError(dueDate)) return fail(dueDate);
  let parentId: string | null = null;
  if (str(args.parent)) {
    const parent = await ticketContext(ctx, str(args.parent)!);
    if (isToolError(parent)) return fail(parent);
    parentId = parent.ticket.id;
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
    "ticket-landia/ticket",
    ticketPolicy(workspace.rosters, workspace.switchboard.address ?? ""),
  );
  const id = draft.document.header.id;
  const actions: Action[] = [
    Ticket.actions.initTicket({
      projectId: project.id,
      title: str(args.title)!.trim(),
      description: str(args.description) ?? "",
      revisionId: revisionIdOf(ctx, generateId),
      statusId: status.id,
      sortKey: await topSortKey(ctx, project.id, status.id),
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
      Ticket.actions.addLink({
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
    ...files,
    ...(publish.publish && publish.repositoryId
      ? [
          Ticket.actions.requestPublish({
            repositoryId: publish.repositoryId,
            at,
          }),
        ]
      : []),
  ];
  return prepare(ctx, "tl_ticket_create", args, onDocument(id, actions), {
    created: [draft],
    extra: {
      ticketId: id,
      published: publish.publish,
      ...(publish.reason ? { publishReason: publish.reason } : {}),
    },
  });
}

async function writableTicket(
  ctx: Ctx,
  args: Args,
  commentsAllowed = false,
): Promise<TicketContext | ToolError> {
  const context = await ticketContext(ctx, str(args.ticket)!);
  if (isToolError(context)) return context;
  return archivedDenial(context, commentsAllowed) ?? context;
}

async function ticketUpdate(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await writableTicket(ctx, args);
  if (isToolError(context)) return fail(context);
  const { ticket, project } = context;
  const state = ticket.state;
  const at = now();
  const actions: Action[] = [];
  const fields: string[] = [];
  let status;
  if (typeof args.title === "string" && args.title.trim() !== state.title) {
    fields.push("title");
    actions.push(Ticket.actions.setTitle({ title: args.title, at }));
  }
  if (typeof args.description === "string") {
    const expected = str(args.expectedRevision);
    if (!expected)
      return fail(
        invalid(
          "expectedRevision",
          "Pass the descriptionRevisionId that tl_ticket_get returned with the new description.",
        ),
      );
    if (expected !== state.descriptionRevisionId)
      return fail({
        code: "stale_revision",
        message:
          "The description changed since you read it. Read the ticket again with tl_ticket_get and reapply your change.",
        details: { expected, actual: state.descriptionRevisionId },
      });
    fields.push("description");
    actions.push(
      Ticket.actions.setDescription({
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
        Ticket.actions.setStatus({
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
      actions.push(Ticket.actions.setPriority({ priority, at }));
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
          ? Ticket.actions.addAssignee({ address: member.address, at })
          : Ticket.actions.removeAssignee({ address: member.address, at }),
      );
    }
  }
  for (const [field, adding] of [
    ["addLabels", true],
    ["removeLabels", false],
  ] as const) {
    const ids = labelIds(project, strings(args[field]), field);
    if (isToolError(ids)) return fail(ids);
    for (const labelId of ids) {
      if (state.labelIds.includes(labelId) === adding) continue;
      fields.push("labels");
      actions.push(
        adding
          ? Ticket.actions.addLabel({ labelId, at })
          : Ticket.actions.removeLabel({ labelId, at }),
      );
    }
  }
  if (
    args.estimate !== undefined &&
    (args.estimate ?? null) !== state.estimate
  ) {
    fields.push("estimate");
    actions.push(
      Ticket.actions.setEstimate({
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
      actions.push(Ticket.actions.setDates({ startDate, dueDate, at }));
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
      actions.push(Ticket.actions.setCycle({ cycleId, at }));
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
      actions.push(Ticket.actions.setInitiative({ initiativeId, at }));
    }
  }
  if (args.parent !== undefined) {
    let parentId: string | null = null;
    if (args.parent !== null) {
      const parent = await ticketContext(ctx, str(args.parent)!);
      if (isToolError(parent)) return fail(parent);
      parentId = parent.ticket.id;
    }
    if (parentId !== (state.parentId ?? null)) {
      fields.push("parent");
      actions.push(Ticket.actions.setParent({ parentId, at }));
    }
  }
  const files = attachmentActions(ticket, args.attachments, at);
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
      .where("ticket_id", "=", ticket.id)
      .where("attachment_id", "in", removeIds)
      .execute();
    if (used.length > 0)
      return fail(
        denied(
          "used_by_plan",
          "A plan of this ticket uses this file. Remove it from the plan first.",
          {
            attachmentIds: used.map((row) => row.attachment_id),
          },
        ),
      );
    for (const id of removeIds) {
      if (!state.attachments.some((attachment) => attachment.id === id))
        return fail(toolError("NOT_FOUND", { kind: "attachment", ref: id }));
      fields.push("attachments");
      actions.push(Ticket.actions.removeAttachment({ id, at }));
    }
  }
  const posting = postingDenial({
    tool: "tl_ticket_update",
    agent: ctx.session.agent,
    ticket,
    project,
    fields: [...new Set(fields)],
    status,
  });
  if (posting) return fail(posting);
  if (actions.length === 0)
    return ok({
      ticket: await summarize(ctx, context),
      applied: [],
      failed: [],
    });
  return prepare(
    ctx,
    "tl_ticket_update",
    args,
    onDocument(ticket.id, actions),
    {
      extra: { ticketId: ticket.id },
    },
  );
}

/** Maps a ticket's status and labels into another project (05 "Move to another project"). */
function mapped(ticket: TicketRecord, from: ProjectRecord, to: ProjectRecord) {
  const current = from.statuses.find(
    (status) => status.id === ticket.state.statusId,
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
  for (const id of ticket.state.labelIds) {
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

async function ticketMove(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await writableTicket(ctx, args);
  if (isToolError(context)) return fail(context);
  const target = await projectRequired(ctx, str(args.project));
  if (isToolError(target)) return fail(target);
  if (target.id === context.project.id)
    return fail(invalid("project", `The ticket is already in ${target.key}.`));
  if (target.archivedAt)
    return fail(denied("archived", "That project is archived."));
  const posting = postingDenial({
    tool: "tl_ticket_move",
    agent: ctx.session.agent,
    ticket: context.ticket,
    project: context.project,
  });
  if (posting) return fail(posting);
  // The ticket first, then its sub-tickets, each after its parent.
  const order: TicketRecord[] = [context.ticket];
  for (let index = 0; index < order.length; index++) {
    const children = await ctx.deps.index
      .selectFrom("tickets")
      .select("id")
      .where("parent_id", "=", order[index].id)
      .execute();
    for (const child of children) {
      const loaded = await loadTicket(ctx.deps.read, child.id);
      if (loaded && !order.some((entry) => entry.id === loaded.id))
        order.push(loaded);
    }
  }
  const at = now();
  const dropped = new Set<string>();
  const sign = [];
  for (const [index, ticket] of order.entries()) {
    const from =
      ticket.state.projectId === context.project.id
        ? context.project
        : await loadProject(ctx.deps.read, ticket.state.projectId);
    if (!from) continue;
    const map = mapped(ticket, from, target);
    let statusId = map.statusId;
    let labels = map.labelIds;
    if (index === 0 && str(args.status)) {
      const status = resolveStatus(target, str(args.status)!);
      if (isToolError(status)) return fail(status);
      statusId = status.id;
    }
    if (index === 0 && Array.isArray(args.labels)) {
      const ids = labelIds(target, strings(args.labels), "labels");
      if (isToolError(ids)) return fail(ids);
      labels = ids;
    } else map.dropped.forEach((name) => dropped.add(name));
    sign.push({
      documentId: ticket.id,
      action: Ticket.actions.moveToProject({
        projectId: target.id,
        statusId,
        labelIds: labels,
        parentId: index === 0 ? null : ticket.state.parentId,
        at,
      }),
    });
  }
  return prepare(ctx, "tl_ticket_move", args, sign, {
    extra: { ticketId: context.ticket.id, droppedLabels: [...dropped] },
  });
}

function hostsOf(ctx: Ctx): string[] {
  return ctx.session.workspace.githubConnections.map((connection) =>
    connection.host.toLowerCase(),
  );
}

async function ticketLink(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await writableTicket(ctx, args);
  if (isToolError(context)) return fail(context);
  const link = linkTarget(args.target as Record<string, unknown>, hostsOf(ctx));
  if (isToolError(link)) return fail(link);
  const posting = postingDenial({
    tool: "tl_ticket_link",
    agent: ctx.session.agent,
    ...context,
  });
  if (posting) return fail(posting);
  const exists = context.ticket.state.links.some(
    (entry) => entry.kind === link.kind && entry.key === link.key,
  );
  if (exists)
    return ok({
      ticket: await summarize(ctx, context),
      applied: [],
      failed: [],
    });
  const action = Ticket.actions.addLink({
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
    "tl_ticket_link",
    args,
    onDocument(context.ticket.id, [action]),
    {
      extra: { ticketId: context.ticket.id },
    },
  );
}

async function ticketUnlink(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await writableTicket(ctx, args);
  if (isToolError(context)) return fail(context);
  const kind = str(args.kind)!.toUpperCase();
  const key = str(args.key)!.trim().toLowerCase();
  const link = context.ticket.state.links.find(
    (entry) => entry.kind === kind && entry.key.toLowerCase() === key,
  );
  if (!link)
    return ok({
      ticket: await summarize(ctx, context),
      applied: [],
      failed: [],
    });
  return prepare(
    ctx,
    "tl_ticket_unlink",
    args,
    onDocument(context.ticket.id, [
      Ticket.actions.removeLink({ id: link.id, at: now() }),
    ]),
    {
      extra: { ticketId: context.ticket.id },
    },
  );
}

async function ticketRelate(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await writableTicket(ctx, args);
  if (isToolError(context)) return fail(context);
  const other = await ticketContext(ctx, str(args.target)!);
  if (isToolError(other)) return fail(other);
  if (other.ticket.id === context.ticket.id)
    return fail(invalid("target", "A ticket can't relate to itself."));
  const kind = str(args.kind)!;
  const stored =
    kind === "blocked_by" || kind === "duplicate_of"
      ? {
          source: other.ticket,
          target: context.ticket.id,
          kind: kind === "blocked_by" ? "BLOCKS" : "DUPLICATES",
        }
      : {
          source: context.ticket,
          target: other.ticket.id,
          kind:
            kind === "relates"
              ? "RELATES"
              : kind === "duplicates"
                ? "DUPLICATES"
                : "BLOCKS",
        };
  const existing = stored.source.state.relations.find(
    (relation) =>
      relation.kind === stored.kind &&
      relation.targetTicketId === stored.target,
  );
  const at = now();
  let action: Action | undefined;
  if (args.remove === true) {
    if (existing)
      action = Ticket.actions.removeRelation({ id: existing.id, at });
  } else if (!existing) {
    action = Ticket.actions.addRelation({
      id: generateId(),
      kind: stored.kind as never,
      targetTicketId: stored.target,
      at,
    });
  }
  if (!action)
    return ok({
      ticket: await summarize(ctx, context),
      applied: [],
      failed: [],
    });
  return prepare(
    ctx,
    "tl_ticket_relate",
    args,
    onDocument(stored.source.id, [action]),
    {
      extra: { ticketId: context.ticket.id },
    },
  );
}

async function ticketSetAgent(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await writableTicket(ctx, args);
  if (isToolError(context)) return fail(context);
  const posting = postingDenial({
    tool: "tl_ticket_set_agent",
    agent: ctx.session.agent,
    ...context,
  });
  if (posting) return fail(posting);
  const current = context.ticket.state.agent;
  const at = now();
  let action: Action | undefined;
  if (args.working === true) {
    const note = str(args.note)?.trim().slice(0, 200) || null;
    if (
      current?.agentId !== ctx.session.agent.id ||
      (current.note ?? null) !== note
    )
      action = Ticket.actions.setAgent({
        agentId: ctx.session.agent.id,
        note,
        at,
      });
  } else if (current?.agentId === ctx.session.agent.id) {
    // Only this agent's own marker: another agent may still be working.
    action = Ticket.actions.clearAgent({ at });
  }
  if (!action)
    return ok({
      ticket: await summarize(ctx, context),
      applied: [],
      failed: [],
    });
  return prepare(
    ctx,
    "tl_ticket_set_agent",
    args,
    onDocument(context.ticket.id, [action]),
    {
      extra: { ticketId: context.ticket.id },
    },
  );
}

async function commentAdd(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await writableTicket(ctx, args, true);
  if (isToolError(context)) return fail(context);
  const internal = args.internal !== false;
  const posting = postingDenial({
    tool: "tl_comment_add",
    agent: ctx.session.agent,
    ...context,
    internal,
  });
  if (posting) return fail(posting);
  const parentId = str(args.parentCommentId);
  if (
    parentId &&
    !context.ticket.state.comments.some(
      (comment) => comment.id === parentId && !comment.deletedAt,
    )
  )
    return fail(
      toolError("COMMENT_NOT_FOUND", { kind: "comment", ref: parentId }),
    );
  const action = Ticket.actions.addComment({
    id: generateId(),
    body: str(args.body)!,
    parentId: parentId ?? null,
    internal,
    actorLabel: ctx.session.label ?? null,
    at: now(),
  });
  return prepare(
    ctx,
    "tl_comment_add",
    args,
    onDocument(context.ticket.id, [action]),
    {
      extra: { ticketId: context.ticket.id },
    },
  );
}

async function commentEdit(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await ticketContext(ctx, str(args.ticket)!);
  if (isToolError(context)) return fail(context);
  const comment = context.ticket.state.comments.find(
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
  const action = Ticket.actions.editComment({
    id: comment.id,
    body: str(args.body)!,
    at: now(),
  });
  return prepare(
    ctx,
    "tl_comment_edit",
    args,
    onDocument(context.ticket.id, [action]),
    {
      extra: { ticketId: context.ticket.id },
    },
  );
}

/**
 * `tl_attachment_upload` (10 "Attachments"): reserves an upload with the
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

export async function ticketTool(
  ctx: Ctx,
  name: string,
  args: Args,
): Promise<Perform | undefined> {
  switch (name) {
    case "tl_workspace_get":
      return workspaceGet(ctx);
    case "tl_project_get":
      return projectGet(ctx, args);
    case "tl_search":
      return search(ctx, args);
    case "tl_ticket_list":
      return ticketList(ctx, args);
    case "tl_ticket_get":
      return ticketGet(ctx, args);
    case "tl_ticket_create":
      return ticketCreate(ctx, args);
    case "tl_ticket_update":
      return ticketUpdate(ctx, args);
    case "tl_ticket_move":
      return ticketMove(ctx, args);
    case "tl_ticket_link":
      return ticketLink(ctx, args);
    case "tl_ticket_unlink":
      return ticketUnlink(ctx, args);
    case "tl_ticket_relate":
      return ticketRelate(ctx, args);
    case "tl_ticket_set_agent":
      return ticketSetAgent(ctx, args);
    case "tl_comment_add":
      return commentAdd(ctx, args);
    case "tl_comment_edit":
      return commentEdit(ctx, args);
    case "tl_attachment_upload":
      return attachmentUpload(ctx, args);
    default:
      return undefined;
  }
}

/** A ticket write's result: the summary after what applied (10 "Results"). */
export async function ticketResult(
  ctx: Ctx,
  body: BatchBody,
): Promise<Record<string, unknown> | ToolError | undefined> {
  if (
    !body.tool.startsWith("tl_ticket_") &&
    !body.tool.startsWith("tl_comment_")
  )
    return undefined;
  const ticketId = str(body.extra?.ticketId) ?? "";
  let context = await ticketContext(ctx, ticketId);
  if (body.tool === "tl_ticket_create") {
    // Wait up to 2 seconds for the number; else the provisional key.
    const deadline = Date.now() + NUMBER_WAIT_MS;
    while (
      (isToolError(context) || context.ticket.state.number == null) &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      context = await ticketContext(ctx, ticketId);
    }
  }
  if (isToolError(context)) return context;
  const { ticketId: _ticketId, ...extra } = body.extra ?? {};
  return { ticket: await summarize(ctx, context), ...extra };
}
