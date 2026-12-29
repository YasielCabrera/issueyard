import type { RequestClients } from "@powerhousedao/reactor-api";
import type { PHDocument } from "document-model";
import type { AdminContext } from "./admin.js";
import { fail, notFound } from "./errors.js";

type Reader = RequestClients["read"];

export const isChild = (type: string) =>
  type === "child" || type === "drive/child";

/** Include both historical containment representations, even when one spans pages. */
export async function linkedIds(
  read: Reader,
  id: string,
  direction: "incoming" | "outgoing",
) {
  const ids = new Set<string>();
  const seen = new Set<string>();
  let cursor = "";
  for (;;) {
    const page =
      direction === "incoming"
        ? await read.getIncomingRelationshipEdges(id, undefined, undefined, {
            cursor,
            limit: 500,
          })
        : await read.getOutgoingRelationshipEdges(id, undefined, undefined, {
            cursor,
            limit: 500,
          });
    for (const edge of page.results) {
      if (isChild(edge.relationshipType))
        ids.add(direction === "incoming" ? edge.sourceId : edge.targetId);
    }
    if (!page.nextCursor) return [...ids];
    if (seen.has(page.nextCursor))
      fail("INVALID_INPUT", "The drive listing did not finish.");
    seen.add(page.nextCursor);
    cursor = page.nextCursor;
  }
}

export async function documentsOf(
  read: Reader,
  search: Parameters<Reader["find"]>[0],
) {
  const documents: PHDocument[] = [];
  const seen = new Set<string>();
  let cursor = "";
  for (;;) {
    const page = await read.find(search, undefined, { cursor, limit: 500 });
    documents.push(...page.results);
    if (!page.nextCursor) return documents;
    if (seen.has(page.nextCursor))
      fail("INVALID_INPUT", "The document listing did not finish.");
    seen.add(page.nextCursor);
    cursor = page.nextCursor;
  }
}

/** The workspaces linked to a drive. Undefined when the listing was incomplete. */
export type WorkspacesByDrive = (driveId: string) => PHDocument[] | undefined;

/**
 * Lists every workspace and its drives once, for a pass that checks them all.
 * Without it each check lists them again, so a pass costs their number squared.
 */
export async function workspacesByDrive(
  read: Reader,
): Promise<WorkspacesByDrive> {
  try {
    const workspaces = await documentsOf(read, { type: "issueyard/workspace" });
    const byDrive = new Map<string, PHDocument[]>();
    for (const workspace of workspaces) {
      if (workspace.header.documentType !== "issueyard/workspace") continue;
      for (const id of await linkedIds(read, workspace.header.id, "incoming"))
        byDrive.set(id, [...(byDrive.get(id) ?? []), workspace]);
    }
    return (driveId) => byDrive.get(driveId) ?? [];
  } catch {
    // Never use a partial answer. Each check then reads its own drive.
    return () => undefined;
  }
}

export async function childrenOfType(
  read: Reader,
  driveId: string,
  type: string,
  listed?: WorkspacesByDrive,
) {
  const known = type === "issueyard/workspace" ? listed?.(driveId) : undefined;
  if (known) return known;
  // dev.20 authorizes outgoing edges by loading every target document.
  // For a dedicated owner with a handful of workspaces, follow the same
  // containment relation in reverse. This reads drive roots, never issues.
  // Keep the probe within one small batch. A partial type index cannot
  // establish uniqueness, so it always falls through to the full traversal.
  if (type === "issueyard/workspace") {
    const small = await read.find({ type }, undefined, {
      cursor: "",
      limit: 16,
    });
    if (!small.nextCursor && !small.next) {
      const workspaces = small.results.filter(
        (d) => d.header.documentType === type,
      );
      const parents = await Promise.all(
        workspaces.map((d) => linkedIds(read, d.header.id, "incoming")),
      ).catch(() => undefined);
      // Another workspace's edges may be unavailable. Never use a partial
      // answer. Read the selected drive's outgoing edges instead.
      if (parents)
        return workspaces.filter((_, i) => parents[i].includes(driveId));
    }
  }
  const ids = await linkedIds(read, driveId, "outgoing");
  // In dev.20 find({ids,type}) hydrates every ID and then filters in JS.
  // On a large drive, try one bounded page of the usually much smaller
  // workspace/project/account type index first. Use only a complete result.
  // A large tenant index still takes the drive-scoped, paginated path.
  const pageSize = 500;
  if (ids.length > pageSize) {
    const page = await read.find({ type }, undefined, {
      cursor: "",
      limit: pageSize,
    });
    if (!page.nextCursor && !page.next) {
      const linked = new Set(ids);
      return page.results.filter(
        (doc) => linked.has(doc.header.id) && doc.header.documentType === type,
      );
    }
  }
  const children: PHDocument[] = [];
  for (let i = 0; i < ids.length; i += pageSize) {
    children.push(
      ...(await documentsOf(read, { type, ids: ids.slice(i, i + pageSize) })),
    );
  }
  return children;
}

export const ambiguousDrive = (): never =>
  fail(
    "INVALID_INPUT",
    "The organization and drive could not be matched uniquely. No data was changed.",
  );

/** A stale index entry cannot pick a winner between two drives or two organizations. */
export async function primaryDriveDocument(
  context: Pick<AdminContext, "botRead" | "index">,
  workspaceId: string,
  listed?: WorkspacesByDrive,
) {
  const { botRead: read } = context;
  const parents = await linkedIds(read, workspaceId, "incoming");
  if (!parents.length) return notFound("workspace");
  if (parents.length !== 1) return ambiguousDrive();
  const [driveId] = parents;
  const [root, children, row] = await Promise.all([
    read.get(driveId),
    childrenOfType(read, driveId, "issueyard/workspace", listed),
    context.index
      .selectFrom("workspaces")
      .select("drive_id")
      .where("id", "=", workspaceId)
      .executeTakeFirst(),
  ]);
  if (
    root.header.id !== driveId ||
    !["powerhouse/reactor-drive", "powerhouse/document-drive"].includes(
      root.header.documentType,
    ) ||
    children.length !== 1 ||
    children[0].header.id !== workspaceId ||
    (row && row.drive_id !== driveId)
  )
    return ambiguousDrive();
  return root;
}

export async function primaryDrive(
  context: Pick<AdminContext, "botRead" | "index">,
  workspaceId: string,
  listed?: WorkspacesByDrive,
) {
  return (await primaryDriveDocument(context, workspaceId, listed)).header.id;
}

/** A restricted drive can only be offered for the project that owns it. */
export async function registeredProjectDrive(
  read: Reader,
  workspaceId: string,
  primaryId: string,
  entry: {
    projectId: string;
    driveId: string;
    rosterId?: string | null;
    restricted: boolean;
  },
  listed?: WorkspacesByDrive,
) {
  const { driveId, projectId, rosterId } = entry;
  if (!entry.restricted || !rosterId || !driveId || driveId === primaryId)
    return false;
  const [drive, projects, workspaces, parents, roster, rosterParents] =
    await Promise.all([
      read.get(driveId),
      childrenOfType(read, driveId, "issueyard/project"),
      childrenOfType(read, driveId, "issueyard/workspace", listed),
      linkedIds(read, projectId, "incoming"),
      read.get(rosterId),
      linkedIds(read, rosterId, "incoming"),
    ]);
  if (
    drive.header.id !== driveId ||
    drive.header.documentType !== "powerhouse/reactor-drive" ||
    workspaces.length ||
    projects.length !== 1 ||
    projects[0].header.id !== projectId ||
    roster.header.documentType !== "powerhouse/reactor-group" ||
    roster.header.id !== rosterId ||
    parents.length !== 1 ||
    parents[0] !== driveId ||
    rosterParents.length !== 1 ||
    rosterParents[0] !== driveId
  )
    return false;
  const { global: project } = projects[0].state as unknown as {
    global: { workspaceId: string; rosterId: string; restricted: boolean };
  };
  return (
    project.restricted &&
    project.workspaceId === workspaceId &&
    project.rosterId === rosterId
  );
}
