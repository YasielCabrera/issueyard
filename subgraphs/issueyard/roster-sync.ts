/**
 * The roster sync job of 04 "Roles as rosters": mirrors the role rosters of
 * every workspace this Switchboard owns into the permission tables, so the
 * drive gate admits the same addresses the roles name. Membership is folded
 * from the roster's operations, and only from those the bot signed and the
 * reducer applied, so a roster operation from any other signer admits
 * nobody (14 §4). It runs after each roster operation and once a minute, and
 * a membership mutation runs it for its workspace before it returns. A
 * restricted project's drive admits its own roster, the owners and the admins.
 * Each admitted address brings its devices' keys (04 "Devices").
 */
import type {
  DocumentPermissionService,
  RequestClients,
} from "@powerhousedao/reactor-api";
import type { RosterIds } from "../../document-models/shared/policy.js";
import { signedByBot, type BotKeys } from "../../processors/shared/index.js";
import { deviceKeysOf } from "../../processors/sharing/index.js";
import {
  documentsOf,
  linkedIds,
  type WorkspacesByDrive,
  primaryDrive,
  registeredProjectDrive,
} from "./drive-graph.js";
import type { AdminContext, WorkspaceState } from "./admin.js";

export type RosterOperation = {
  action: {
    type: string;
    input: unknown;
    context?: {
      signer?: { user?: { address?: string }; app?: { key?: string } };
    };
  };
  timestampUtcMs: string;
  error?: string | null;
  deniedReason?: string | null;
};

export type RestrictedDrive = { driveId: string; rosterId: string };

export type OwnedWorkspace = {
  icon?: string | null;
  workspaceId: string;
  driveId: string;
  rosters: RosterIds;
  /** The drives of restricted projects, each with its roster. */
  restricted?: RestrictedDrive[];
  bot: BotKeys;
  /** Addresses this and former bots signed with; their table rows are ours. */
  botAddresses: string[];
};

export type PermissionTables = Pick<
  DocumentPermissionService,
  "getDocumentPermissions" | "grantPermission" | "revokePermission"
>;

export type RosterSyncDeps = {
  /** The workspaces whose `switchboard.appKey` is this Switchboard's key. */
  ownedWorkspaces(): Promise<OwnedWorkspace[]>;
  operations(rosterId: string): Promise<RosterOperation[]>;
  tables: PermissionTables;
  /** The keys of an account's non-revoked devices; defaults to the `devices` table. */
  deviceKeys?(address: string): Promise<string[]>;
  warn(line: string): void;
};

type SyncDeps = Pick<RosterSyncDeps, "operations" | "tables" | "deviceKeys">;

const ROLE_ROSTERS = ["owners", "admins", "members", "guests", "bots"] as const;

function at(operation: RosterOperation): Date {
  const raw = operation.timestampUtcMs;
  return new Date(/^\d+$/.test(raw) ? Number(raw) : Date.parse(raw));
}

/** The roster's members from the bot's applied `ADD_MEMBER` and `REMOVE_MEMBER`. */
export function rosterMembers(
  operations: readonly RosterOperation[],
  bot: BotKeys,
): Set<string> {
  const members = new Set<string>();
  for (const operation of operations) {
    if (operation.error || operation.deniedReason) continue;
    const signer = operation.action.context?.signer;
    const byBot = signedByBot(
      {
        address: signer?.user?.address?.toLowerCase() ?? null,
        appKey: signer?.app?.key ?? null,
      },
      bot,
      at(operation),
    );
    if (!byBot) continue;
    const address = (
      operation.action.input as { address?: string } | undefined
    )?.address?.toLowerCase();
    if (!address) continue;
    if (operation.action.type === "ADD_MEMBER") members.add(address);
    else if (operation.action.type === "REMOVE_MEMBER") members.delete(address);
  }
  return members;
}

export type SyncResult = { granted: string[]; revoked: string[] };

/**
 * Makes one drive's table rows match `wanted` and the devices of each
 * address in it: WRITE for each, and no row the bot granted for anyone else.
 * Rows an operator granted by hand are left alone.
 */
async function reconcile(
  deps: SyncDeps,
  workspace: OwnedWorkspace,
  driveId: string,
  addresses: Set<string>,
): Promise<SyncResult> {
  const keysOf = deps.deviceKeys ?? deviceKeysOf;
  const wanted = new Set(addresses);
  for (const address of addresses)
    for (const key of await keysOf(address)) wanted.add(key.toLowerCase());
  const ours = new Set(workspace.botAddresses.map((a) => a.toLowerCase()));
  const granter = workspace.botAddresses[0]?.toLowerCase() ?? "";
  const rows = await deps.tables.getDocumentPermissions(driveId);
  const held = new Map(
    rows.map((row) => [row.userAddress.toLowerCase(), row] as const),
  );
  const granted: string[] = [];
  const revoked: string[] = [];
  for (const address of wanted) {
    if (held.get(address)?.permission === "WRITE") continue;
    await deps.tables.grantPermission(driveId, address, "WRITE", granter);
    granted.push(address);
  }
  for (const [address, row] of held) {
    if (wanted.has(address)) continue;
    if (!ours.has(row.grantedBy.toLowerCase())) continue;
    await deps.tables.revokePermission(driveId, address);
    revoked.push(address);
  }
  return { granted, revoked };
}

/**
 * Makes the drive tables match the rosters: on the workspace drive WRITE for
 * every address a role roster holds; on each restricted drive, for its
 * project roster, the owners, the admins and the bots.
 */
export async function syncWorkspace(
  deps: SyncDeps,
  workspace: OwnedWorkspace,
): Promise<SyncResult> {
  const fold = async (rosterId: string) =>
    rosterMembers(await deps.operations(rosterId), workspace.bot);
  const byRoster = new Map<keyof RosterIds, Set<string>>();
  for (const role of ROLE_ROSTERS)
    byRoster.set(role, await fold(workspace.rosters[role]));
  const everyone = new Set([...byRoster.values()].flatMap((set) => [...set]));
  const result = await reconcile(deps, workspace, workspace.driveId, everyone);
  for (const drive of workspace.restricted ?? []) {
    const readers = new Set([
      ...(await fold(drive.rosterId)),
      ...byRoster.get("owners")!,
      ...byRoster.get("admins")!,
      ...byRoster.get("bots")!,
    ]);
    const done = await reconcile(deps, workspace, drive.driveId, readers);
    result.granted.push(...done.granted);
    result.revoked.push(...done.revoked);
  }
  return result;
}

/** Every operation of a roster document, oldest first. */
export async function readRosterOperations(
  read: RequestClients["read"],
  rosterId: string,
): Promise<RosterOperation[]> {
  const all: RosterOperation[] = [];
  let cursor = "";
  for (;;) {
    const page = (await read.getOperations(
      rosterId,
      { branch: "main", scopes: ["global"] },
      undefined,
      { cursor, limit: 500 },
    )) as unknown as {
      results: RosterOperation[];
      nextCursor?: string | null;
    };
    all.push(...page.results);
    if (!page.nextCursor || page.results.length === 0) return all;
    cursor = page.nextCursor;
  }
}

/**
 * The owned workspace a workspace document describes, or undefined when this
 * Switchboard's key isn't its `switchboard.appKey`.
 */
export function ownedWorkspaceOf(
  state: Partial<WorkspaceState> | undefined,
  host: { key: string },
  workspaceId: string,
  driveId: string,
): OwnedWorkspace | undefined {
  if (state?.switchboard?.appKey !== host.key || !state.rosters)
    return undefined;
  const former = state.formerSwitchboards ?? [];
  return {
    workspaceId,
    driveId,
    ...(state.icon ? { icon: state.icon } : {}),
    rosters: state.rosters,
    restricted: (state.projects ?? [])
      .filter((entry) => entry.restricted && entry.rosterId)
      .map((entry) => ({
        driveId: entry.driveId,
        rosterId: entry.rosterId!,
      })),
    bot: { current: host.key, former },
    botAddresses: [
      state.switchboard.address,
      ...former.map((f) => f.address),
    ].filter((a): a is string => !!a),
  };
}

/** Projection rows are hints only. Never grant or revoke permissions using a
 * stale workspace, a group owned by a different drive, or a repeated project
 * registration. Incomplete replicas stay intact until a later pass. */
export async function verifiedWorkspace(
  context: Pick<AdminContext, "botRead" | "index">,
  host: { key: string },
  workspaceId: string,
  driveId: string,
  listed?: WorkspacesByDrive,
) {
  const read = context.botRead;
  const document = await read.get(workspaceId);
  if (
    document.header.id !== workspaceId ||
    document.header.documentType !== "issueyard/workspace"
  )
    return;
  const state = (document.state as unknown as { global: WorkspaceState })
    .global;
  const owned = ownedWorkspaceOf(state, host, workspaceId, driveId);
  if (!owned || (await primaryDrive(context, workspaceId, listed)) !== driveId)
    return;
  const groups = ROLE_ROSTERS.map((role) => owned.rosters[role]);
  if (groups.some((id) => !id) || new Set(groups).size !== groups.length)
    return;
  const records = await documentsOf(read, {
    ids: groups,
    type: "powerhouse/reactor-group",
  });
  if (records.length !== groups.length) return;
  for (const id of groups) {
    const parents = await linkedIds(read, id, "incoming");
    if (parents.length !== 1 || parents[0] !== driveId) return;
  }
  owned.restricted = [];
  const projects = Array.isArray(state.projects) ? state.projects : [];
  for (const entry of projects) {
    if (
      !entry.restricted ||
      !entry.rosterId ||
      groups.includes(entry.rosterId) ||
      projects.some(
        (other) =>
          other !== entry &&
          (other.projectId === entry.projectId ||
            other.driveId === entry.driveId ||
            other.rosterId === entry.rosterId),
      )
    )
      continue;
    if (
      await registeredProjectDrive(
        read,
        workspaceId,
        driveId,
        entry,
        listed,
      ).catch(() => false)
    ) {
      owned.restricted.push({
        driveId: entry.driveId,
        rosterId: entry.rosterId,
      });
    }
  }
  return owned;
}

/**
 * Runs a pass for one workspace now, for a mutation that changed its rosters.
 * The caller waits, so the tables are right when the mutation returns.
 */
export async function syncOwnedNow(
  context: AdminContext,
  workspaceId: string,
  driveId: string,
): Promise<void> {
  const { permissions } = context;
  if (!permissions) return;
  const owned = await verifiedWorkspace(
    context,
    context.host,
    workspaceId,
    driveId,
  );
  if (!owned) return;
  await syncWorkspace(
    {
      tables: permissions,
      operations: (rosterId) => readRosterOperations(context.botRead, rosterId),
    },
    owned,
  );
}

export const ROSTER_SYNC_INTERVAL_MS = 60_000;

/** One job per process: the first subgraph instance starts it. */
export class RosterSync {
  private running: Promise<void> = Promise.resolve();
  private again = false;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly deps: RosterSyncDeps;

  constructor(deps: RosterSyncDeps) {
    this.deps = deps;
  }

  /** Runs a pass now, or once more after the pass in flight. Never throws. */
  request(): Promise<void> {
    if (this.again) return this.running;
    this.again = true;
    this.running = this.running.then(async () => {
      this.again = false;
      for (const workspace of await this.owned())
        await syncWorkspace(this.deps, workspace).catch((error: unknown) =>
          this.deps.warn(
            `Roster sync failed for workspace ${workspace.workspaceId}: ${String(error)}`,
          ),
        );
    });
    return this.running;
  }

  /** The first pass runs at the first roster operation or the first tick. */
  start(intervalMs = ROSTER_SYNC_INTERVAL_MS): void {
    this.timer ??= setInterval(() => void this.request(), intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
  }

  shutdown(): Promise<void> {
    this.stop();
    return this.running;
  }

  private async owned(): Promise<OwnedWorkspace[]> {
    try {
      return await this.deps.ownedWorkspaces();
    } catch (error) {
      this.deps.warn(`Roster sync can't list workspaces: ${String(error)}`);
      return [];
    }
  }
}
