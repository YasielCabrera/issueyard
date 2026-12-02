/**
 * The roster sync job of 04 "Roles as rosters": mirrors the role rosters of
 * every workspace this Switchboard owns into the permission tables, so the
 * drive gate admits the same addresses the roles name. Membership is folded
 * from the roster's operations, and only from those the bot signed and the
 * reducer applied, so a roster operation from any other signer admits
 * nobody (14 §4). It runs after each roster operation and once a minute.
 * Restricted project rosters arrive with restricted projects in M8.
 */
import type { DocumentPermissionService } from "@powerhousedao/reactor-api";
import { signedByBot, type BotKeys } from "../../processors/shared/index.js";
import type { RosterIds } from "../../document-models/shared/policy.js";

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

export type OwnedWorkspace = {
  workspaceId: string;
  driveId: string;
  rosters: RosterIds;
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
  warn(line: string): void;
};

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
 * Makes the drive's table rows match the rosters: WRITE for every address a
 * role roster holds, and no row the bot granted for an address none holds.
 * Rows an operator granted by hand are left alone.
 */
export async function syncWorkspace(
  deps: Pick<RosterSyncDeps, "operations" | "tables">,
  workspace: OwnedWorkspace,
): Promise<SyncResult> {
  const wanted = new Set<string>();
  for (const role of ROLE_ROSTERS)
    for (const address of rosterMembers(
      await deps.operations(workspace.rosters[role]),
      workspace.bot,
    ))
      wanted.add(address);
  const ours = new Set(workspace.botAddresses.map((a) => a.toLowerCase()));
  const granter = workspace.botAddresses[0]?.toLowerCase() ?? "";
  const rows = await deps.tables.getDocumentPermissions(workspace.driveId);
  const held = new Map(
    rows.map((row) => [row.userAddress.toLowerCase(), row] as const),
  );
  const granted: string[] = [];
  const revoked: string[] = [];
  for (const address of wanted) {
    if (held.get(address)?.permission === "WRITE") continue;
    await deps.tables.grantPermission(
      workspace.driveId,
      address,
      "WRITE",
      granter,
    );
    granted.push(address);
  }
  for (const [address, row] of held) {
    if (wanted.has(address)) continue;
    if (!ours.has(row.grantedBy.toLowerCase())) continue;
    await deps.tables.revokePermission(workspace.driveId, address);
    revoked.push(address);
  }
  return { granted, revoked };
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

  private async owned(): Promise<OwnedWorkspace[]> {
    try {
      return await this.deps.ownedWorkspaces();
    } catch (error) {
      this.deps.warn(`Roster sync can't list workspaces: ${String(error)}`);
      return [];
    }
  }
}
