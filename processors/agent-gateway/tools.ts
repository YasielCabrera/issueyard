/**
 * The `tl_*` tools (10 "Tools"). Reads answer at once; writes validate,
 * resolve references, check revisions and build a batch the bridge signs
 * ([Signing writes](writes.ts)). `finish` turns a committed batch into the
 * tool's result.
 */
import type { IProcessorDispatch } from "@powerhousedao/shared/processors";
import type { Action } from "document-model";
import type { Kysely } from "kysely";
import { denied, toolError, type ToolError } from "./errors.js";
import { planTool, planResult } from "./plan-tools.js";
import type { DB } from "./schema.js";
import {
  connectBase,
  planLine,
  ticketSummary,
  type PlanLine,
  type TicketSummary,
} from "./summary.js";
import { ticketTool, ticketResult } from "./ticket-tools.js";
import {
  appliedAndFailed,
  prepareBatch,
  type BatchBody,
  type Outcome,
  type PreparedDocument,
  type SignItem,
} from "./writes.js";
import {
  isToolError,
  loadPlan,
  loadProject,
  loadTicket,
  projectsOf,
  resolveProject,
  resolveTicket,
  ticketRef,
  type AgentRecord,
  type Indexes,
  type ProjectRecord,
  type ProjectRow,
  type ReadApi,
  type TicketRecord,
  type WorkspaceRecord,
} from "./world.js";

export type Session = {
  agent: AgentRecord;
  workspace: WorkspaceRecord;
  access: "read-only" | "tickets";
  /** From `_meta["ticket-landia/context"]`: defaults and labels, never permissions. */
  projectHint?: string;
  label?: string;
  /** The fresh `revisionId` the bridge adds to a content change. */
  revisionId?: string;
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
  | { kind: "sign"; prepareId: string; expiresAt: string; items: SignItem[] };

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

/** A project's own document, after its row says it's in this workspace's open drive. */
async function readableProject(
  ctx: Ctx,
  row: ProjectRow,
): Promise<ProjectRecord | ToolError> {
  // Agents see the projects of the workspace drive; a restricted project
  // looks the same as a missing one (10 "Errors").
  if (row.driveId !== ctx.session.workspace.driveId)
    return toolError("NOT_FOUND", { kind: "project", ref: row.key });
  const project = await loadProject(ctx.deps.read, row.id);
  return project ?? toolError("NOT_FOUND", { kind: "project", ref: row.key });
}

export async function workspaceProjects(ctx: Ctx): Promise<ProjectRow[]> {
  const rows = await projectsOf(ctx.deps.index, ctx.session.workspace.id);
  return rows.filter((row) => row.driveId === ctx.session.workspace.driveId);
}

/**
 * The project of 10 "Project context": the parameter, the bridge's
 * `--project`, the agent's default, then the workspace's default.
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

export type TicketContext = { ticket: TicketRecord; project: ProjectRecord };

export async function ticketContext(
  ctx: Ctx,
  ref: string,
): Promise<TicketContext | ToolError> {
  const ticket = await resolveTicket(
    ctx.deps.index,
    ctx.deps.read,
    ctx.session.workspace.id,
    ref,
  );
  if (isToolError(ticket)) return ticket;
  const rows = await workspaceProjects(ctx);
  const row = rows.find((item) => item.id === ticket.state.projectId);
  if (!row) return toolError("NOT_FOUND", { kind: "ticket", ref });
  const project = await readableProject(ctx, row);
  if (isToolError(project))
    return toolError("NOT_FOUND", { kind: "ticket", ref });
  return { ticket, project };
}

/** The ticket's plans, by number, for its summary. */
export async function planLines(
  ctx: Ctx,
  ticket: TicketRecord,
  ref: string,
): Promise<PlanLine[]> {
  const lines: PlanLine[] = [];
  const entries = [...ticket.state.plans]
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
  { ticket, project }: TicketContext,
): Promise<TicketSummary> {
  const ref = ticketRef(project.key, ticket.state.number, ticket.id);
  let parentRef: string | undefined;
  if (ticket.state.parentId) {
    const parent = await loadTicket(ctx.deps.read, ticket.state.parentId);
    const parentProject = parent
      ? parent.state.projectId === project.id
        ? project
        : await loadProject(ctx.deps.read, parent.state.projectId)
      : undefined;
    if (parent && parentProject)
      parentRef = ticketRef(parentProject.key, parent.state.number, parent.id);
  }
  const row = await ctx.deps.index
    .selectFrom("tickets")
    .select("updated_at")
    .where("id", "=", ticket.id)
    .executeTakeFirst();
  const stored = await ctx.deps.read.get(ticket.id);
  const updatedAt =
    (stored?.header as { lastModifiedAtUtcIso?: string } | undefined)
      ?.lastModifiedAtUtcIso ??
    (row ? new Date(row.updated_at).toISOString() : undefined) ??
    ticket.state.createdAt;
  return ticketSummary({
    ticket,
    project,
    workspace: ctx.session.workspace,
    base: base(ctx),
    updatedAt,
    parentRef,
    plans: await planLines(ctx, ticket, ref),
  });
}

/** Refuses a write the archive rules forbid (05 "Archive and restore"). */
export function archivedDenial(
  { ticket, project }: TicketContext,
  commentsAllowed = false,
): ToolError | undefined {
  if (project.archivedAt)
    return denied(
      "archived",
      "This ticket's project is archived. A member can restore the project in Connect.",
    );
  if (ticket.state.archivedAt && !commentsAllowed)
    return denied(
      "archived",
      "This ticket is archived. A member can restore it in Connect; you can still comment.",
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
  } = {},
): Promise<Perform> {
  const body: BatchBody = {
    tool,
    args,
    label: ctx.session.label,
    created: options.created ?? [],
    sign,
    extra: options.extra,
  };
  const prepared = await prepareBatch(ctx.deps.db, ctx.deps.read, {
    workspaceId: ctx.session.workspace.id,
    appKey: ctx.session.agent.appKey,
    body,
    now: new Date(),
  });
  return { kind: "sign", ...prepared };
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
    (await ticketTool(ctx, name, args)) ?? (await planTool(ctx, name, args));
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
    (await ticketResult(ctx, body)) ?? (await planResult(ctx, body));
  if (!value)
    return {
      kind: "error",
      error: toolError("NOT_FOUND", { kind: "tool", ref: body.tool }),
    };
  if (isToolError(value)) return { kind: "error", error: value };
  return { kind: "ok", value: { ...value, ...lists } };
}
