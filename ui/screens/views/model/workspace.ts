// What the list screens read from the workspace and project documents that
// ui/lib/workspace-context.tsx provides, flattened for rows and menus:
// statuses, labels, features, members, agents and the role.
import { memberLabel } from "../../../../document-models/shared/handles.js";
import {
  isStaleAt,
  sessionsOf,
  type AgentSessionRow,
} from "../../../../packages/agent-sessions/src/index.js";
import type { RowSession } from "../../../lib/agent-sessions.js";
import type { IssueRow } from "../../../lib/index-api.js";
import {
  atLeast,
  type ProjectState,
  type Role,
  type WorkspaceData,
  type WorkspaceState,
} from "../../../lib/workspace.js";

export type StatusInfo = ProjectState["statuses"][number];
export type LabelInfo = ProjectState["labels"][number];

export type ProjectInfo = {
  id: string;
  key: string;
  name: string;
  icon: string | null;
  color: string | null;
  archived: boolean;
  restricted: boolean;
  features: ProjectState["features"];
  statuses: readonly StatusInfo[];
  labels: readonly LabelInfo[];
  labelGroups: ProjectState["labelGroups"];
  cycles: ProjectState["cycles"];
};

export type MemberInfo = {
  address: string;
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
  githubLogin: string | null;
};

export type AgentInfo = { id: string; label: string };

export type InitiativeInfo = { title: string; status: string };

export type ViewsWorkspace = {
  driveId: string;
  workspaceId: string;
  slug: string;
  name: string;
  /** Readable projects, archived ones included; lists leave those out. */
  projects: readonly ProjectInfo[];
  members: readonly MemberInfo[];
  agents: readonly AgentInfo[];
  /** The signed-in address, lowercase. */
  viewer: string | undefined;
  role: Role | null;
  /** The workspace's initiatives by id, once loaded by a view whose projects have them on. */
  initiatives?: ReadonlyMap<string, InitiativeInfo>;
  /** Agent sessions by issue id, from this device's copy of the issues. */
  sessions?: ReadonlyMap<string, readonly AgentSessionRow[]>;
  /** Every paired agent's label by id, revoked ones too. */
  agentLabels?: ReadonlyMap<string, string>;
};

/** The list screens' reading of the route's workspace. */
export function viewsWorkspace(data: WorkspaceData): ViewsWorkspace {
  const state = data.workspace.state.global;
  return {
    driveId: data.driveId,
    workspaceId: data.workspace.header.id,
    slug: data.slug,
    name: state.name,
    projects: data.projects
      .filter((doc) => doc.state.global.key)
      .map((doc) => projectInfo(doc.header.id, doc.state.global)),
    members: membersOf(state),
    agents: agentsOf(state),
    viewer: data.me,
    role: data.role,
    sessions: sessionsByIssue(data),
    agentLabels: new Map(state.agents.map((a) => [a.id, a.label])),
  };
}

function sessionsByIssue(data: WorkspaceData) {
  const map = new Map<string, readonly AgentSessionRow[]>();
  for (const issue of data.issues)
    map.set(issue.header.id, sessionsOf(issue.state.global));
  return map;
}

type RowAgent = {
  agentId?: string | null;
  agentUpdatedAt?: string | null;
  updatedAt: string;
};

/**
 * The row's agent while it reported in the 30 minutes before `at`, else
 * null (05 "Agent sessions"): a row fetched earlier may name an agent that
 * has since gone quiet. The index reads the agent the same way.
 */
export function liveAgentOf(row: RowAgent, at = new Date()): string | null {
  const updatedAt = row.agentUpdatedAt ?? row.updatedAt;
  return row.agentId && !isStaleAt({ state: "WORKING", updatedAt }, at)
    ? row.agentId
    : null;
}

/**
 * The row's agent sessions: this device's copy of the issue, else the
 * index's working agent as one session that names no tool and no start,
 * updated when the agent last reported.
 */
export function rowSessions(
  data: ViewsWorkspace,
  row: RowAgent & { id: string },
): readonly RowSession[] {
  const held = data.sessions?.get(row.id);
  if (held) return held;
  if (!row.agentId) return [];
  const updatedAt = row.agentUpdatedAt ?? row.updatedAt;
  return [
    {
      id: `index-${row.id}`,
      agentId: row.agentId,
      state: "WORKING",
      startedAt: null,
      updatedAt,
    },
  ];
}

export function projectInfo(id: string, state: ProjectState): ProjectInfo {
  return {
    id,
    key: state.key,
    name: state.name,
    icon: state.icon ?? null,
    color: state.color ?? null,
    archived: state.archivedAt != null,
    restricted: state.restricted,
    features: state.features,
    statuses: state.statuses,
    labels: state.labels,
    labelGroups: state.labelGroups,
    cycles: state.cycles,
  };
}

export function membersOf(state: WorkspaceState): MemberInfo[] {
  return state.members.map((m) => ({
    address: m.address.toLowerCase(),
    handle: m.handle,
    displayName: m.displayName ?? null,
    avatarUrl: m.avatarUrl ?? null,
    githubLogin: m.githubLogin ?? null,
  }));
}

export function agentsOf(state: WorkspaceState): AgentInfo[] {
  return state.agents
    .filter((a) => a.revokedAt == null)
    .map((a) => ({ id: a.id, label: a.label }));
}

type NamedMember = Parameters<typeof memberLabel>[0];

export const memberName = (member: NamedMember | undefined, address: string) =>
  member ? memberLabel(member) : shortAddress(address);

export const memberNameOf = (
  members: readonly NamedMember[],
  address: string,
) =>
  memberName(
    members.find((m) => m.address.toLowerCase() === address.toLowerCase()),
    address,
  );

export const shortAddress = (address: string) =>
  address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;

/** An assignee's address, or `gh:<login>` for one known only on GitHub. */
export const assigneeKey = (a: IssueRow["assignees"][number]) =>
  a.address ?? `gh:${a.githubLogin}`;

export const canWrite = (role: Role | null) => atLeast(role, "member");
export const isAdmin = (role: Role | null) => atLeast(role, "admin");

export const projectById = (data: ViewsWorkspace, id: string) =>
  data.projects.find((p) => p.id === id);

/** The status's workspace merge key (06 "Workspace views"): `"STARTED:in review"`. */
export const mergeKey = (status: Pick<StatusInfo, "category" | "name">) =>
  `${status.category}:${status.name.toLowerCase()}`;

/** An issue's key, or its provisional key before the allocator numbers it (05). */
export function issueKey(
  row: { key?: string | null; id: string; projectId: string },
  data: ViewsWorkspace,
) {
  if (row.key) return row.key;
  const project = projectById(data, row.projectId);
  return `${project?.key ?? "?"}-·${row.id.slice(0, 4)}`;
}
