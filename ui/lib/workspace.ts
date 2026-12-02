// A workspace as Connect holds it: one drive with the workspace document, a
// project document per project and the ticket documents in each project's
// `/<KEY>/tickets/` folder (02 "Drives"), plus the five rosters that give the
// caller a role (04 "Roles as rosters").
import {
  useDocumentById,
  useDocumentsByIds,
  useGetDocuments,
  useReactorClient,
  useRenownAuth,
} from "@powerhousedao/reactor-browser";
import type { ActionOf, DocumentOf, PHDocument } from "document-model";
import type { Project } from "document-models/project";
import type { Ticket } from "document-models/ticket";
import type { Workspace } from "document-models/workspace";
import { useEffect, useMemo, useState } from "react";

export const WORKSPACE_TYPE = "ticket-landia/workspace";
export const PROJECT_TYPE = "ticket-landia/project";
export const TICKET_TYPE = "ticket-landia/ticket";
export const ROSTER_TYPE = "powerhouse/reactor-group";

export type WorkspaceDocument = DocumentOf<typeof Workspace>;
export type ProjectDocument = DocumentOf<typeof Project>;
export type TicketDocument = DocumentOf<typeof Ticket>;
export type WorkspaceAction = ActionOf<typeof Workspace>;
export type ProjectAction = ActionOf<typeof Project>;
export type TicketAction = ActionOf<typeof Ticket>;
export type WorkspaceState = WorkspaceDocument["state"]["global"];
export type ProjectState = ProjectDocument["state"]["global"];
export type TicketState = TicketDocument["state"]["global"];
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
 * A ticket's key (05 "Provisional key"): `TL-42` once numbered, else
 * `TL-·k3f9` from the first four characters of its document id.
 */
export function ticketKey(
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

/** The project a ticket document lives in, from its state. */
export const projectOf = (
  ticket: TicketDocument,
  projects: readonly ProjectDocument[],
) => projects.find((p) => p.header.id === ticket.state.global.projectId);

/**
 * Looks `ref` up among the tickets this device holds (06 "Ticket open
 * mode"): a current key, a moved ticket's former key, a provisional key or a
 * document id. Keys compare without case. Undefined when nothing matches.
 */
export function findTicket(
  ref: string,
  tickets: readonly TicketDocument[],
  projects: readonly ProjectDocument[],
): TicketDocument | undefined {
  const byId = tickets.find((t) => t.header.id === ref);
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
    const pending = tickets.filter(
      (t) =>
        t.state.global.number == null &&
        t.header.id.slice(0, 4).toUpperCase() === provisional[2],
    );
    // A provisional key keeps working after a move, which changes its prefix.
    return (
      pending.find(
        (t) => keyOfProject.get(t.state.global.projectId) === provisional[1],
      ) ?? pending[0]
    );
  }
  const match = /^([A-Z][A-Z0-9]{0,9})-(\d+)$/.exec(upper);
  if (!match) return undefined;
  const [, key, digits] = match;
  const number = Number(digits);
  const current = tickets.find(
    (t) =>
      t.state.global.number === number &&
      keyOfProject.get(t.state.global.projectId) === key,
  );
  if (current) return current;
  return tickets.find((t) =>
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
  tickets: TicketDocument[];
  /** The signed-in address, lowercase. */
  me: string | undefined;
  role: Role | null;
  /** The role the rosters give `address`. */
  roleFor: (address: string) => Role | null;
  /**
   * The project folder ids by project id: `/<KEY>/` and its `tickets/`.
   * Empty while folders can't be listed (useDriveFiles); tickets then go to
   * the drive's root.
   */
  folders: Map<string, { root?: string; tickets?: string }>;
};

/**
 * Every document of the workspace drive `driveId` that the screens read:
 * undefined while the workspace document loads, null for a drive that has
 * none (a drive that isn't a workspace).
 */
export function useWorkspaceData(
  driveId: string,
): Omit<WorkspaceData, "slug"> | null | undefined {
  const files = useDriveFiles(driveId);
  const ids = (type: string) => filesOfType(files ?? [], type).map((n) => n.id);
  const workspaceId = ids(WORKSPACE_TYPE)[0];
  const [workspaceDocument] = useDocumentById(workspaceId);
  const workspace = workspaceDocument as WorkspaceDocument | undefined;
  const projects = useDocumentsByIds(ids(PROJECT_TYPE)) as ProjectDocument[];
  const tickets = useDocumentsByIds(ids(TICKET_TYPE)) as TicketDocument[];
  const rosterMembers = useRosterMembers(workspace?.state.global.rosters);
  const { address } = useRenownAuth();
  const me = address?.toLowerCase();
  return useMemo(() => {
    if (files === undefined) return undefined;
    if (!workspaceId) return null;
    if (!workspace) return undefined;
    const founder = workspace.state.global.members[0]?.address.toLowerCase();
    const roleFor = (member: string) =>
      rosterMembers
        ? roleOf(member, rosterMembers)
        : rosterFallback(member, founder, workspace.state.global.members);
    return {
      driveId,
      workspace,
      projects,
      tickets,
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
    tickets,
    rosterMembers,
    me,
  ]);
}

/**
 * The role of a member when no roster document can be read. Connect on
 * 6.3.0-dev.17 has no `powerhouse/reactor-group` model, so it can't load
 * the rosters 04 reads roles from; then the workspace's first member, its
 * creator (02 "createWorkspace" step 6), is the owner and every other
 * member a member. The Switchboard still enforces the real grants.
 */
export function rosterFallback(
  address: string,
  founder: string | undefined,
  members: readonly { address: string }[],
): Role | null {
  const lower = address.toLowerCase();
  if (lower === founder) return "owner";
  return members.some((m) => m.address.toLowerCase() === lower)
    ? "member"
    : null;
}

/** The members of each roster, or null while none of them can be read. */
function useRosterMembers(rosters: Rosters | undefined): RosterMembers | null {
  const getDocuments = useGetDocuments();
  const [members, setMembers] = useState<RosterMembers | null>(null);
  useEffect(() => {
    if (!rosters) return;
    let current = true;
    const ids = {
      owners: rosters.owners,
      admins: rosters.admins,
      members: rosters.members,
      guests: rosters.guests,
    };
    getDocuments(Object.values(ids).filter(Boolean)).then(
      (documents) => {
        if (!current) return;
        if (documents.length === 0) return setMembers(null);
        const of = (id: string) =>
          (
            documents.find((d) => d.header.id === id)?.state as
              | { global?: { members?: string[] } }
              | undefined
          )?.global?.members ?? [];
        setMembers({
          owners: of(ids.owners),
          admins: of(ids.admins),
          members: of(ids.members),
          guests: of(ids.guests),
        });
      },
      () => current && setMembers(null),
    );
    return () => {
      current = false;
    };
  }, [rosters, getDocuments]);
  return members;
}

/**
 * The documents a drive holds, from their "child" relationships to the
 * drive. A workspace drive is a reactor-drive, whose nodes Connect can't
 * list (Q29), so neither its folders nor `useDriveNodes` are available;
 * every document added to a drive is its child either way. Undefined until
 * the first listing.
 */
const driveListeners = new Map<string, Set<() => void>>();
const RELIST_MS = 5000;

/** Tells the listings of `driveId` that this tab added or moved a document in it. */
export function notifyDriveChanged(driveId: string) {
  for (const listener of driveListeners.get(driveId) ?? []) listener();
}

export function useDriveFiles(driveId: string): FileNode[] | undefined {
  const client = useReactorClient();
  const [files, setFiles] = useState<FileNode[]>();
  useEffect(() => {
    if (!client) return;
    let current = true;
    const load = async () => {
      const found: FileNode[] = [];
      let page = await client.find({ parentId: driveId });
      for (;;) {
        for (const document of page.results) {
          found.push({
            id: document.header.id,
            name: document.header.name,
            kind: "file",
            documentType: document.header.documentType,
          });
        }
        if (!page.next) break;
        page = await page.next();
      }
      found.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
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
    // A listing taken while Connect's reactor is still loading the drive can
    // come back short, and the subscription doesn't always report the
    // children that arrive later, so the listing is also taken again.
    const timer = setInterval(reload, RELIST_MS);
    const local = driveListeners.get(driveId) ?? new Set();
    local.add(reload);
    driveListeners.set(driveId, local);
    return () => {
      current = false;
      unsubscribe();
      clearInterval(timer);
      local.delete(reload);
    };
  }, [client, driveId]);
  return files;
}
