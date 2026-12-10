// A workspace as Connect holds it: one drive with the workspace document, a
// project document per project and the issue documents, all at the drive's
// root (02 "createProject"), plus the five rosters that give the caller a
// role (04 "Roles as rosters").
import {
  useDocumentsByIds,
  useGetDocuments,
  useRenownAuth,
} from "@powerhousedao/reactor-browser";
import {
  getFullReactorClient,
  useDocumentById,
  useReactorClient,
} from "./reactor.js";
import type { ActionOf, DocumentOf, PHDocument } from "document-model";
import type { Plan } from "document-models/plan";
import type { Project } from "document-models/project";
import type { Issue } from "document-models/issue";
import type { Workspace } from "document-models/workspace";
import { useEffect, useMemo, useState } from "react";

export const WORKSPACE_TYPE = "issueyard/workspace";
export const PROJECT_TYPE = "issueyard/project";
export const ISSUE_TYPE = "issueyard/issue";
export const PLAN_TYPE = "issueyard/plan";
export const ROSTER_TYPE = "powerhouse/reactor-group";

export type WorkspaceDocument = DocumentOf<typeof Workspace>;
export type ProjectDocument = DocumentOf<typeof Project>;
export type IssueDocument = DocumentOf<typeof Issue>;
export type PlanDocument = DocumentOf<typeof Plan>;
export type WorkspaceAction = ActionOf<typeof Workspace>;
export type ProjectAction = ActionOf<typeof Project>;
export type IssueAction = ActionOf<typeof Issue>;
export type WorkspaceState = WorkspaceDocument["state"]["global"];
export type ProjectState = ProjectDocument["state"]["global"];
export type IssueState = IssueDocument["state"]["global"];
export type Status = ProjectState["statuses"][number];
export type Label = ProjectState["labels"][number];
export type MemberProfile = WorkspaceState["members"][number];

export type Role = "owner" | "admin" | "member" | "guest";

const ROLE_ORDER: Role[] = ["guest", "member", "admin", "owner"];

/** Whether `role` is at least `least` (owner > admin > member > guest). */
export const atLeast = (role: Role | null, least: Role) =>
  role !== null && ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(least);

type Rosters = WorkspaceState["rosters"];
type RosterMembers = Partial<Record<keyof Rosters, readonly string[]>>;

/** The highest role whose roster holds `address`, or null. */
/**
 * Whether `address` is the workspace's only owner. The index refuses to
 * remove, demote or let go of that owner (`LAST_OWNER`, 04 "Roles").
 */
export function isLastOwner(
  members: readonly { address: string }[],
  roleFor: (address: string) => Role | null,
  address: string | undefined,
): boolean {
  if (!address || roleFor(address) !== "owner") return false;
  return members.filter((m) => roleFor(m.address) === "owner").length === 1;
}

export function roleOf(
  address: string | undefined,
  rosters: RosterMembers,
): Role | null {
  if (!address) return null;
  const lower = address.toLowerCase();
  const holds = (name: keyof Rosters) =>
    (rosters[name] ?? []).some((member) => member.toLowerCase() === lower);
  if (holds("owners")) return "owner";
  if (holds("admins")) return "admin";
  if (holds("members")) return "member";
  if (holds("guests")) return "guest";
  return null;
}

/**
 * An issue's key (05 "Provisional key"): `IY-42` once numbered, else
 * `IY-·k3f9` from the first four characters of its document id.
 */
export function issueKey(
  projectKey: string | null | undefined,
  number: number | null | undefined,
  documentId: string,
) {
  const key = projectKey ?? "";
  return number != null
    ? `${key}-${number}`
    : `${key}-·${documentId.slice(0, 4)}`;
}

export type FileNode = {
  id: string;
  name: string;
  kind: string;
  documentType?: string;
  parentFolder?: string | null;
};

/** The file nodes of a drive by document type, in drive order. */
export function filesOfType(nodes: readonly FileNode[], type: string) {
  return nodes.filter(
    (node) => node.kind === "file" && node.documentType === type,
  );
}

/** The project an issue document lives in, from its state. */
export const projectOf = (
  issue: IssueDocument,
  projects: readonly ProjectDocument[],
) => projects.find((p) => p.header.id === issue.state.global.projectId);

/**
 * Looks `ref` up among the issues this device holds (06 "Issue open
 * mode"): a current key, a moved issue's former key, a provisional key or a
 * document id. Keys compare without case. Undefined when nothing matches.
 */
export function findIssue(
  ref: string,
  issues: readonly IssueDocument[],
  projects: readonly ProjectDocument[],
): IssueDocument | undefined {
  const byId = issues.find((t) => t.header.id === ref);
  if (byId) return byId;
  const upper = ref.toUpperCase();
  const keyOfProject = new Map(
    projects.map((p) => [
      p.header.id,
      (p.state.global.key ?? "").toUpperCase(),
    ]),
  );
  const provisional = /^([A-Z][A-Z0-9]{0,9})-·(.{4})$/.exec(ref.toUpperCase());
  if (provisional) {
    // A provisional key names the document (05 "Provisional key"), so it
    // keeps working once the number arrives, as in a `?issue=` taken while
    // the issue waited for it, and after a move, which changes its prefix.
    const named = issues.filter(
      (t) => t.header.id.slice(0, 4).toUpperCase() === provisional[2],
    );
    const inProject = (t: IssueDocument) =>
      keyOfProject.get(t.state.global.projectId) === provisional[1];
    const pending = (t: IssueDocument) => t.state.global.number == null;
    return (
      named.find((t) => pending(t) && inProject(t)) ??
      named.find(pending) ??
      named.find(inProject) ??
      named[0]
    );
  }
  const match = /^([A-Z][A-Z0-9]{0,9})-(\d+)$/.exec(upper);
  if (!match) return undefined;
  const [, key, digits] = match;
  const number = Number(digits);
  const current = issues.find(
    (t) =>
      t.state.global.number === number &&
      keyOfProject.get(t.state.global.projectId) === key,
  );
  if (current) return current;
  return issues.find((t) =>
    t.state.global.formerNumbers.some(
      (former) =>
        former.number === number && keyOfProject.get(former.projectId) === key,
    ),
  );
}

export type WorkspaceData = {
  driveId: string;
  /** The workspace segment of the URL, which every link of the workspace uses. */
  slug: string;
  workspace: WorkspaceDocument;
  projects: ProjectDocument[];
  issues: IssueDocument[];
  /** The plans of every issue of the drive (07). */
  plans: PlanDocument[];
  /** The signed-in address, lowercase. */
  me: string | undefined;
  role: Role | null;
  /** The role the rosters give `address`. */
  roleFor: (address: string) => Role | null;
  /**
   * The project folder ids by project id. Always empty: a workspace drive
   * keeps its documents at the root (02 "createProject"), so new issues go
   * there too.
   */
  folders: Map<string, { root?: string; issues?: string }>;
};

/**
 * Every document of the workspace drive `driveId` that the screens read,
 * from the drive's `files` (useDriveFiles, which the caller reads once and
 * shares): undefined while the workspace document or its rosters load, null
 * for a drive that has none (a drive that isn't a workspace).
 */
const NO_DOCUMENTS: PHDocument[] = [];

/**
 * The documents `ids` name. useDocumentsByIds returns a new empty array on
 * every render when there are none, which would make every memo and effect
 * that depends on the list run on every render (a new workspace has no
 * issues), so an empty list is always this one.
 */
export function useDocuments(ids: string[] | null): PHDocument[] {
  const found = useDocumentsByIds(ids);
  return found.length > 0 ? found : NO_DOCUMENTS;
}

export function useWorkspaceData(
  driveId: string,
  files: readonly FileNode[] | undefined,
): Omit<WorkspaceData, "slug"> | null | undefined {
  const ids = (type: string) => filesOfType(files ?? [], type).map((n) => n.id);
  const workspaceId = ids(WORKSPACE_TYPE)[0];
  const [workspaceDocument] = useDocumentById(workspaceId);
  const workspace = workspaceDocument as WorkspaceDocument | undefined;
  const projects = useDocuments(ids(PROJECT_TYPE)) as ProjectDocument[];
  const issues = useDocuments(ids(ISSUE_TYPE)) as IssueDocument[];
  const plans = useDocuments(ids(PLAN_TYPE)) as PlanDocument[];
  const rosterMembers = useRosterMembers(
    workspace?.state.global.rosters,
    ids(ROSTER_TYPE),
  );
  const { address } = useRenownAuth();
  const me = address?.toLowerCase();
  return useMemo(() => {
    if (files === undefined) return undefined;
    if (!workspaceId) return null;
    if (!workspace || !rosterMembers) return undefined;
    const roleFor = (member: string) => roleOf(member, rosterMembers);
    return {
      driveId,
      workspace,
      projects,
      issues,
      plans,
      me,
      role: me ? roleFor(me) : null,
      roleFor,
      folders: new Map(),
    };
  }, [
    driveId,
    files,
    workspaceId,
    workspace,
    projects,
    issues,
    plans,
    rosterMembers,
    me,
  ]);
}

/** What the switcher shows of a workspace: its document, projects and the caller's role. */
export type WorkspaceSummary = {
  workspace: WorkspaceDocument;
  projects: ProjectDocument[];
  role: Role | null;
};

/**
 * A workspace drive's own document, projects and the caller's role, without
 * its issues: for the switcher's rows of workspaces other than the open
 * one. Undefined while they load, null for a drive with no workspace.
 */
export function useWorkspaceSummary(
  driveId: string,
): WorkspaceSummary | null | undefined {
  const files = useDriveFiles(driveId);
  const ids = (type: string) => filesOfType(files ?? [], type).map((n) => n.id);
  const workspaceId = ids(WORKSPACE_TYPE)[0];
  const [workspaceDocument] = useDocumentById(workspaceId);
  const workspace = workspaceDocument as WorkspaceDocument | undefined;
  const projects = useDocumentsByIds(ids(PROJECT_TYPE)) as ProjectDocument[];
  const rosterMembers = useRosterMembers(
    workspace?.state.global.rosters,
    ids(ROSTER_TYPE),
  );
  const { address } = useRenownAuth();
  return useMemo(() => {
    if (files === undefined) return undefined;
    if (!workspaceId) return null;
    if (!workspace || !rosterMembers) return undefined;
    return {
      workspace,
      projects,
      role: roleOf(address?.toLowerCase(), rosterMembers),
    };
  }, [files, workspaceId, workspace, projects, rosterMembers, address]);
}

const ROLE_ROSTERS = ["owners", "admins", "members", "guests"] as const;

/**
 * The members of each roster that gives a role, kept current as rosters
 * change. Null until every one of them is in the drive: the rosters arrive
 * with the drive's sync, before the workspace document that names them
 * (02 "createWorkspace" steps 4 and 5).
 */
function useRosterMembers(
  rosters: Rosters | undefined,
  inDrive: readonly string[],
): RosterMembers | null {
  const wanted = useMemo(
    () => (rosters ? ROLE_ROSTERS.map((name) => rosters[name]) : []),
    [rosters],
  );
  const ready = wanted.length > 0 && wanted.every((id) => inDrive.includes(id));
  const documents = useDocumentsByIds(ready ? wanted : null);
  return useMemo(() => {
    if (!ready || documents.length < wanted.length) return null;
    const of = (id: string) =>
      (
        documents.find((d) => d.header.id === id)?.state as
          | { global?: { members?: string[] } }
          | undefined
      )?.global?.members ?? [];
    return Object.fromEntries(
      ROLE_ROSTERS.map((name, index) => [name, of(wanted[index])]),
    );
  }, [wanted, ready, documents]);
}

/** The relationship a drive holds each of its documents by. */
export const DRIVE_CHILD = "drive/child";

export type DriveEdge = {
  targetId: string;
  relationshipType: string;
  metadata?: unknown;
};

/**
 * The file nodes of a drive from its outgoing relationships. A
 * reactor-drive links each document as `drive/child` with the document type
 * in the edge's metadata; a document-drive links it as `child` with none,
 * and `typeOf` supplies it then. Sorted by id, so a listing that didn't
 * change compares equal.
 */
export async function filesFromEdges(
  edges: readonly DriveEdge[],
  typeOf: (ids: string[]) => Promise<Map<string, string>>,
): Promise<FileNode[]> {
  const children = edges.filter(
    (edge) =>
      edge.relationshipType === DRIVE_CHILD ||
      edge.relationshipType === "child",
  );
  const declared = (edge: DriveEdge) => {
    const type = (edge.metadata as { documentType?: unknown } | undefined)
      ?.documentType;
    return typeof type === "string" ? type : undefined;
  };
  const missing = children.filter((edge) => !declared(edge));
  const looked = missing.length
    ? await typeOf(missing.map((edge) => edge.targetId))
    : new Map<string, string>();
  const byId = new Map<string, FileNode>();
  for (const edge of children) {
    const documentType = declared(edge) ?? looked.get(edge.targetId);
    if (!documentType) continue;
    byId.set(edge.targetId, {
      id: edge.targetId,
      name: edge.targetId,
      kind: "file",
      documentType,
    });
  }
  return [...byId.values()].sort((a, b) =>
    a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
  );
}

const driveListeners = new Map<string, Set<() => void>>();

/** Tells the listings of `driveId` that this tab added or moved a document in it. */
export function notifyDriveChanged(driveId: string) {
  for (const listener of driveListeners.get(driveId) ?? []) listener();
}

/**
 * The documents a drive holds, read from the drive's outgoing
 * relationships: `drive/child` edges with the document type in their
 * metadata, or `child` edges without one, as the Switchboard reports a
 * workspace drive's on 6.3.0-dev.20. `drives.listNodes` needs a node source
 * only the Switchboard registers (Q29). The relationship subscription
 * reports edges of every type, so it keeps the listing current. Undefined
 * until the first listing.
 */
export function useDriveFiles(driveId: string): FileNode[] | undefined {
  // The hook's client narrows the reads to the hooks' own; the full client
  // is the same reactor, with the relationship reads.
  const browserClient = useReactorClient();
  const getDocuments = useGetDocuments();
  const [files, setFiles] = useState<FileNode[]>();
  useEffect(() => {
    const client = browserClient && getFullReactorClient();
    if (!client) return;
    let current = true;
    // A `child` edge carries no type. The cache loads the listed documents
    // anyway, in one `getMany`, and answers the next listing itself.
    const typeOf = async (ids: string[]) => {
      const documents = await getDocuments(ids).catch(() => []);
      return new Map(
        documents.map((document) => [
          document.header.id,
          document.header.documentType,
        ]),
      );
    };
    const load = async () => {
      const edges: DriveEdge[] = [];
      let page = await client.getOutgoingRelationshipEdges(driveId);
      for (;;) {
        edges.push(...page.results);
        if (!page.next) break;
        page = await page.next();
      }
      const found = await filesFromEdges(edges, typeOf);
      // The cache holds every listed document before its id is published, so
      // the suspending reads below never wait on one. A read that waits
      // swaps the whole workspace for the route's Suspense skeleton and
      // remounts every dialog open in it; deferring the list doesn't prevent
      // it, because a cache change during the deferred render makes React
      // redo that render synchronously.
      await getDocuments(found.map((file) => file.id)).catch(() => undefined);
      const signature = (list: FileNode[] | undefined) =>
        list?.map((f) => `${f.id}:${f.documentType}`).join() ?? "";
      if (current)
        setFiles((previous) =>
          signature(previous) === signature(found) && previous
            ? previous
            : found,
        );
    };
    void load().catch(() => current && setFiles([]));
    const reload = () => void load().catch(() => undefined);
    const unsubscribe = client.subscribe({ parentId: driveId }, reload);
    const local = driveListeners.get(driveId) ?? new Set();
    local.add(reload);
    driveListeners.set(driveId, local);
    return () => {
      current = false;
      unsubscribe();
      local.delete(reload);
    };
  }, [browserClient, getDocuments, driveId]);
  return files;
}
