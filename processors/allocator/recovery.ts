/**
 * 02 "Recovery": when the allocator's tables are gone (a restore of the
 * read-model store, or a cloud Switchboard taking over a workspace) while
 * the documents of workspaces this Switchboard owns still carry numbers,
 * read those documents and rebuild the tables before any operation is
 * handled, so no number a ticket carries, carried or lost to a deletion is
 * given again.
 */
import type { Kysely } from "kysely";
import {
  documentsOfType,
  globalOperations,
  type DocumentSource,
} from "../shared/index.js";
import { DOCUMENT_TYPES } from "../shared/index.js";
import type { AllocatorDB } from "./schema.js";
import * as store from "./store.js";

type WorkspaceState = { slug?: string; switchboard?: { appKey?: string } };
type ProjectState = {
  workspaceId?: string;
  key?: string;
  numberFloor?: number;
};
type TicketState = {
  projectId?: string;
  number?: number | null;
  formerNumbers?: { projectId: string; number: number; reason: string }[];
  plans?: { planId: string; number: number; deletedAt?: string | null }[];
};

export type DeletedKey = store.RecoverySnapshot["deletedKeys"][number];

const parseTime = (raw: string | undefined) =>
  raw ? new Date(/^\d+$/.test(raw) ? Number(raw) : Date.parse(raw)) : null;

/** The snapshot of the owned workspaces' documents a rebuild starts from. */
export async function readSnapshot(
  source: DocumentSource,
  hostKey: string,
  deletedKeys: () => Promise<DeletedKey[]>,
): Promise<store.RecoverySnapshot> {
  const workspaces = (
    await documentsOfType(source, DOCUMENT_TYPES.workspace)
  ).flatMap((doc) => {
    const state = doc.state.global as WorkspaceState;
    return state.switchboard?.appKey === hostKey && state.slug
      ? [{ id: doc.header.id, slug: state.slug }]
      : [];
  });
  const owned = new Set(workspaces.map((w) => w.id));
  const projects = (
    await documentsOfType(source, DOCUMENT_TYPES.project)
  ).flatMap((doc) => {
    const state = doc.state.global as ProjectState;
    return state.workspaceId && owned.has(state.workspaceId) && state.key
      ? [
          {
            id: doc.header.id,
            workspaceId: state.workspaceId,
            key: state.key,
            numberFloor: state.numberFloor ?? 0,
          },
        ]
      : [];
  });
  const ownedProjects = new Set(projects.map((p) => p.id));
  const tickets: store.RecoverySnapshot["tickets"] = [];
  const plans: NonNullable<store.RecoverySnapshot["plans"]> = [];
  for (const doc of await documentsOfType(source, DOCUMENT_TYPES.ticket)) {
    const state = doc.state.global as TicketState;
    if (!state.projectId || !ownedProjects.has(state.projectId)) continue;
    const number = state.number ?? null;
    let assignedAt = parseTime(doc.header.createdAtUtcIso) ?? new Date(0);
    if (number !== null)
      for (const operation of await globalOperations(source, doc.header.id)) {
        const type = operation.action.type;
        const input = operation.action.input as { number?: number };
        if (
          (type === "ASSIGN_NUMBER" || type === "RENUMBER") &&
          input.number === number
        )
          assignedAt = parseTime(operation.timestampUtcMs) ?? assignedAt;
      }
    tickets.push({
      id: doc.header.id,
      projectId: state.projectId,
      number,
      numberAssignedAt: assignedAt,
      formerNumbers: (state.formerNumbers ?? []).filter(
        (former) => former.reason === "MOVED",
      ),
    });
    for (const plan of state.plans ?? [])
      plans.push({
        ticketId: doc.header.id,
        planId: plan.planId,
        number: plan.number,
      });
  }
  return {
    workspaces,
    projects,
    tickets,
    plans,
    deletedKeys: (await deletedKeys()).filter((key) =>
      ownedProjects.has(key.projectId),
    ),
  };
}

/** True when the counters are gone and a document shows a number was given. */
export async function tablesLost(
  db: Kysely<AllocatorDB>,
  snapshot: store.RecoverySnapshot,
): Promise<boolean> {
  const counter = await db
    .selectFrom("project_counters")
    .select("project_id")
    .limit(1)
    .executeTakeFirst();
  if (counter) return false;
  return (
    snapshot.workspaces.length > 0 ||
    snapshot.projects.some((p) => p.numberFloor > 0) ||
    snapshot.tickets.some((t) => t.number !== null) ||
    (snapshot.plans ?? []).length > 0
  );
}

/**
 * Rebuilds the tables from documents when they were lost; returns the
 * `RENUMBER`s two tickets with one number need, or null when nothing was lost.
 */
export async function recoverIfLost(
  db: Kysely<AllocatorDB>,
  source: DocumentSource,
  hostKey: string,
  deletedKeys: () => Promise<DeletedKey[]>,
  now = new Date(),
): Promise<store.NumberDispatch[] | null> {
  const snapshot = await readSnapshot(source, hostKey, deletedKeys);
  if (!(await tablesLost(db, snapshot))) return null;
  return store.rebuild(db, snapshot, now);
}
