// What the list screens read from the workspace and project documents the
// browser reactor holds: statuses, labels, features, members and the role.
import type { GlobalStateOf } from "document-model";
import type {
  ProjectV1,
  WorkspaceV1,
} from "../../../../document-models/index.js";

type ProjectState = GlobalStateOf<typeof ProjectV1>;
type WorkspaceState = GlobalStateOf<typeof WorkspaceV1>;

export type StatusInfo = ProjectState["statuses"][number];
export type LabelInfo = ProjectState["labels"][number];
export type Role = "OWNER" | "ADMIN" | "MEMBER" | "GUEST";

export type ProjectInfo = {
  id: string;
  key: string;
  name: string;
  color: string | null;
  archived: boolean;
  restricted: boolean;
  features: ProjectState["features"];
  statuses: readonly StatusInfo[];
  labels: readonly LabelInfo[];
  cycles: ProjectState["cycles"];
};

export type MemberInfo = {
  address: string;
  handle: string;
  displayName: string | null;
  avatarUrl: string | null;
  githubLogin: string | null;
};

export type AgentInfo = { id: string; label: string; onBehalfOf: string };

export type WorkspaceData = {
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
  role: Role;
};

export function projectInfo(id: string, state: ProjectState): ProjectInfo {
  return {
    id,
    key: state.key,
    name: state.name,
    color: state.color ?? null,
    archived: state.archivedAt != null,
    restricted: state.restricted,
    features: state.features,
    statuses: state.statuses,
    labels: state.labels,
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
    .map((a) => ({
      id: a.id,
      label: a.label,
      onBehalfOf: a.onBehalfOf.toLowerCase(),
    }));
}

export const memberName = (member: MemberInfo | undefined, address: string) =>
  member?.displayName || member?.handle || shortAddress(address);

export const shortAddress = (address: string) =>
  address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;

export const canWrite = (role: Role) => role !== "GUEST";
export const isAdmin = (role: Role) => role === "OWNER" || role === "ADMIN";

export const projectById = (data: WorkspaceData, id: string) =>
  data.projects.find((p) => p.id === id);

/** The status's workspace merge key (06 "Workspace views"): `"STARTED:in review"`. */
export const mergeKey = (status: Pick<StatusInfo, "category" | "name">) =>
  `${status.category}:${status.name.toLowerCase()}`;

/** A ticket's key, or its provisional key before the allocator numbers it (05). */
export function ticketKey(
  row: { key?: string | null; id: string; projectId: string },
  data: WorkspaceData,
) {
  if (row.key) return row.key;
  const project = projectById(data, row.projectId);
  return `${project?.key ?? "?"}-·${row.id.slice(0, 4)}`;
}
