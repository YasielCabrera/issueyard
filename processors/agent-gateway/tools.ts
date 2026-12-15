/**
 * The `iy_*` tools (10 "Tools"). Reads answer at once; writes validate,
 * resolve references, check revisions and build a batch the bridge signs
 * ([Signing writes](writes.ts)). `finish` turns a committed batch into the
 * tool's result.
 */
import type { IProcessorDispatch } from "@powerhousedao/shared/processors";
import { generateId, type Action } from "document-model";
import { Issue } from "../../document-models/issue/index.js";
import type { Kysely } from "kysely";
import type { ManyEntry } from "../../packages/agent-client/src/many.js";
import { denied, invalid, toolError, type ToolError } from "./errors.js";
import { refOfIssue, refPending } from "./external-refs.js";
import { indexLag } from "./lag.js";
import type { Origin } from "./origin.js";
import { planTool, planResult } from "./plan-tools.js";
import { planningOf } from "./planning.js";
import type { DB } from "./schema.js";
import {
  connectBase,
  planLine,
  issueSummary,
  type PlanLine,
  type IssueSummary,
} from "./summary.js";
import { issueTool, issueResult } from "./issue-tools.js";
import { labelTool, labelResult } from "./label-tools.js";
import {
  appliedAndFailed,
  prepareBatch,
  prepareClaimed,
  type BatchBody,
  type Outcome,
  type PreparedDocument,
  type RefClaim,
  type SignItem,
} from "./writes.js";
import {
  inAgentScope,
  isToolError,
  loadPlan,
  loadProject,
  loadIssue,
  projectsOf,
  resolveProject,
  issueNotFound,
  resolveIssue,
  issueRef,
  type AgentRecord,
  type Indexes,
  type ProjectRecord,
  type ProjectRow,
  type ReadApi,
  type IssueRecord,
  type WorkspaceRecord,
} from "./world.js";

export type Session = {
  agent: AgentRecord;
  workspace: WorkspaceRecord;
  access: "read-only" | "issues";
  /** From `_meta["issueyard/context"]`: defaults and labels, never permissions. */
  projectHint?: string;
  label?: string;
  /** From `_meta["issueyard/origin"]`: where the agent runs, as the bridge reports it. */
  origin?: Origin;
  /** The fresh `revisionId` the bridge adds to a content change. */
  revisionId?: string;
  /** From `_meta["issueyard/keepalive"]`: the bridge keeps a working session live. */
  keepalive?: boolean;
  /** The call's own `Authorization` header, which reserves uploads as the agent. */
  bearer?: string;
};

export type GatewayDeps = {
  db: Kysely<DB>;
  index: Indexes;
  read: ReadApi;
  dispatch: IProcessorDispatch;
  isMember(workspace: WorkspaceRecord, address: string): Promise<boolean>;
  /** The Switchboard origin the call came in on. */
  origin: string;
};

export type Args = Record<string, unknown>;

export type Perform =
  | { kind: "ok"; value: Record<string, unknown> }
  | { kind: "error"; error: ToolError }
  | { kind: "sign"; prepareId: string; expiresAt: string; items: SignItem[] }
  | { kind: "many"; results: ManyEntry<SignItem>[] };

export type Ctx = { deps: GatewayDeps; session: Session };

export const ok = (value: Record<string, unknown>): Perform => ({
  kind: "ok",
  value,
});
export const fail = (error: ToolError): Perform => ({ kind: "error", error });

export const str = (value: unknown) =>
  typeof value === "string" ? value : undefined;
export const strings = (value: unknown) =>
  Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];

export const now = () => new Date().toISOString();

/** The label the session's comments, plans and plan comments carry. */
export const labelOf = (ctx: Ctx) => ctx.session.label;

/** The `revisionId` of a content change: the bridge's, or one of ours for a raw client. */
export function revisionIdOf(ctx: Ctx, fresh: () => string): string {
  return ctx.session.revisionId ?? fresh();
}

export const base = (ctx: Ctx) => connectBase(ctx.deps.origin);

/**
 * Whether the agent's member may read the project (04 "Restricted
 * projects"): every project of the workspace drive, and a restricted
 * project when its roster, or the owners' or admins' roster, holds them.
 */
export async function mayReadProject(
  workspace: Pick<WorkspaceRecord, "driveId" | "rosters" | "projects">,
  address: string,
  row: Pick<ProjectRow, "id" | "driveId">,
  rosterMembers: (rosterId: string) => Promise<readonly string[]>,
): Promise<boolean> {
  if (row.driveId === workspace.driveId) return true;
  const entry = workspace.projects.find((item) => item.projectId === row.id);
  if (!entry?.restricted || entry.driveId !== row.driveId) return false;
  for (const rosterId of [
    entry.rosterId,
    workspace.rosters.owners,
    workspace.rosters.admins,
  ]) {
    if (!rosterId) continue;
    const members = await rosterMembers(rosterId);
    if (members.some((member) => member.toLowerCase() === address)) return true;
  }
  return false;
}

/**
 * The projects the session may work in, once per call: those the agent's
 * grant covers (10 "Pairing") that its member may read.
 */
const readable = new WeakMap<Session, Promise<ProjectRow[]>>();

/** A project's own document, after its row says the member may read it. */
async function readableProject(
  ctx: Ctx,
  row: ProjectRow,
): Promise<ProjectRecord | ToolError> {
  // A restricted project the member can't read looks the same as a
  // missing one (10 "Errors").
  if (!(await workspaceProjects(ctx)).some((item) => item.id === row.id))
    return toolError("NOT_FOUND", { kind: "project", ref: row.key });
  const project = await loadProject(ctx.deps.read, row.id);
  return project ?? toolError("NOT_FOUND", { kind: "project", ref: row.key });
}

/**
 * 10 "Errors": `unavailable` for a list while the index is more than 30 s
 * behind on the drives of these projects. A document the index flagged
 * and never indexes doesn't count.
 */
export async function indexBehind(
  ctx: Ctx,
  rows: readonly ProjectRow[],
): Promise<ToolError | undefined> {
  const behind = await indexLag().behind(
    rows.map((row) => row.driveId),
    Date.now(),
    async (ids) => {
      const heads = await ctx.deps.index
        .selectFrom("issues")
        .select(["id", "head_operation_index"])
        .where("id", "in", ids)
        .execute();
      const flagged = await ctx.deps.index
        .selectFrom("document_flags")
        .select("document_id")
        .where("document_id", "in", ids)
        .execute();
      return new Map([
        ...heads.map((row) => [row.id, row.head_operation_index] as const),
        ...flagged.map((row) => [row.document_id, Infinity] as const),
      ]);
    },
  );
  if (!behind) return undefined;
  return {
    code: "unavailable",
    message:
      "The issue index is catching up with recent changes, so a list could miss some. Call again in a few seconds, or read single issues with iy_issue_get.",
    details: { retryAfter: 5 },
  };
}

export function workspaceProjects(ctx: Ctx): Promise<ProjectRow[]> {
  let rows = readable.get(ctx.session);
  if (!rows) {
    rows = grantedProjects(ctx.deps, ctx.session.workspace, ctx.session.agent);
    readable.set(ctx.session, rows);
  }
  return rows;
}

/** The projects of `workspace` that `agent`'s grant covers and its member may read. */
export async function grantedProjects(
  deps: Pick<GatewayDeps, "index" | "read">,
  workspace: WorkspaceRecord,
  agent: AgentRecord,
): Promise<ProjectRow[]> {
  const out: ProjectRow[] = [];
  for (const row of await projectsOf(deps.index, workspace.id)) {
    if (!inAgentScope(agent, row.id)) continue;
    if (
      await mayReadProject(workspace, agent.onBehalfOf, row, async (id) => {
        const roster = await deps.read.get(id);
        return (
          (roster?.state.global as { members?: string[] } | undefined)
            ?.members ?? []
        );
      })
    )
      out.push(row);
  }
  return out;
}

/**
 * The project of 10 "Project context": the parameter, the bridge's
 * `--project`, the agent's default, the only project its grant covers,
 * then the workspace's default.
 */
export async function projectFor(
  ctx: Ctx,
  explicit: string | undefined,
): Promise<ProjectRecord | ToolError | undefined> {
  const rows = await workspaceProjects(ctx);
  const byId = (id: string | null | undefined) =>
    id ? rows.find((row) => row.id === id)?.key : undefined;
  const ref =
    explicit ??
    ctx.session.projectHint ??
    byId(ctx.session.agent.defaultProjectId) ??
    (ctx.session.agent.projectIds?.length === 1
      ? byId(ctx.session.agent.projectIds[0])
      : undefined) ??
    byId(ctx.session.workspace.settings.defaultProjectId);
  if (!ref) return undefined;
  const row = resolveProject(rows, ref);
  if (isToolError(row)) return row;
  return readableProject(ctx, row);
}

export async function projectRequired(
  ctx: Ctx,
  explicit: string | undefined,
): Promise<ProjectRecord | ToolError> {
  const project = await projectFor(ctx, explicit);
  if (project) return project;
  const rows = await workspaceProjects(ctx);
  return toolError("project_required", {
    projects: rows.map((row) => ({
      key: row.key,
      name: row.name,
      archived: row.archived,
    })),
  });
}

export type IssueContext = { issue: IssueRecord; project: ProjectRecord };

export async function issueContext(
  ctx: Ctx,
  ref: string,
): Promise<IssueContext | ToolError> {
  const issue = await resolveIssue(
    ctx.deps.index,
    ctx.deps.read,
    ctx.session.workspace.id,
    ref,
    ctx.deps.db,
  );
  if (isToolError(issue)) return issue;
  const rows = await workspaceProjects(ctx);
  const row = rows.find((item) => item.id === issue.state.projectId);
  if (!row) return issueNotFound(ref);
  const project = await readableProject(ctx, row);
  if (isToolError(project)) return issueNotFound(ref);
  return { issue, project };
}

/** The issue's plans, by number, for its summary. */
export async function planLines(
  ctx: Ctx,
  issue: IssueRecord,
  ref: string,
): Promise<PlanLine[]> {
  const lines: PlanLine[] = [];
  const entries = [...issue.state.plans]
    .filter((entry) => !entry.deletedAt)
    .sort((left, right) => left.number - right.number);
  for (const entry of entries) {
    const plan = await loadPlan(ctx.deps.read, entry.planId);
    if (plan) lines.push(planLine(ref, plan, entry.number));
  }
  return lines;
}

export async function summarize(
  ctx: Ctx,
  { issue, project }: IssueContext,
): Promise<IssueSummary> {
  const ref = issueRef(project.key, issue.state.number, issue.id);
  let parentRef: string | undefined;
  if (issue.state.parentId) {
    const parent = await loadIssue(ctx.deps.read, issue.state.parentId);
    const parentProject = parent
      ? parent.state.projectId === project.id
        ? project
        : await loadProject(ctx.deps.read, parent.state.projectId)
      : undefined;
    if (parent && parentProject)
      parentRef = issueRef(parentProject.key, parent.state.number, parent.id);
  }
  const row = await ctx.deps.index
    .selectFrom("issues")
    .select("updated_at")
    .where("id", "=", issue.id)
    .executeTakeFirst();
  const stored = await ctx.deps.read.get(issue.id);
  const updatedAt =
    (stored?.header as { lastModifiedAtUtcIso?: string } | undefined)
      ?.lastModifiedAtUtcIso ??
    (row ? new Date(row.updated_at).toISOString() : undefined) ??
    issue.state.createdAt;
  return issueSummary({
    issue,
    project,
    workspace: ctx.session.workspace,
    base: base(ctx),
    updatedAt,
    externalRef: await refOfIssue(ctx.deps.db, issue.id),
    parentRef,
    plans: await planLines(ctx, issue, ref),
    ...(await planningOf(
      ctx.deps.index,
      ctx.session.workspace.id,
      project,
      issue.state,
    )),
  });
}

/** Refuses a write the archive rules forbid (05 "Archive and restore"). */
export function archivedDenial(
  { issue, project }: IssueContext,
  commentsAllowed = false,
): ToolError | undefined {
  if (project.archivedAt)
    return denied(
      "archived",
      "This issue's project is archived. A member can restore the project in Connect.",
    );
  if (issue.state.archivedAt && !commentsAllowed)
    return denied(
      "archived",
      "This issue is archived. A member can restore it in Connect; you can still comment.",
    );
  return undefined;
}

/** Stores a batch for the bridge to sign. */
export async function prepare(
  ctx: Ctx,
  tool: string,
  args: Args,
  sign: SignItem[],
  options: {
    created?: PreparedDocument[];
    extra?: Record<string, unknown>;
    claim?: Omit<RefClaim, "agentId">;
    many?: true;
  } = {},
): Promise<Perform> {
  const body: BatchBody = {
    tool,
    args,
    label: ctx.session.label,
    created: options.created ?? [],
    sign,
    extra: options.extra,
    ...(options.many ? { many: options.many } : {}),
  };
  const input = {
    workspaceId: ctx.session.workspace.id,
    appKey: ctx.session.agent.appKey,
    body,
    now: new Date(),
  };
  const prepared = options.claim
    ? await prepareClaimed(ctx.deps.db, ctx.deps.read, {
        ...input,
        claim: { ...options.claim, agentId: ctx.session.agent.id },
      })
    : await prepareBatch(ctx.deps.db, ctx.deps.read, input);
  // Another create claimed the ref since the lookup.
  if ("refTaken" in prepared) return fail(refPending());
  return { kind: "sign", ...prepared };
}

type AttachmentRef = `attachment://v${number}:${string}`;
const isAttachmentRef = (value: unknown): value is AttachmentRef =>
  typeof value === "string" && /^attachment:\/\/v1:[0-9a-f]{64}$/.test(value);

/**
 * 10 "Attachments": the bridge uploads each file a write names and sends
 * `{attachmentRef, name, mimeType, sizeBytes}`. Each becomes `ADD_ATTACHMENT`
 * on the issue, before the write's own operations; a ref the issue
 * already has reuses its entry (05 "Attachments").
 */
export function attachmentActions(
  issue: IssueRecord | undefined,
  value: unknown,
  at: string,
): Action[] | ToolError {
  const actions: Action[] = [];
  const known = new Set(
    issue?.state.attachments.map((attachment) => attachment.ref) ?? [],
  );
  for (const [index, item] of (Array.isArray(value) ? value : []).entries()) {
    const file = item as {
      attachmentRef?: unknown;
      name: string;
      mimeType: string;
      sizeBytes: number;
    };
    if (!isAttachmentRef(file.attachmentRef))
      return invalid(
        "attachments",
        "Attachments reach this server through the issueyard-mcp bridge, which uploads each path and sends its ref. Call the tool through the bridge.",
        { index },
      );
    if (known.has(file.attachmentRef)) continue;
    known.add(file.attachmentRef);
    actions.push(
      Issue.actions.addAttachment({
        id: generateId(),
        ref: file.attachmentRef,
        name: file.name,
        mimeType: file.mimeType,
        sizeBytes: file.sizeBytes,
        at,
      }),
    );
  }
  return actions;
}

export function onDocument(documentId: string, actions: Action[]): SignItem[] {
  return actions.map((action) => ({ documentId, action }));
}

/** A new document for a batch, with the template policy on its drafted state. */
export async function draftDocument(
  ctx: Ctx,
  type: string,
  policy: unknown,
): Promise<PreparedDocument> {
  const document = await ctx.deps.read.newDocument(type, policy);
  return { driveId: ctx.session.workspace.driveId, document };
}

export async function perform(
  deps: GatewayDeps,
  session: Session,
  name: string,
  args: Args,
): Promise<Perform> {
  const ctx: Ctx = { deps, session };
  const result =
    (await issueTool(ctx, name, args)) ??
    (await labelTool(ctx, name, args)) ??
    (await planTool(ctx, name, args));
  return result ?? fail(toolError("NOT_FOUND", { kind: "tool", ref: name }));
}

/**
 * The result of a committed batch (10 "Results"): the summary after what
 * applied, with `applied` and `failed`. When nothing applied, the result is
 * an error with the first failure's code and the list in `details.failed`.
 */
export async function finish(
  deps: GatewayDeps,
  session: Session,
  body: BatchBody,
  outcomes: Outcome[],
): Promise<
  | { kind: "ok"; value: Record<string, unknown> }
  | { kind: "error"; error: ToolError }
> {
  const ctx: Ctx = { deps, session };
  const lists = appliedAndFailed(outcomes);
  if (lists.applied.length === 0 && lists.failed.length > 0) {
    const first = lists.failed[0];
    return {
      kind: "error",
      error: {
        code: first.code,
        message: first.message,
        details: { failed: lists.failed },
      },
    };
  }
  const value =
    (await issueResult(ctx, body)) ??
    (await labelResult(ctx, body)) ??
    (await planResult(ctx, body));
  if (!value)
    return {
      kind: "error",
      error: toolError("NOT_FOUND", { kind: "tool", ref: body.tool }),
    };
  if (isToolError(value)) return { kind: "error", error: value };
  return { kind: "ok", value: { ...value, ...lists } };
}
