/**
 * What the notifier knows of the workspace, project and roster documents
 * (`notifier_access`): kept current by their operations, and read from the
 * documents when a row is missing, or for a workspace or project older than
 * `STALE_MS` (the notifier registers with `startFrom: current`, so history
 * never fills it). A roster row is read once and then follows only the bot's
 * operations, so a forged one never admits anybody.
 */
import type { Kysely } from "kysely";
import type { RosterIds } from "../../document-models/shared/policy.js";
import {
  globalStateOf,
  type BotKeys,
  type Clock,
  type StoredDocument,
} from "../shared/index.js";
import type { DB } from "./schema.js";

export type NotifierDocuments = {
  read(id: string): Promise<StoredDocument | undefined>;
  driveOf(id: string): Promise<string | undefined>;
};

export type MemberInfo = {
  address: string;
  handle: string;
  displayName: string | null;
  githubLogin: string | null;
  autoWatch: boolean | null;
};

export type AgentInfo = {
  id: string;
  label: string;
  appKey: string;
  onBehalfOf: string;
};

export type WorkspaceAccess = {
  id: string;
  driveId: string;
  bot: BotKeys;
  botAddresses: string[];
  rosters: RosterIds;
  autoWatch: boolean;
  members: MemberInfo[];
  agents: AgentInfo[];
};

export type ProjectAccess = {
  id: string;
  workspaceId: string;
  restricted: boolean;
  rosterId: string | null;
};

const STALE_MS = 5 * 60 * 1000;

type WorkspaceState = {
  switchboard?: { appKey?: string; address?: string | null };
  formerSwitchboards?: {
    appKey: string;
    replacedAt: string;
    address?: string | null;
  }[];
  rosters?: RosterIds;
  members?: {
    address: string;
    handle: string;
    displayName?: string | null;
    githubLogin?: string | null;
    autoWatch?: boolean | null;
  }[];
  agents?: {
    id: string;
    label: string;
    appKey: string;
    onBehalfOf: string;
  }[];
  settings?: { autoWatch?: boolean };
};

type ProjectState = {
  workspaceId?: string;
  restricted?: boolean;
  rosterId?: string | null;
};

export function workspaceAccessOf(
  id: string,
  state: WorkspaceState,
  driveId: string,
): WorkspaceAccess | undefined {
  if (!state.switchboard?.appKey || !state.rosters) return undefined;
  const former = state.formerSwitchboards ?? [];
  return {
    id,
    driveId,
    bot: { current: state.switchboard.appKey, former },
    botAddresses: [
      state.switchboard.address,
      ...former.map((entry) => entry.address),
    ]
      .filter((address): address is string => !!address)
      .map((address) => address.toLowerCase()),
    rosters: state.rosters,
    autoWatch: state.settings?.autoWatch ?? true,
    members: (state.members ?? []).map((member) => ({
      address: member.address.toLowerCase(),
      handle: member.handle,
      displayName: member.displayName ?? null,
      githubLogin: member.githubLogin ?? null,
      autoWatch: member.autoWatch ?? null,
    })),
    agents: (state.agents ?? []).map((agent) => ({
      id: agent.id,
      label: agent.label,
      appKey: agent.appKey,
      onBehalfOf: agent.onBehalfOf.toLowerCase(),
    })),
  };
}

export class Access {
  private readonly drives = new Map<string, string>();
  private readonly db: Kysely<DB>;
  private readonly docs: NotifierDocuments;
  private readonly clock: Clock;

  constructor(db: Kysely<DB>, docs: NotifierDocuments, clock: Clock) {
    this.db = db;
    this.docs = docs;
    this.clock = clock;
  }

  /** The drive that holds a document (Q31), remembered for the process. */
  async driveOf(documentId: string): Promise<string | undefined> {
    const known = this.drives.get(documentId);
    if (known) return known;
    const drive = await this.docs.driveOf(documentId);
    if (drive) this.drives.set(documentId, drive);
    return drive;
  }

  /** A stored row, unless it is older than `maxAgeMs` (never stale by default). */
  private async row<T>(
    kind: string,
    id: string,
    maxAgeMs = Number.POSITIVE_INFINITY,
  ): Promise<T | undefined> {
    const row = await this.db
      .selectFrom("notifier_access")
      .select(["data", "loaded_at"])
      .where("kind", "=", kind)
      .where("id", "=", id)
      .executeTakeFirst();
    if (!row) return undefined;
    const age = this.clock.nowMs() - new Date(row.loaded_at).getTime();
    return age < maxAgeMs ? (row.data as T) : undefined;
  }

  private async store(kind: string, id: string, data: object): Promise<void> {
    const loaded_at = this.clock.now();
    await this.db
      .insertInto("notifier_access")
      .values({ kind, id, data: data as never, loaded_at })
      .onConflict((oc) =>
        oc
          .columns(["kind", "id"])
          .doUpdateSet({ data: data as never, loaded_at }),
      )
      .execute();
  }

  async workspace(id: string): Promise<WorkspaceAccess | undefined> {
    const held = await this.row<WorkspaceAccess>("workspace", id, STALE_MS);
    if (held) return held;
    const document = await this.docs.read(id);
    const state = document?.state.global as WorkspaceState | undefined;
    const driveId = (await this.driveOf(id)) ?? "";
    const access = state ? workspaceAccessOf(id, state, driveId) : undefined;
    if (access) await this.store("workspace", id, access);
    return access;
  }

  async refreshWorkspace(
    id: string,
    state: WorkspaceState,
  ): Promise<WorkspaceAccess | undefined> {
    const driveId = (await this.driveOf(id)) ?? "";
    const access = workspaceAccessOf(id, state, driveId);
    if (access) await this.store("workspace", id, access);
    return access;
  }

  /** The workspace as stored, however old, for judging an operation on it. */
  async knownWorkspace(id: string): Promise<WorkspaceAccess | undefined> {
    const row = await this.db
      .selectFrom("notifier_access")
      .select("data")
      .where("kind", "=", "workspace")
      .where("id", "=", id)
      .executeTakeFirst();
    return row?.data as WorkspaceAccess | undefined;
  }

  async project(id: string): Promise<ProjectAccess | undefined> {
    const held = await this.row<ProjectAccess>("project", id, STALE_MS);
    if (held) return held;
    const state = (await this.docs.read(id))?.state.global as
      | ProjectState
      | undefined;
    return state ? this.refreshProject(id, state) : undefined;
  }

  async refreshProject(
    id: string,
    state: ProjectState,
  ): Promise<ProjectAccess | undefined> {
    if (!state.workspaceId) return undefined;
    const access: ProjectAccess = {
      id,
      workspaceId: state.workspaceId,
      restricted: state.restricted ?? false,
      rosterId: state.rosterId ?? null,
    };
    await this.store("project", id, access);
    return access;
  }

  async roster(id: string): Promise<string[]> {
    const held = await this.row<{ members: string[] }>("roster", id);
    if (held) return held.members;
    const state = (await this.docs.read(id))?.state.global as
      | { members?: string[] }
      | undefined;
    return this.refreshRoster(id, state?.members ?? []);
  }

  /** The workspace a role or project roster belongs to, among those the notifier knows. */
  async rosterWorkspace(rosterId: string): Promise<string | undefined> {
    const rows = await this.db
      .selectFrom("notifier_access")
      .select(["kind", "id", "data"])
      .where("kind", "in", ["workspace", "project"])
      .execute();
    for (const row of rows) {
      if (row.kind === "workspace") {
        const { rosters } = row.data as { rosters?: Record<string, string> };
        if (rosters && Object.values(rosters).includes(rosterId)) return row.id;
      } else {
        const project = row.data as { rosterId?: string; workspaceId?: string };
        if (project.rosterId === rosterId) return project.workspaceId;
      }
    }
    return undefined;
  }

  async refreshRoster(id: string, members: string[]): Promise<string[]> {
    const lowered = members.map((address) => address.toLowerCase());
    await this.store("roster", id, { members: lowered });
    return lowered;
  }

  /** Who may read a project: its roster when restricted, else every role roster (rule 4). */
  async readers(
    workspace: WorkspaceAccess,
    project: ProjectAccess | undefined,
  ): Promise<Set<string>> {
    if (project?.restricted && project.rosterId)
      return new Set(await this.roster(project.rosterId));
    const { owners, admins, members, guests } = workspace.rosters;
    const all = await Promise.all(
      [owners, admins, members, guests].map((id) => this.roster(id)),
    );
    return new Set(all.flat());
  }

  /** Workspace owners and admins. */
  async admins(workspace: WorkspaceAccess): Promise<string[]> {
    const lists = await Promise.all(
      [workspace.rosters.owners, workspace.rosters.admins].map((id) =>
        this.roster(id),
      ),
    );
    return [...new Set(lists.flat())];
  }
}

export const workspaceStateOf = (entry: Parameters<typeof globalStateOf>[0]) =>
  globalStateOf<WorkspaceState>(entry);
export const projectStateOf = (entry: Parameters<typeof globalStateOf>[0]) =>
  globalStateOf<
    ProjectState & {
      repositories?: { id: string; owner: string; name: string }[];
    }
  >(entry);
