import type { DriveWrites } from "./drive-context.js";
import { driveText } from "../strings/drive.js";
import {
  getPHStore,
  markLocalDriveWrite,
} from "@powerhousedao/reactor-browser";
import type { Action, Operation } from "document-model";
import { issuePolicy } from "../../document-models/issue/policy.js";
import { browserProfile } from "./browser-profile.js";
import { getFullReactorClient } from "./reactor.js";
import { active, storedAddress, type Session } from "./organization-owner.js";
import {
  atLeast,
  ISSUE_TYPE,
  notifyDriveChanged,
  projectDrive,
  type WorkspaceState,
  type WorkspaceData,
} from "./workspace.js";

type Client = NonNullable<ReturnType<typeof getFullReactorClient>>;
type Draft = Awaited<ReturnType<Client["read"]["newDocument"]>>;
export type IssueCreation = {
  document: Draft;
  driveId: string;
  folderId?: string;
  actions: Action[];
};
type Check = (receipt: unknown) => void;
type Scope = Omit<WorkspaceData, "slug">;
const interrupted = "issueyard:interrupted-creation";
const prefix = (address: string, state: WorkspaceState, driveId: string) =>
  "issueyard:creating:v1:" +
  JSON.stringify([
    address,
    state.switchboard.appKey,
    storedAddress(state.switchboard.url!),
    driveId,
  ]) +
  ":";

function signedIn() {
  const user = getPHStore()?.renown?.user;
  const expiration = user?.credential?.expirationDate;
  if (expiration && !(Date.parse(expiration) > Date.now())) return;
  return user?.address.toLowerCase();
}

async function operations(client: Client, id: string, scope: string) {
  const result: Operation[] = [];
  let page = await client.read.getOperations(
    id,
    { scopes: [scope] },
    undefined,
    { cursor: "", limit: 500 },
  );
  for (;;) {
    result.push(...page.results);
    if (!page.next) return result;
    page = await page.next();
  }
}

function conflict(): never {
  throw new Error(driveText("drive.creation.changed"));
}

/** Resume a partial batch only after proving ownership of the existing file.
 * A soft deletion, an inaccessible document or an unknown parent is never
 * equivalent to a new document. */
export async function finishCreation(
  client: Client,
  record: IssueCreation,
  session: Session,
  check: Check,
  resume: boolean,
  writes?: DriveWrites,
) {
  const { document, driveId, folderId, actions } = record;
  const { id, documentType } = document.header;
  if (
    !id ||
    documentType !== ISSUE_TYPE ||
    !actions[0]?.id ||
    actions[0].type !== "INIT_ISSUE"
  )
    conflict();
  active(session);
  markLocalDriveWrite(driveId);
  let remaining = actions;
  if (resume && (await client.write.isDocumentIdTaken(id))) {
    const held = await client.read.get(id);
    if (held.header.id !== id || held.header.documentType !== documentType)
      conflict();
    const creation = (await operations(client, id, "document")).filter(
      (op) => op.action.type === "CREATE_DOCUMENT",
    );
    const [birth] = creation;
    if (
      creation.length !== 1 ||
      birth.error ||
      authorOf(birth) !== session.address
    )
      conflict();
    const existing = await operations(client, id, "global");
    const applied = new Set<string>();
    for (const op of existing) {
      const found = actions.find((a) => a.id === op.action.id);
      if (!found) {
        if (op.action.type === "INIT_ISSUE" || !applied.has(actions[0].id))
          conflict();
        continue;
      }
      if (
        op.skip ||
        op.error ||
        op.action.type !== found.type ||
        authorOf(op) !== session.address ||
        Reflect.get(op, "denied") ||
        Reflect.get(op, "deniedReason")
      )
        conflict();
      applied.add(found.id);
    }
    remaining = actions.filter((a) => !applied.has(a.id));
    if (applied.size && !applied.has(actions[0].id)) conflict();
    const parents = new Set<string>();
    let edges = await client.read.getIncomingRelationshipEdges(id);
    for (;;) {
      for (const edge of edges.results) {
        if (
          edge.relationshipType === "drive/child" ||
          edge.relationshipType === "child"
        )
          parents.add(edge.sourceId);
      }
      if (!edges.next) break;
      edges = await edges.next();
    }
    if (parents.size && (parents.size !== 1 || !parents.has(driveId)))
      conflict();
    if (!parents.size) {
      if (applied.size) conflict();
      active(session);
      const linked = await client.write.addRelationship(
        driveId,
        id,
        "drive/child",
        { kind: "file", documentType, parentFolderId: folderId ?? null },
      );
      check(await linked.readable);
    }
  } else {
    active(session);
    const file = await client.write.drives.addFile(driveId, document, folderId);
    if (file.documentId !== id) conflict();
    check(await file.readable);
  }
  if (remaining.length) {
    active(session);
    writes?.added(id);
    check(await (await client.write.execute(id, "main", remaining)).readable);
  }
  notifyDriveChanged(driveId);
}

function authorOf(operation: Operation) {
  // Old histories and interrupted writes can lack the signer.
  const signer: { user?: { address?: string } } | undefined =
    operation.action.context?.signer;
  return signer?.user?.address?.toLowerCase();
}

async function locked(key: string, work: () => Promise<void>) {
  if (!("locks" in navigator) || typeof navigator.locks.request !== "function")
    throw new Error(driveText("drive.creation.locks"));
  await navigator.locks.request(key, work);
}

/** A write-ahead record covers the gap between addFile and INIT_ISSUE.
 * Reactor owns the signed operations once the local write is readable. */
export async function createBrowserIssue(
  client: Client,
  state: WorkspaceState,
  record: IssueCreation,
  check: Check,
  onPrepared?: () => void,
) {
  const address = signedIn();
  if (!address) throw new Error(driveText("drive.creation.signIn"));
  const session = { address, current: () => signedIn() === address };
  const key =
    prefix(address, state, record.driveId) + record.document.header.id;
  await locked(key, async () => {
    active(session);
    if (localStorage.getItem(key)) conflict();
    localStorage.setItem(key, JSON.stringify(record));
    try {
      // The recovery record now owns the original ID and all signed inputs.
      // Do not leave a second submittable form after a crash.
      onPrepared?.();
      await finishCreation(client, record, session, check, false);
      localStorage.removeItem(key);
    } finally {
      window.dispatchEvent(new Event(interrupted));
    }
  });
}

export function pendingCreations(scope: Scope) {
  const { workspace, me, driveId, projects } = scope;
  if (!browserProfile() || !me || !workspace.state.global.switchboard.url)
    return [];
  const drives = new Set([
    driveId,
    ...projects.flatMap((p) =>
      workspace.state.global.projects
        .filter((e) => e.projectId === p.header.id)
        .map((e) => e.driveId),
    ),
  ]);
  const prefixes = [...drives].map((d) =>
    prefix(me, workspace.state.global, d),
  );
  return Object.keys(localStorage)
    .filter((key) => prefixes.some((p) => key.startsWith(p)))
    .map((key) => {
      try {
        return {
          key,
          title: (JSON.parse(localStorage.getItem(key)!) as IssueCreation)
            .document.header.name,
        };
      } catch {
        return { key, title: driveText("drive.creation.unreadable") };
      }
    });
}

/** The text of a saved issue, for a person who has to create it again. */
export function creationText(key: string) {
  const saved = localStorage.getItem(key) ?? "";
  try {
    const { document, actions } = JSON.parse(saved) as IssueCreation;
    const input = actions[0]?.input as
      | { title?: string; description?: string | null }
      | undefined;
    return [input?.title ?? document.header.name, input?.description]
      .filter(Boolean)
      .join("\n\n");
  } catch {
    return saved;
  }
}

export function discardCreation(key: string) {
  localStorage.removeItem(key);
  window.dispatchEvent(new Event(interrupted));
}

export function watchCreations(onChange: () => void) {
  window.addEventListener(interrupted, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(interrupted, onChange);
    window.removeEventListener("storage", onChange);
  };
}

export async function recoverCreation(
  key: string,
  current: () => Scope | undefined,
  check: Check,
  drive?: DriveWrites,
) {
  const address = signedIn();
  const client = getFullReactorClient(drive);
  if (!client || !address) throw new Error(driveText("drive.creation.resume"));
  await locked(key, async () => {
    const text = localStorage.getItem(key);
    if (!text) return;
    const record = JSON.parse(text) as IssueCreation;
    const init = record.actions[0]?.input as {
      projectId: string;
      statusId: string;
    };
    const valid = () => {
      const scope = current();
      if (
        !scope ||
        address !== signedIn() ||
        scope.me !== address ||
        !atLeast(scope.role, "member")
      )
        return false;
      const state = scope.workspace.state.global;
      const project = scope.projects.find(
        (p) => p.header.id === init.projectId,
      );
      const policy = issuePolicy(
        state.rosters,
        state.switchboard.address ?? "",
      );
      return (
        !!project &&
        !project.state.global.archivedAt &&
        project.state.global.statuses.some((s) => s.id === init.statusId) &&
        projectDrive(scope.driveId, state, project) === record.driveId &&
        key ===
          prefix(address, state, record.driveId) + record.document.header.id &&
        JSON.stringify((record.document.state as { auth?: unknown }).auth) ===
          JSON.stringify(policy)
      );
    };
    if (!valid()) conflict();
    await finishCreation(
      client,
      record,
      { address, current: valid },
      check,
      true,
      drive,
    );
    localStorage.removeItem(key);
    window.dispatchEvent(new Event(interrupted));
  });
}
