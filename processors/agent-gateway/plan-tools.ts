/**
 * The plan tools (10 "Plans", 07). Anchors and thread order come from
 * `@issueyard/plan-anchors`, the same code the plan page runs.
 */
import { generateId } from "document-model";
import {
  anchorFromSourceQuote,
  orderPlanCommentThreads,
} from "../../packages/plan-anchors/src/index.js";
import { Plan } from "../../document-models/plan/index.js";
import { planPolicy } from "../../document-models/plan/policy.js";
import { denied, invalid, toolError, type ToolError } from "./errors.js";
import { actorText, planSummary, type PlanSummary } from "./summary.js";
import {
  archivedDenial,
  attachmentActions,
  base,
  draftDocument,
  fail,
  now,
  ok,
  onDocument,
  workspaceProjects,
  prepare,
  revisionIdOf,
  str,
  strings,
  issueContext,
  type Args,
  type Ctx,
  type Perform,
  type IssueContext,
} from "./tools.js";
import type { BatchBody } from "./writes.js";
import { isToolError, loadPlan, issueRef, type PlanRecord } from "./world.js";

const NUMBER_WAIT_MS = 2_000;
const FAILED_WRITES_MS = 24 * 60 * 60 * 1000;
const STALE_PLAN =
  "The plan changed since you read it. Read it again with iy_plan_get and reapply your change.";

type FoundPlan = IssueContext & { plan: PlanRecord; number: number | null };

const refOf = ({ issue, project }: IssueContext) =>
  issueRef(project.key, issue.state.number, issue.id);

function summaryOf(ctx: Ctx, found: FoundPlan): PlanSummary {
  return planSummary({
    plan: found.plan,
    issue: { id: found.issue.id, ref: refOf(found) },
    number: found.number,
    workspace: ctx.session.workspace,
    base: base(ctx),
  });
}

/** The number a plan shows: its own, or its issue's entry while the plan document catches up. */
function numberOf(context: IssueContext, plan: PlanRecord): number | null {
  return (
    plan.state.number ??
    context.issue.state.plans.find((entry) => entry.planId === plan.id)
      ?.number ??
    null
  );
}

const PLAN_REF = /^(.+)\/P(?:(\d+)|·([0-9A-Za-z_-]+))$/i;

/** `IY-42/P1`, `acme/api#123/P1`, a provisional plan ref, or a plan document id. */
async function resolvePlan(
  ctx: Ctx,
  ref: string,
): Promise<FoundPlan | ToolError> {
  const text = ref.trim();
  const missing = (provisional = false) =>
    toolError("PLAN_NOT_FOUND", {
      kind: "plan",
      ref: text,
      ...(provisional ? { provisional: true } : {}),
    });
  const parts = PLAN_REF.exec(text);
  if (!parts) {
    const plan = await loadPlan(ctx.deps.read, text);
    if (!plan) return missing();
    const context = await issueContext(ctx, plan.state.issueId);
    if (isToolError(context)) return missing();
    return { ...context, plan, number: numberOf(context, plan) };
  }
  const context = await issueContext(ctx, parts[1]);
  if (isToolError(context)) return context;
  if (parts[2]) {
    const number = Number(parts[2]);
    const entry = context.issue.state.plans.find(
      (item) => item.number === number && !item.deletedAt,
    );
    const id =
      entry?.planId ??
      (
        await ctx.deps.index
          .selectFrom("plans")
          .select("id")
          .where("issue_id", "=", context.issue.id)
          .where("number", "=", number)
          .executeTakeFirst()
      )?.id;
    const plan = id ? await loadPlan(ctx.deps.read, id) : undefined;
    return plan ? { ...context, plan, number } : missing();
  }
  const rows = await ctx.deps.index
    .selectFrom("plans")
    .select(["id", "title", "number"])
    .where("issue_id", "=", context.issue.id)
    .where("id", "like", `${parts[3]}%`)
    .limit(11)
    .execute();
  if (rows.length > 1)
    return toolError("ambiguous_reference", {
      candidates: rows.map((row) => ({
        ref: `${refOf(context)}/P${row.number ?? `·${row.id.slice(0, 4)}`}`,
        title: row.title,
      })),
    });
  const plan = rows[0] ? await loadPlan(ctx.deps.read, rows[0].id) : undefined;
  return plan
    ? { ...context, plan, number: numberOf(context, plan) }
    : missing(true);
}

/** The issue's plans by number, archived ones included, then the ones without a number yet. */
async function plansOf(ctx: Ctx, context: IssueContext): Promise<FoundPlan[]> {
  const ids = new Map<string, number | null>();
  for (const entry of [...context.issue.state.plans].sort(
    (a, b) => a.number - b.number,
  ))
    if (!entry.deletedAt) ids.set(entry.planId, entry.number);
  const rows = await ctx.deps.index
    .selectFrom("plans")
    .select(["id", "number"])
    .where("issue_id", "=", context.issue.id)
    .orderBy("number")
    .execute();
  for (const row of rows) if (!ids.has(row.id)) ids.set(row.id, row.number);
  const found: FoundPlan[] = [];
  for (const [id, number] of ids) {
    const plan = await loadPlan(ctx.deps.read, id);
    if (plan && plan.state.issueId === context.issue.id)
      found.push({ ...context, plan, number: plan.state.number ?? number });
  }
  return found;
}

async function planList(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await issueContext(ctx, str(args.issue)!);
  if (isToolError(context)) return fail(context);
  const plans = await plansOf(ctx, context);
  return ok({ plans: plans.map((found) => summaryOf(ctx, found)) });
}

/** Issue attachments the body references by `attachment://` ref. */
function attachmentsOf(found: FoundPlan) {
  return found.issue.state.attachments
    .filter((attachment) => found.plan.state.body.includes(attachment.ref))
    .map((attachment) => ({ id: attachment.id, name: attachment.name }));
}

async function failedWrites(ctx: Ctx, planId: string) {
  const since = Date.now() - FAILED_WRITES_MS;
  const operations = await ctx.deps.read.operations(planId);
  return operations
    .filter(
      (operation) =>
        operation.error &&
        operation.signer?.appKey === ctx.session.agent.appKey &&
        Date.parse(operation.timestampUtcMs) >= since,
    )
    .map((operation) => ({
      at: operation.timestampUtcMs,
      code: operation.error!.split(/[:\s]/)[0] || "INVALID_INPUT",
      message: operation.error!,
    }));
}

async function planGet(ctx: Ctx, args: Args): Promise<Perform> {
  const found = await resolvePlan(ctx, str(args.plan)!);
  if (isToolError(found)) return fail(found);
  if (typeof args.revision === "number") {
    const revision = await ctx.deps.index
      .selectFrom("plan_revisions")
      .select(["title", "body"])
      .where("plan_id", "=", found.plan.id)
      .where("revision", "=", args.revision)
      .executeTakeFirst();
    if (!revision)
      return fail(
        toolError("NOT_FOUND", {
          kind: "revision",
          ref: String(args.revision),
        }),
      );
    return ok({
      revision: {
        plan: { id: found.plan.id, ref: summaryOf(ctx, found).ref },
        number: args.revision,
        title: revision.title,
        body: revision.body,
      },
    });
  }
  const { workspace, agent } = ctx.session;
  const { body } = found.plan.state;
  const author = (actor: Parameters<typeof actorText>[1]) =>
    actorText(workspace, actor, agent.onBehalfOf);
  const comments = found.plan.state.comments.map((comment) => ({
    ...comment,
    anchor: comment.anchor
      ? {
          source: comment.anchor.source,
          revision: comment.anchor.revision,
          ...(comment.anchor.quote ? { quote: comment.anchor.quote } : {}),
          ...(comment.anchor.sourceContext
            ? { sourceContext: comment.anchor.sourceContext }
            : {}),
        }
      : null,
  }));
  const threads = orderPlanCommentThreads(body, comments)
    .filter(
      ({ comment }) => args.includeResolved === true || !comment.resolvedAt,
    )
    .map(({ comment, location }) => {
      const status = location?.status;
      return {
        id: comment.id,
        author: author(comment.author),
        body: comment.body,
        createdAt: comment.createdAt,
        ...(comment.anchor?.quote ? { quote: comment.anchor.quote.text } : {}),
        ...(comment.anchor ? { source: comment.anchor.source } : {}),
        ...(comment.anchor?.sourceContext
          ? {
              sourceContext: {
                prefix: comment.anchor.sourceContext.prefix,
                suffix: comment.anchor.sourceContext.suffix,
              },
            }
          : {}),
        location: status ?? "current",
        outdated: status === "outdated",
        resolved: comment.resolvedAt != null,
        replies: comments
          .filter((reply) => reply.parentId === comment.id && !reply.deletedAt)
          .map((reply) => ({
            id: reply.id,
            author: author(reply.author),
            body: reply.body,
            createdAt: reply.createdAt,
          })),
      };
    });
  return ok({
    plan: {
      ...summaryOf(ctx, found),
      body,
      attachments: attachmentsOf(found),
      comments: threads,
    },
    failedWrites: await failedWrites(ctx, found.plan.id),
  });
}

async function planHistory(ctx: Ctx, args: Args): Promise<Perform> {
  const found = await resolvePlan(ctx, str(args.plan)!);
  if (isToolError(found)) return fail(found);
  const limit = typeof args.limit === "number" ? args.limit : 20;
  let query = ctx.deps.index
    .selectFrom("plan_revisions")
    .select([
      "revision",
      "title",
      "body",
      "actor_address",
      "agent_id",
      "at",
      "restored_from",
    ])
    .where("plan_id", "=", found.plan.id);
  const before = Number(str(args.before));
  if (Number.isInteger(before) && before > 0)
    query = query.where("revision", "<", before);
  const rows = await query
    .orderBy("revision", "desc")
    .limit(limit + 1)
    .execute();
  const { workspace } = ctx.session;
  const revisions = rows.slice(0, limit).map((row, index) => {
    const previous = index + 1 < rows.length ? rows[index + 1].body : undefined;
    const agentEntry = row.agent_id
      ? workspace.agents.find((entry) => entry.id === row.agent_id)
      : undefined;
    const delta =
      previous === undefined
        ? row.body.length
        : row.body.length - previous.length;
    return {
      revision: row.revision,
      author: actorText(
        workspace,
        agentEntry
          ? { appKey: agentEntry.appKey }
          : { address: row.actor_address },
      ),
      at: new Date(row.at).toISOString(),
      title: row.title,
      ...(delta >= 0 ? { charsAdded: delta } : { charsRemoved: -delta }),
      ...(row.restored_from != null ? { restoredFrom: row.restored_from } : {}),
    };
  });
  return ok({ revisions });
}

async function planCreate(ctx: Ctx, args: Args): Promise<Perform> {
  const context = await issueContext(ctx, str(args.issue)!);
  if (isToolError(context)) return fail(context);
  const archived = archivedDenial(context);
  if (archived) return fail(archived);
  const { workspace } = ctx.session;
  const draft = await draftDocument(
    ctx,
    "issueyard/plan",
    planPolicy(workspace.rosters, workspace.switchboard.address ?? ""),
  );
  const at = now();
  const files = attachmentActions(context.issue, args.attachments, at);
  if (isToolError(files)) return fail(files);
  const action = Plan.actions.initPlan({
    issueId: context.issue.id,
    title: str(args.title)!.trim(),
    body: str(args.body) ?? "",
    revisionId: revisionIdOf(ctx, generateId),
    actorLabel: ctx.session.label ?? null,
    at,
  });
  return prepare(
    ctx,
    "iy_plan_create",
    args,
    [
      ...onDocument(context.issue.id, files),
      ...onDocument(draft.document.header.id, [action]),
    ],
    {
      created: [draft],
      extra: { planId: draft.document.header.id },
    },
  );
}

function occurrences(text: string, find: string): number {
  let count = 0;
  for (let at = text.indexOf(find); at !== -1; at = text.indexOf(find, at + 1))
    count++;
  return count;
}

/** The plan's revision number for a revision id (07 "UPDATE_PLAN is a compare-and-set"). */
async function revisionNumber(
  ctx: Ctx,
  plan: PlanRecord,
  revisionId: string,
): Promise<number> {
  if (revisionId === plan.state.revisionId) return plan.state.revision;
  const row = await ctx.deps.index
    .selectFrom("plan_revisions")
    .select("revision")
    .where("plan_id", "=", plan.id)
    .where("revision_id", "=", revisionId)
    .executeTakeFirst();
  return row?.revision ?? 0;
}

async function planUpdate(ctx: Ctx, args: Args): Promise<Perform> {
  const found = await resolvePlan(ctx, str(args.plan)!);
  if (isToolError(found)) return fail(found);
  const archived = archivedDenial(found);
  if (archived) return fail(archived);
  const state = found.plan.state;
  const expected = str(args.expectedRevision)!;
  const edits = Array.isArray(args.edits)
    ? (args.edits as { find: string; replace: string }[])
    : undefined;
  if (typeof args.body === "string" && edits)
    return fail(invalid("edits", "Send a new body or edits, not both."));
  const content =
    typeof args.title === "string" ||
    typeof args.body === "string" ||
    edits !== undefined;
  const ready = args.reviewStatus === "ready" && state.reviewStatus !== "READY";
  if ((content || ready) && expected !== state.revisionId)
    return fail({
      code: "stale_revision",
      message: STALE_PLAN,
      details: { expected, actual: state.revisionId },
    });
  const reopening = args.status === "active";
  if (state.status === "ARCHIVED" && content && !reopening)
    return fail(
      denied(
        "archived",
        "This plan is archived. Set status to active to change it.",
      ),
    );
  if (edits) {
    let text = state.body;
    for (const [index, edit] of edits.entries()) {
      const matches = occurrences(text, edit.find);
      if (matches !== 1)
        return fail(
          invalid(
            "edits",
            matches === 0
              ? `Edit ${index + 1} matched nothing: its find text is not in the plan.`
              : `Edit ${index + 1} matched ${matches} places: add surrounding text so it matches once.`,
            { index, matches },
          ),
        );
      const at = text.indexOf(edit.find);
      text =
        text.slice(0, at) + edit.replace + text.slice(at + edit.find.length);
    }
  }
  const resolve = strings(args.resolveCommentIds);
  for (const id of resolve)
    if (
      !state.comments.some((comment) => comment.id === id && !comment.deletedAt)
    )
      return fail(toolError("COMMENT_NOT_FOUND", { kind: "comment", ref: id }));
  const action = Plan.actions.updatePlan({
    expectedRevision: await revisionNumber(ctx, found.plan, expected),
    expectedRevisionId: expected,
    revisionId: content ? revisionIdOf(ctx, generateId) : null,
    title: typeof args.title === "string" ? args.title : null,
    body: typeof args.body === "string" ? args.body : null,
    edits: edits ?? null,
    reviewStatus:
      (str(args.reviewStatus)?.toUpperCase() as
        | "DRAFT"
        | "READY"
        | undefined) ?? null,
    status:
      (str(args.status)?.toUpperCase() as "ACTIVE" | "ARCHIVED" | undefined) ??
      null,
    resolveCommentIds: resolve.length > 0 ? resolve : null,
    actorLabel: ctx.session.label ?? null,
    at: now(),
  });
  const files = attachmentActions(found.issue, args.attachments, now());
  if (isToolError(files)) return fail(files);
  return prepare(
    ctx,
    "iy_plan_update",
    args,
    [
      ...onDocument(found.issue.id, files),
      ...onDocument(found.plan.id, [action]),
    ],
    {
      extra: { planId: found.plan.id },
    },
  );
}

async function planComment(ctx: Ctx, args: Args): Promise<Perform> {
  const found = await resolvePlan(ctx, str(args.plan)!);
  if (isToolError(found)) return fail(found);
  const archived = archivedDenial(found, true);
  if (archived) return fail(archived);
  if (found.plan.state.status === "ARCHIVED")
    return fail(
      denied("archived", "This plan is archived. Restore it to comment."),
    );
  const parentId = str(args.parentCommentId);
  const quote = str(args.quote);
  if (parentId && quote !== undefined)
    return fail(
      invalid("quote", "A reply can't quote the plan. Leave quote out."),
    );
  if (
    parentId &&
    !found.plan.state.comments.some(
      (comment) => comment.id === parentId && !comment.deletedAt,
    )
  )
    return fail(
      toolError("COMMENT_NOT_FOUND", { kind: "comment", ref: parentId }),
    );
  let anchor = null;
  if (quote !== undefined) {
    const made = anchorFromSourceQuote(
      found.plan.state.body,
      quote,
      found.plan.state.revision,
    );
    if ("matches" in made)
      return fail(
        invalid(
          "quote",
          made.matches === 0
            ? "The quote isn't in the plan. Copy it exactly from the Markdown that iy_plan_get returned."
            : `The quote occurs ${made.matches} times. Quote more text so it occurs once.`,
          { matches: made.matches },
        ),
      );
    anchor = {
      quote: made.quote ? { ...made.quote } : null,
      source: made.source,
      sourceContext: made.sourceContext ? { ...made.sourceContext } : null,
      revision: made.revision,
    };
  }
  const comment = { id: generateId(), createdAt: now() };
  const action = Plan.actions.addPlanComment({
    id: comment.id,
    body: str(args.body)!,
    anchor,
    parentId: parentId ?? null,
    actorLabel: ctx.session.label ?? null,
    at: comment.createdAt,
  });
  return prepare(
    ctx,
    "iy_plan_comment",
    args,
    onDocument(found.plan.id, [action]),
    {
      extra: { planId: found.plan.id, comment },
    },
  );
}

async function planReopen(ctx: Ctx, args: Args): Promise<Perform> {
  const found = await resolvePlan(ctx, str(args.plan)!);
  if (isToolError(found)) return fail(found);
  const comment = found.plan.state.comments.find(
    (entry) => entry.id === str(args.commentId) && !entry.deletedAt,
  );
  if (!comment)
    return fail(
      toolError("COMMENT_NOT_FOUND", {
        kind: "comment",
        ref: str(args.commentId),
      }),
    );
  if (!comment.resolvedAt)
    return ok({ plan: summaryOf(ctx, found), applied: [], failed: [] });
  const action = Plan.actions.reopenPlanComment({ id: comment.id, at: now() });
  return prepare(
    ctx,
    "iy_plan_reopen_comment",
    args,
    onDocument(found.plan.id, [action]),
    {
      extra: { planId: found.plan.id },
    },
  );
}

export async function planTool(
  ctx: Ctx,
  name: string,
  args: Args,
): Promise<Perform | undefined> {
  switch (name) {
    case "iy_plan_list":
      return planList(ctx, args);
    case "iy_plan_get":
      return planGet(ctx, args);
    case "iy_plan_history":
      return planHistory(ctx, args);
    case "iy_plan_create":
      return planCreate(ctx, args);
    case "iy_plan_update":
      return planUpdate(ctx, args);
    case "iy_plan_comment":
      return planComment(ctx, args);
    case "iy_plan_reopen_comment":
      return planReopen(ctx, args);
    default:
      return undefined;
  }
}

const ISSUE_PLANS = /^(.+)\/$/;

/**
 * `iy_search` over plans: a plan's ref or a word of its title, from the
 * index's `plans` rows; bodies and comments aren't searched (10 "Later").
 * `IY-42/` lists that issue's plans.
 */
export async function planSearch(
  ctx: Ctx,
  query: string,
  options: { projectId?: string; limit: number },
): Promise<PlanSummary[]> {
  const listing = ISSUE_PLANS.exec(query);
  if (listing) {
    const context = await issueContext(ctx, listing[1]);
    if (
      isToolError(context) ||
      (options.projectId && context.project.id !== options.projectId)
    )
      return [];
    return (await plansOf(ctx, context))
      .slice(0, options.limit)
      .map((found) => summaryOf(ctx, found));
  }
  const results: PlanSummary[] = [];
  const seen = new Set<string>();
  if (PLAN_REF.test(query)) {
    const found = await resolvePlan(ctx, query);
    if (!isToolError(found)) {
      results.push(summaryOf(ctx, found));
      seen.add(found.plan.id);
    }
  }
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return results;
  let rows = ctx.deps.index
    .selectFrom("plans")
    .innerJoin("issues", "issues.id", "plans.issue_id")
    .innerJoin("projects", "projects.id", "issues.project_id")
    .select(["plans.id", "plans.issue_id"])
    .where("projects.workspace_id", "=", ctx.session.workspace.id)
    .where(
      "projects.id",
      "in",
      (await workspaceProjects(ctx)).map((row) => row.id).concat(""),
    );
  if (options.projectId)
    rows = rows.where("projects.id", "=", options.projectId);
  for (const word of words)
    rows = rows.where(
      "plans.title",
      "ilike",
      `%${word.replace(/[\\%_]/g, (m) => `\\${m}`)}%`,
    );
  const hits = await rows
    .orderBy("plans.updated_at", "desc")
    .limit(options.limit)
    .execute();
  for (const hit of hits) {
    if (seen.has(hit.id) || results.length >= options.limit) continue;
    const context = await issueContext(ctx, hit.issue_id);
    const plan = await loadPlan(ctx.deps.read, hit.id);
    if (isToolError(context) || !plan) continue;
    seen.add(hit.id);
    results.push(
      summaryOf(ctx, { ...context, plan, number: numberOf(context, plan) }),
    );
  }
  return results;
}

/** A plan write's result: the summary after what applied. */
export async function planResult(
  ctx: Ctx,
  body: BatchBody,
): Promise<Record<string, unknown> | ToolError | undefined> {
  if (!body.tool.startsWith("iy_plan_")) return undefined;
  const planId = str(body.extra?.planId) ?? "";
  let found = await resolvePlan(ctx, planId);
  if (body.tool === "iy_plan_create") {
    // Wait up to 2 seconds for the plan number; else the provisional ref.
    const deadline = Date.now() + NUMBER_WAIT_MS;
    while (
      (isToolError(found) || found.number == null) &&
      Date.now() < deadline
    ) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      found = await resolvePlan(ctx, planId);
    }
  }
  if (isToolError(found)) return found;
  const { planId: _planId, ...extra } = body.extra ?? {};
  return { plan: summaryOf(ctx, found), ...extra };
}
