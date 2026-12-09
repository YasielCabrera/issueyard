/**
 * What the tools read: documents from the owning reactor, which include
 * changes the index hasn't processed yet, and lists from the index
 * (10 "Reads").
 */
import type { GlobalStateOf } from "document-model";
import type { Kysely } from "kysely";
import type { Plan } from "../../document-models/plan/index.js";
import type { Project } from "../../document-models/project/index.js";
import type { Ticket } from "../../document-models/ticket/index.js";
import type { Workspace } from "../../document-models/workspace/index.js";
import type { DB as IndexDB } from "../ticket-index/index.js";
import { toolError, type ToolError } from "./errors.js";

export type WorkspaceState = GlobalStateOf<typeof Workspace>;
export type ProjectState = GlobalStateOf<typeof Project>;
export type TicketState = GlobalStateOf<typeof Ticket>;
export type PlanState = GlobalStateOf<typeof Plan>;
export type AgentRecord = WorkspaceState["agents"][number];
export type MemberProfile = WorkspaceState["members"][number];
export type StatusRecord = ProjectState["statuses"][number];

export type WorkspaceRecord = WorkspaceState & { id: string; driveId: string };
export type ProjectRecord = ProjectState & { id: string };
export type TicketRecord = { id: string; driveId?: string; state: TicketState };
export type PlanRecord = { id: string; state: PlanState };

type Stored = {
  header: {
    id: string;
    documentType: string;
    revision?: Record<string, number>;
  };
  state: { global: unknown };
};

/** One stored global operation, as the commit step reads it. */
export type StoredOperation = {
  index: number;
  id: string;
  actionId: string;
  type: string;
  error: string | null;
  signer: { address: string; appKey: string } | null;
  input: unknown;
  timestampUtcMs: string;
};

export type JobOutcome = {
  status: string;
  error?: { message?: string };
  result?: {
    actions: {
      actionId: string;
      kind: string;
      code?: string;
      message?: string;
      reason?: string;
    }[];
  };
};

export type ReadApi = {
  get(id: string): Promise<Stored | undefined>;
  operations(id: string): Promise<StoredOperation[]>;
  newDocument(
    type: string,
    auth: unknown,
  ): Promise<{ header: { id: string } } & Record<string, unknown>>;
  waitForJob(jobId: string): Promise<JobOutcome>;
};

export type Indexes = Pick<Kysely<IndexDB>, "selectFrom">;

export const TYPES = {
  workspace: "ticket-landia/workspace",
  project: "ticket-landia/project",
  ticket: "ticket-landia/ticket",
  plan: "ticket-landia/plan",
} as const;

async function stateOf<T>(
  read: ReadApi,
  id: string,
  type: string,
): Promise<T | undefined> {
  const document = await read.get(id);
  if (document?.header.documentType !== type) return undefined;
  return document.state.global as T;
}

export async function loadWorkspace(
  read: ReadApi,
  index: Indexes,
  workspaceId: string,
): Promise<WorkspaceRecord | undefined> {
  if (!workspaceId) return undefined;
  const state = await stateOf<WorkspaceState>(
    read,
    workspaceId,
    TYPES.workspace,
  );
  if (!state?.slug) return undefined;
  const row = await index
    .selectFrom("workspaces")
    .select("drive_id")
    .where("id", "=", workspaceId)
    .executeTakeFirst();
  if (!row) return undefined;
  return { ...state, id: workspaceId, driveId: row.drive_id };
}

export async function loadProject(
  read: ReadApi,
  projectId: string,
): Promise<ProjectRecord | undefined> {
  const state = await stateOf<ProjectState>(read, projectId, TYPES.project);
  return state?.key ? { ...state, id: projectId } : undefined;
}

export async function loadTicket(
  read: ReadApi,
  id: string,
): Promise<TicketRecord | undefined> {
  const state = await stateOf<TicketState>(read, id, TYPES.ticket);
  return state?.projectId ? { id, state } : undefined;
}

export async function loadPlan(
  read: ReadApi,
  id: string,
): Promise<PlanRecord | undefined> {
  const state = await stateOf<PlanState>(read, id, TYPES.plan);
  return state?.ticketId ? { id, state } : undefined;
}

export type ProjectRow = {
  id: string;
  key: string;
  name: string;
  archived: boolean;
  driveId: string;
};

/** The projects of a workspace, from the index. */
export async function projectsOf(
  index: Indexes,
  workspaceId: string,
): Promise<ProjectRow[]> {
  const rows = await index
    .selectFrom("projects")
    .select(["id", "key", "name", "archived_at", "drive_id"])
    .where("workspace_id", "=", workspaceId)
    .orderBy("key")
    .execute();
  return rows.map((row) => ({
    id: row.id,
    key: row.key,
    name: row.name,
    archived: row.archived_at != null,
    driveId: row.drive_id,
  }));
}

/** `TL-42`, or `TL-·k3f9` while the number is pending (05 "Keys"). */
export function ticketRef(
  projectKey: string,
  number: number | null | undefined,
  documentId: string,
): string {
  return number != null
    ? `${projectKey}-${number}`
    : `${projectKey}-·${documentId.slice(0, 4)}`;
}

export function planRef(
  ticket: string,
  number: number | null | undefined,
  planId: string,
): string {
  return number != null
    ? `${ticket}/P${number}`
    : `${ticket}/P·${planId.slice(0, 4)}`;
}

export function isToolError(value: unknown): value is ToolError {
  return (
    typeof value === "object" &&
    value !== null &&
    "code" in value &&
    "message" in value &&
    typeof (value as { code: unknown }).code === "string" &&
    !("state" in value)
  );
}

/** Key, exact name or document id (10 "References"). */
export function resolveProject(
  projects: ProjectRow[],
  ref: string,
): ProjectRow | ToolError {
  const hits = projects.filter(
    (project) =>
      project.id === ref ||
      project.key.toLowerCase() === ref.toLowerCase() ||
      project.name === ref,
  );
  if (hits.length === 1) return hits[0];
  if (hits.length > 1)
    return toolError("ambiguous_reference", {
      candidates: hits.map((project) => ({
        ref: project.key,
        title: project.name,
      })),
    });
  return toolError("NOT_FOUND", { kind: "project", ref });
}

const KEY = /^([A-Za-z][A-Za-z0-9]{0,9})-(\d+)$/;
const PROVISIONAL = /^([A-Za-z][A-Za-z0-9]{0,9})-·([0-9A-Za-z_-]+)$/;
const GITHUB_ISSUE =
  /^(?:([a-z0-9.-]+)\/)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)#(\d+)$/i;

/**
 * A ticket reference: `TL-42`, a provisional key, `acme/api#123` (the
 * ticket linked to that GitHub issue) or a document id. A ticket outside the
 * workspace looks the same as a missing one.
 */
export async function resolveTicket(
  index: Indexes,
  read: ReadApi,
  workspaceId: string,
  ref: string,
): Promise<TicketRecord | ToolError> {
  const text = ref.trim();
  const missing = (provisional = false) =>
    toolError("NOT_FOUND", {
      kind: "ticket",
      ref: text,
      ...(provisional ? { provisional: true } : {}),
    });
  const inWorkspace = async (id: string) => {
    const ticket = await loadTicket(read, id);
    if (!ticket) return undefined;
    const project = await index
      .selectFrom("projects")
      .select("workspace_id")
      .where("id", "=", ticket.state.projectId)
      .executeTakeFirst();
    return project?.workspace_id === workspaceId ? ticket : undefined;
  };
  const projectByKey = (key: string) =>
    index
      .selectFrom("projects")
      .select(["id", "key"])
      .where("workspace_id", "=", workspaceId)
      .where(({ fn, eb }) => eb(fn("upper", ["key"]), "=", key.toUpperCase()))
      .executeTakeFirst();

  const keyed = KEY.exec(text);
  if (keyed) {
    const project = await projectByKey(keyed[1]);
    if (!project) return missing();
    const number = Number(keyed[2]);
    const row =
      (await index
        .selectFrom("tickets")
        .select("id")
        .where("project_id", "=", project.id)
        .where("number", "=", number)
        .executeTakeFirst()) ??
      // An old key keeps resolving after a move (05 "Move").
      (await index
        .selectFrom("ticket_keys")
        .select("ticket_id as id")
        .where("project_id", "=", project.id)
        .where("number", "=", number)
        .where("state", "!=", "DELETED")
        .executeTakeFirst());
    return (row && (await inWorkspace(row.id))) ?? missing();
  }

  const provisional = PROVISIONAL.exec(text);
  if (provisional) {
    const project = await projectByKey(provisional[1]);
    if (!project) return missing(true);
    const rows = await index
      .selectFrom("tickets")
      .select(["id", "title", "number"])
      .where("project_id", "=", project.id)
      .where("id", "like", `${provisional[2]}%`)
      .limit(11)
      .execute();
    if (rows.length === 0) {
      // The index may not have a ticket created a moment ago.
      return missing(true);
    }
    if (rows.length > 1)
      return toolError("ambiguous_reference", {
        candidates: rows.map((row) => ({
          ref: ticketRef(project.key, row.number, row.id),
          title: row.title,
        })),
      });
    return (await inWorkspace(rows[0].id)) ?? missing(true);
  }

  const githubIssue = GITHUB_ISSUE.exec(text);
  if (githubIssue) {
    const key =
      `${(githubIssue[1] as string | undefined) ?? "github.com"}/${githubIssue[2]}/${githubIssue[3]}#${githubIssue[4]}`.toLowerCase();
    const row = await index
      .selectFrom("ticket_links")
      .innerJoin("tickets", "tickets.id", "ticket_links.ticket_id")
      .innerJoin("projects", "projects.id", "tickets.project_id")
      .select("tickets.id")
      .where("projects.workspace_id", "=", workspaceId)
      .where("ticket_links.key", "=", key)
      .where("ticket_links.kind", "=", "GITHUB_ISSUE")
      .executeTakeFirst();
    return (row && (await inWorkspace(row.id))) ?? missing();
  }

  return (await inWorkspace(text)) ?? missing();
}

/** Status id, name in the project, or category; a category in a write is its default status. */
export function resolveStatus(
  project: ProjectRecord,
  ref: string,
): StatusRecord | ToolError {
  const lower = ref.toLowerCase();
  const byCategory = project.statuses.filter(
    (status) => status.category.toLowerCase() === lower,
  );
  if (byCategory.length > 0)
    return byCategory.find((status) => status.isDefault) ?? byCategory[0];
  const found = project.statuses.find(
    (status) => status.id === ref || status.name.toLowerCase() === lower,
  );
  return found ?? toolError("NOT_FOUND", { kind: "status", ref });
}

/** `me`, an address, a GitHub login, or a display name that matches one member. */
export function resolveMember(
  workspace: WorkspaceRecord,
  ref: string,
  me: string,
): MemberProfile | ToolError {
  const text = ref.trim();
  const lower = text.toLowerCase();
  const target = lower === "me" ? me : lower;
  const exact = workspace.members.filter(
    (member) =>
      member.address === target ||
      member.githubLogin?.toLowerCase() === target ||
      member.handle.toLowerCase() === target,
  );
  const hits =
    exact.length > 0
      ? exact
      : workspace.members.filter((member) => member.displayName === text);
  if (hits.length === 1) return hits[0];
  if (hits.length > 1)
    return toolError("ambiguous_reference", {
      candidates: hits.map((member) => ({
        ref: member.address,
        title: member.displayName ?? member.handle,
      })),
    });
  return toolError("NOT_FOUND", { kind: "member", ref: text });
}

/** A member's name as tickets show it. */
export function personName(
  workspace: WorkspaceRecord,
  address: string | null | undefined,
): string {
  if (!address) return "Someone";
  const member = workspace.members.find(
    (item) => item.address === address.toLowerCase(),
  );
  return member?.displayName || member?.handle || address;
}
