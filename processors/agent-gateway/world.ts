/**
 * What the tools read: documents from the owning reactor, which include
 * changes the index hasn't processed yet, and lists from the index
 * (10 "Reads").
 */
import { memberLabel } from "../../document-models/shared/handles.js";
import type { GlobalStateOf } from "document-model";
import type { Kysely } from "kysely";
import type { Plan } from "../../document-models/plan/index.js";
import type { Project } from "../../document-models/project/index.js";
import type { Issue } from "../../document-models/issue/index.js";
import type { Workspace } from "../../document-models/workspace/index.js";
import type { DB as IndexDB } from "../issue-index/index.js";
import { toolError, type ToolError } from "./errors.js";
import { EXT_PREFIX, issueOfRef } from "./external-refs.js";
import type { DB as GatewayDB } from "./schema.js";

export type WorkspaceState = GlobalStateOf<typeof Workspace>;
export type ProjectState = GlobalStateOf<typeof Project>;
export type IssueState = GlobalStateOf<typeof Issue>;
export type PlanState = GlobalStateOf<typeof Plan>;
export type AgentRecord = WorkspaceState["agents"][number];
export type MemberProfile = WorkspaceState["members"][number];

/** Whether the agent's grant covers the project: every project when it names none. */
export const inAgentScope = (
  agent: Pick<AgentRecord, "projectIds">,
  projectId: string,
) => !agent.projectIds || agent.projectIds.includes(projectId);
export type StatusRecord = ProjectState["statuses"][number];

export type WorkspaceRecord = WorkspaceState & { id: string; driveId: string };
export type ProjectRecord = ProjectState & { id: string };
export type IssueRecord = { id: string; driveId?: string; state: IssueState };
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
  /** A document, or undefined when it's missing or the read failed. */
  get(id: string): Promise<Stored | undefined>;
  /** A document, or undefined when it's missing; a failed read throws. */
  find(id: string): Promise<Stored | undefined>;
  operations(id: string): Promise<StoredOperation[]>;
  newDocument(
    type: string,
    auth: unknown,
  ): Promise<{ header: { id: string } } & Record<string, unknown>>;
  waitForJob(jobId: string): Promise<JobOutcome>;
};

export type Indexes = Pick<Kysely<IndexDB>, "selectFrom">;

export const TYPES = {
  workspace: "issueyard/workspace",
  project: "issueyard/project",
  issue: "issueyard/issue",
  plan: "issueyard/plan",
} as const;

async function stateOf<T>(
  read: Pick<ReadApi, "get">,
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

export async function loadIssue(
  read: Pick<ReadApi, "get">,
  id: string,
): Promise<IssueRecord | undefined> {
  const state = await stateOf<IssueState>(read, id, TYPES.issue);
  return state?.projectId ? { id, state } : undefined;
}

export async function loadPlan(
  read: ReadApi,
  id: string,
): Promise<PlanRecord | undefined> {
  const state = await stateOf<PlanState>(read, id, TYPES.plan);
  return state?.issueId ? { id, state } : undefined;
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

/** `IY-42`, or `IY-·k3f9` while the number is pending (05 "Keys"). */
export function issueRef(
  projectKey: string,
  number: number | null | undefined,
  documentId: string,
): string {
  return number != null
    ? `${projectKey}-${number}`
    : `${projectKey}-·${documentId.slice(0, 4)}`;
}

export function planRef(
  issue: string,
  number: number | null | undefined,
  planId: string,
): string {
  return number != null
    ? `${issue}/P${number}`
    : `${issue}/P·${planId.slice(0, 4)}`;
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
 * `not_found` for an issue reference. An `ext:` one names the external ref,
 * the same whether no issue holds it or the caller can't see the one that
 * does (10 "Relations in an import").
 */
export function issueNotFound(ref: string, provisional = false): ToolError {
  const text = ref.trim();
  if (text.startsWith(EXT_PREFIX))
    return toolError("NOT_FOUND", {
      kind: "externalRef",
      ref: text.slice(EXT_PREFIX.length),
    });
  return toolError("NOT_FOUND", {
    kind: "issue",
    ref: text,
    ...(provisional ? { provisional: true } : {}),
  });
}

/**
 * An issue reference: `IY-42`, a provisional key, `acme/api#123` (the
 * issue linked to that GitHub issue), `ext:<externalRef>` or a document id.
 * An issue outside the workspace looks the same as a missing one.
 */
export async function resolveIssue(
  index: Indexes,
  read: ReadApi,
  workspaceId: string,
  ref: string,
  refs: Pick<Kysely<GatewayDB>, "selectFrom">,
): Promise<IssueRecord | ToolError> {
  const text = ref.trim();
  const missing = (provisional = false) => issueNotFound(text, provisional);
  const inWorkspace = async (id: string) => {
    const issue = await loadIssue(read, id);
    if (!issue) return undefined;
    const project = await index
      .selectFrom("projects")
      .select("workspace_id")
      .where("id", "=", issue.state.projectId)
      .executeTakeFirst();
    return project?.workspace_id === workspaceId ? issue : undefined;
  };
  const projectByKey = (key: string) =>
    index
      .selectFrom("projects")
      .select(["id", "key"])
      .where("workspace_id", "=", workspaceId)
      .where(({ fn, eb }) => eb(fn("upper", ["key"]), "=", key.toUpperCase()))
      .executeTakeFirst();

  if (text.startsWith(EXT_PREFIX)) {
    const id = await issueOfRef(
      refs,
      workspaceId,
      text.slice(EXT_PREFIX.length),
    );
    return (id ? await inWorkspace(id) : undefined) ?? missing();
  }

  const keyed = KEY.exec(text);
  if (keyed) {
    const project = await projectByKey(keyed[1]);
    if (!project) return missing();
    const number = Number(keyed[2]);
    const row =
      (await index
        .selectFrom("issues")
        .select("id")
        .where("project_id", "=", project.id)
        .where("number", "=", number)
        .executeTakeFirst()) ??
      // An old key keeps resolving after a move (05 "Move").
      (await index
        .selectFrom("issue_keys")
        .select("issue_id as id")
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
      .selectFrom("issues")
      .select(["id", "title", "number"])
      .where("project_id", "=", project.id)
      .where("id", "like", `${provisional[2]}%`)
      .limit(11)
      .execute();
    if (rows.length === 0) {
      // The index may not have an issue created a moment ago.
      return missing(true);
    }
    if (rows.length > 1)
      return toolError("ambiguous_reference", {
        candidates: rows.map((row) => ({
          ref: issueRef(project.key, row.number, row.id),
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
      .selectFrom("issue_links")
      .innerJoin("issues", "issues.id", "issue_links.issue_id")
      .innerJoin("projects", "projects.id", "issues.project_id")
      .select("issues.id")
      .where("projects.workspace_id", "=", workspaceId)
      .where("issue_links.key", "=", key)
      .where("issue_links.kind", "=", "GITHUB_ISSUE")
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
        title: memberLabel(member),
      })),
    });
  return toolError("NOT_FOUND", { kind: "member", ref: text });
}

/** A member's name as issues show it. */
export function personName(
  workspace: WorkspaceRecord,
  address: string | null | undefined,
): string {
  if (!address) return "Someone";
  const member = workspace.members.find(
    (item) => item.address === address.toLowerCase(),
  );
  return member ? memberLabel(member) : address;
}
