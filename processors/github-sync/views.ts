/**
 * The parts of the workspace, project and ticket documents github-sync
 * reads, typed, and the body context a workspace gives `parse()` and the
 * hash form.
 */
import type { RosterIds } from "../../document-models/shared/policy.js";
import type { BodyContext } from "./body.js";
import type {
  Assignee,
  ConflictRemote,
  GitHubIssueState,
  MemberLogin,
  StatusInfo,
  SyncBase,
  SyncMode,
} from "./merge.js";

export type StoredDocument = {
  header: { id: string; documentType: string };
  state: { global: unknown };
};

export type ConnectionView = {
  id: string;
  host: string;
  kind: string;
  accountLogin: string;
  ownerAddress: string;
  secretRef: string;
  createdAt: string;
};

export type WorkspaceView = {
  id: string;
  name: string;
  rosters: RosterIds;
  switchboard: { appKey: string; address: string | null };
  members: {
    address: string;
    handle: string;
    displayName: string | null;
    githubLogin: string | null;
    githubUserId: number | null;
  }[];
  projects: { projectId: string; driveId: string }[];
  agents: {
    id: string;
    label: string;
    appKey: string;
    access: "READ_ONLY" | "TICKETS";
    mayPostToGitHub: boolean;
    revokedAt?: string | null;
  }[];
  githubConnections: ConnectionView[];
};

export type RepositoryView = {
  id: string;
  host: string;
  owner: string;
  name: string;
  githubRepoId: number;
  connectionId: string;
  syncMode: SyncMode;
  intakeStatusId: string;
  importClosedSince: string | null;
  isDefault: boolean;
  publishNewTickets: boolean;
};

export type ProjectView = {
  id: string;
  workspaceId: string;
  key: string | null;
  restricted: boolean;
  rosterId: string | null;
  labels: {
    id: string;
    name: string;
    color: string;
    description?: string | null;
  }[];
  statuses: (StatusInfo & { name: string })[];
  repositories: RepositoryView[];
  syncStatus: { repositoryId: string; lastError: string | null }[];
};

export type TicketComment = {
  id: string;
  body: string;
  parentId: string | null;
  internal: boolean;
  author: {
    address: string | null;
    appKey: string | null;
    label: string | null;
    githubLogin: string | null;
  };
  createdAt: string;
  deletedAt: string | null;
  github: {
    commentId: number;
    url: string;
    authorLogin: string;
    syncedBodyHash: string;
  } | null;
};

export type TicketGitHub = {
  repositoryId: string;
  githubRepoId: number;
  owner: string;
  name: string;
  number: number;
  nodeId: string;
  url: string;
  state: GitHubIssueState;
  stateReason: string | null;
  remoteUpdatedAt: string;
  tracking: "TRACKED" | "STOPPED";
  stoppedReason: string | null;
  base: SyncBase;
  conflict: { fields: string[]; remote: string; detectedAt: string } | null;
};

export type TicketView = {
  id: string;
  projectId: string;
  title: string;
  description: string;
  descriptionRevisionId: string;
  statusId: string;
  sortKey: string;
  labelIds: string[];
  assignees: Assignee[];
  archivedAt: string | null;
  comments: TicketComment[];
  github: TicketGitHub | null;
  publishRequest: { repositoryId: string; requestedAt: string } | null;
  links: TicketLink[];
  linkTombstones: { kind: string; key: string }[];
};

export type TicketLink = {
  id: string;
  kind: string;
  key: string;
  url: string | null;
  title: string | null;
  state: string | null;
  closing: boolean | null;
  source: string;
  updatedAt?: string;
};

const global = <T>(document: StoredDocument | undefined, type: string) =>
  document?.header.documentType === type
    ? ({ id: document.header.id, ...(document.state.global as object) } as T)
    : undefined;

export const workspaceOf = (document: StoredDocument | undefined) =>
  global<WorkspaceView>(document, "ticket-landia/workspace");

export const projectOf = (document: StoredDocument | undefined) =>
  global<ProjectView>(document, "ticket-landia/project");

export function ticketOf(
  document: StoredDocument | undefined,
): TicketView | undefined {
  const ticket = global<TicketView>(document, "ticket-landia/ticket");
  return ticket?.projectId ? ticket : undefined;
}

/** `conflict.remote` is stored as JSON text (03 `JSONText`). */
export function conflictOf(
  github: TicketGitHub,
): { fields: string[]; remote: ConflictRemote } | null {
  if (!github.conflict) return null;
  let remote: ConflictRemote = {};
  try {
    remote = JSON.parse(github.conflict.remote) as ConflictRemote;
  } catch {
    remote = {};
  }
  return { fields: github.conflict.fields, remote };
}

export function membersOf(workspace: WorkspaceView): MemberLogin[] {
  return workspace.members.map((member) => ({
    address: member.address.toLowerCase(),
    githubLogin: member.githubLogin,
    githubUserId: member.githubUserId,
  }));
}

/** What `parse()` and the hash form know of this workspace. */
export function bodyContextOf(
  workspace: WorkspaceView,
  attachmentFragment: (id: string) => string | undefined = () => undefined,
): BodyContext {
  return {
    member: (address) =>
      workspace.members.find((m) => m.address.toLowerCase() === address),
    agentLabel: (id) => workspace.agents?.find((a) => a.id === id)?.label,
    attachmentFragment,
  };
}
