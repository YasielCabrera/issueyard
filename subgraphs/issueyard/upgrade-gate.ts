/**
 * The version gate of 15 "Upgrades and version skew": the owner upgrades a
 * workspace's documents to a model's latest released version only when every
 * device of the workspace's members that isn't revoked reports a client that
 * reads it. `ModelUpgrades` sweeps every owned workspace at the owner's
 * start, after each `registerDevice` and `revokeDevice`, after a roster
 * change, and again on a backoff while a sweep left work it couldn't do. An
 * admin can force an upgrade past the lagging devices (18 `pendingUpgrades`,
 * `forceUpgrade`).
 */
import { compareVersions } from "../../packages/agent-client/src/version.js";
import {
  activeDevices,
  type DeviceRecord,
  type DevicesDb,
} from "../../processors/sharing/index.js";
import {
  onRosterOperation,
  workspaceMoving,
} from "../../processors/shared/index.js";
import type { AdminContext } from "./admin.js";

/** What the gate reads and writes: the owner's documents, index and `devices` table. */
export type UpgradeDeps = {
  botRead: AdminContext["botRead"];
  write: AdminContext["clients"]["write"];
  index: AdminContext["index"];
  db: DevicesDb;
};

/**
 * The first client release that reads each model version. A version with no
 * entry can't be rolled out to workspaces: the owner can't tell which
 * devices read it.
 */
export const MODEL_RELEASES: Record<string, Record<number, string>> = {
  "issueyard/account": { 2: "1.0.0" },
  "issueyard/issue": { 2: "1.0.12" },
};

/** The newest version of a model that a release reads, or undefined for a model with none. */
export function latestRelease(
  documentType: string,
): { version: number; release: string } | undefined {
  const releases = Object.entries(MODEL_RELEASES[documentType] ?? {});
  if (releases.length === 0) return undefined;
  const [version, release] = releases.reduce((newest, entry) =>
    Number(entry[0]) > Number(newest[0]) ? entry : newest,
  );
  return { version: Number(version), release };
}

const LATEST = new Map(
  Object.keys(MODEL_RELEASES).map((type) => [type, latestRelease(type)!]),
);

/** A device below this release can write a document at an older version of some model. */
const NEWEST_RELEASE = [...LATEST.values()]
  .map((latest) => latest.release)
  .reduce((newest, release) =>
    compareVersions(release, newest) > 0 ? release : newest,
  );

export type Blocking = Pick<
  DeviceRecord,
  "label" | "deviceKey" | "accountAddress" | "clientVersion"
>;

const laggingOf = <D extends Blocking>(devices: D[], release: string): D[] =>
  devices.filter(
    (device) =>
      !device.clientVersion ||
      compareVersions(device.clientVersion, release) < 0,
  );

/** The devices that stop an upgrade, with the version each last reported. */
export class UpgradeBlockedError extends Error {
  readonly devices: Blocking[];

  constructor(devices: Blocking[], release: string) {
    super(
      `Upgrade refused: ${devices
        .map(
          (device) =>
            `${device.label} (${device.clientVersion ?? "no version reported"})`,
        )
        .join(", ")} must run ${release} or later first.`,
    );
    this.name = "UpgradeBlockedError";
    this.devices = devices;
  }
}

/** One read of a workspace: its members, and per model its documents below the model's latest version. */
export type Scan = { addresses: string[]; below: Map<string, string[]> };

/** What the upgrade job reads and writes. */
export type UpgradeStore = {
  scan(workspaceId: string): Promise<Scan>;
  /** The non-revoked devices of the addresses, with the version each last reported. */
  devices(addresses: string[]): Promise<Blocking[]>;
  upgrade(documentId: string, toVersion: number): Promise<void>;
};

const ROLE_ROSTERS = ["owners", "admins", "members", "guests"] as const;
const READ_BATCH = 100;

/** The members' addresses and the drives of a workspace this Switchboard holds. */
async function workspaceRosters(
  deps: Omit<UpgradeDeps, "write">,
  workspaceId: string,
) {
  const workspace = await deps.botRead.get(workspaceId);
  const { rosters } = (
    workspace.state as unknown as {
      global: { rosters: Record<(typeof ROLE_ROSTERS)[number], string> };
    }
  ).global;
  const addresses = new Set<string>();
  for (const role of ROLE_ROSTERS) {
    // A roster that can't be read fails the scan: its members' devices may lag.
    const roster = await deps.botRead.get(rosters[role]);
    for (const address of (
      roster.state as unknown as { global: { members: string[] } }
    ).global.members)
      addresses.add(address.toLowerCase());
  }
  const drive = await deps.index
    .selectFrom("workspaces")
    .select("drive_id")
    .where("id", "=", workspaceId)
    .executeTakeFirst();
  const projects = await deps.index
    .selectFrom("projects")
    .select("drive_id")
    .where("workspace_id", "=", workspaceId)
    .execute();
  return {
    addresses: [...addresses],
    driveIds: [
      ...new Set([
        ...(drive ? [drive.drive_id] : []),
        ...projects.map((project) => project.drive_id),
      ]),
    ],
  };
}

/**
 * A drive's files. A Switchboard keeps a reactor drive's files in its
 * drive-node projection; the desktop's replica reactor has none, so
 * `listNodes` fails there and the files are the drive's `child`
 * relationships instead. Reads both.
 */
export async function filesOf(
  deps: Pick<UpgradeDeps, "botRead">,
  driveId: string,
): Promise<string[]> {
  const ids: string[] = [];
  try {
    let cursor = "";
    for (;;) {
      const page = await deps.botRead.drives.listNodes(driveId, undefined, {
        cursor,
        limit: 1000,
      });
      for (const node of page.results)
        if (node.kind === "file") ids.push(node.id);
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
  } catch (error) {
    // Without the projection the node list is undefined, a TypeError. Any
    // other failure fails the scan: a partial list would read as up to date.
    if (!(error instanceof TypeError)) throw error;
  }
  let cursor = "";
  for (;;) {
    const page = await deps.botRead.getOutgoingRelationshipEdges(
      driveId,
      "child",
      undefined,
      { cursor, limit: 1000 },
    );
    ids.push(...page.results.map((edge) => edge.targetId));
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return ids;
}

/**
 * The store over the owner's reactor. A scan lists the workspace's drives
 * once and reads only each file's `document` scope, for every model at once.
 */
export function upgradeStore(deps: UpgradeDeps): UpgradeStore {
  return {
    async scan(workspaceId) {
      const { addresses, driveIds } = await workspaceRosters(deps, workspaceId);
      const ids = new Set<string>();
      for (const driveId of driveIds)
        for (const id of await filesOf(deps, driveId)) ids.add(id);
      const files = [...ids];
      const below = new Map<string, string[]>();
      for (let start = 0; start < files.length; start += READ_BATCH) {
        const documents = await deps.botRead.getMany(
          files.slice(start, start + READ_BATCH),
          { scopes: ["document"] },
        );
        for (const document of documents) {
          const latest = LATEST.get(document.header.documentType);
          if (!latest) continue;
          const version = (
            document.state as unknown as { document?: { version?: number } }
          ).document?.version;
          // The reactor reads a missing or zero version as version 1.
          if ((version && version > 0 ? version : 1) >= latest.version)
            continue;
          const type = document.header.documentType;
          below.set(type, [...(below.get(type) ?? []), document.header.id]);
        }
      }
      return { addresses, below };
    },
    devices: (addresses) => activeDevices(deps.db, addresses),
    async upgrade(documentId, toVersion) {
      const upgrade = await deps.write.upgradeDocument(documentId, toVersion);
      await upgrade.readable;
    },
  };
}

/**
 * Upgrades every document of `documentType` in the workspace's drives to
 * `toVersion`, the model's latest, or throws `UpgradeBlockedError` naming the
 * devices that read an older version; `force` upgrades past them. A document
 * that fails is logged and skipped. Returns the ids it upgraded.
 */
export async function upgradeWorkspaceDocuments(
  deps: UpgradeDeps,
  workspaceId: string,
  documentType: string,
  toVersion: number,
  options: { force?: boolean } = {},
): Promise<string[]> {
  const latest = LATEST.get(documentType);
  if (latest?.version !== toVersion)
    throw new Error(
      `No release is recorded as reading ${documentType} v${toVersion}.`,
    );
  const store = upgradeStore(deps);
  const scan = await store.scan(workspaceId);
  const below = scan.below.get(documentType) ?? [];
  if (below.length === 0) return [];
  if (!options.force) {
    const behind = laggingOf(
      await store.devices(scan.addresses),
      latest.release,
    );
    if (behind.length > 0)
      throw new UpgradeBlockedError(behind, latest.release);
  }
  const upgraded: string[] = [];
  for (const id of below) {
    try {
      await store.upgrade(id, toVersion);
      upgraded.push(id);
    } catch (error) {
      console.warn(
        `Upgrading ${documentType} ${id} to v${toVersion} failed: ${String(error)}`,
      );
    }
  }
  return upgraded;
}

/** A model whose documents wait for an upgrade, and the devices it waits for. */
export type PendingUpgrade = {
  documentType: string;
  toVersion: number;
  release: string;
  documents: number;
  /** Of `documents`, those whose last upgrade on this Switchboard failed. */
  failed: number;
  blockingDevices: Blocking[];
};

/** What one forced upgrade did; `interrupted` when a move froze the workspace part way. */
export type ForceOutcome = {
  upgraded: string[];
  failed: string[];
  interrupted: boolean;
};

export type ModelUpgradesDeps = {
  /** Undefined until this Switchboard holds its identity and `devices` table. */
  store(): Promise<UpgradeStore | undefined>;
  /** The workspaces this Switchboard owns, with their role rosters' ids. */
  ownedWorkspaces(): Promise<{ workspaceId: string; rosterIds: string[] }[]>;
  info(line: string): void;
  warn(line: string): void;
  /** The first and the longest wait before a sweep that left work runs again. */
  retryMs?: { first: number; max: number };
};

const RETRY_MS = { first: 30_000, max: 300_000 };
const START_POLL_MS = { first: 1_000, max: 30_000 };

/**
 * The owner's upgrade job. Sweeps run one at a time, and a request while one
 * waits joins it. Everything that reads or writes one workspace, a pass, a
 * force or a `pending` read, runs after the one before it settles.
 *
 * A workspace is up to date when a scan found every document at its model's
 * latest version and no device of its members below `NEWEST_RELEASE`; then
 * a sweep skips it without reading it. Only a device that can write an older
 * version can make it stale again: a device registering below that release,
 * or a roster change that may bring one.
 */
export class ModelUpgrades {
  private readonly deps: ModelUpgradesDeps;
  private readonly retry: { first: number; max: number };
  private readonly tails = new Map<string, Promise<unknown>>();
  private readonly upToDate = new Set<string>();
  /** Moves on each time a workspace may have gone stale, so a scan that began earlier can't mark it up to date. */
  private staleness = 0;
  /** Per workspace, the documents whose last upgrade failed. */
  private readonly failures = new Map<string, Set<string>>();
  private rosterOwners = new Map<string, string>();
  private sweeps: Promise<void> = Promise.resolve();
  private waiting: Promise<void> | undefined;
  private running = false;
  private generation = 0;
  private startTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryDelay: number;
  private unsubscribe: (() => void) | undefined;

  constructor(deps: ModelUpgradesDeps) {
    this.deps = deps;
    this.retry = deps.retryMs ?? RETRY_MS;
    this.retryDelay = this.retry.first;
  }

  /** Sweeps once the store is ready, polling for it on a backoff, and follows roster changes. */
  start(): void {
    this.stop();
    this.running = true;
    const generation = this.generation;
    this.unsubscribe = onRosterOperation(
      (rosterId) => void this.rosterChanged(rosterId),
    );
    let delay = START_POLL_MS.first;
    const poll = async () => {
      this.startTimer = undefined;
      const store = await this.deps.store().catch(() => undefined);
      if (generation !== this.generation) return;
      if (store) return this.request();
      this.startTimer = setTimeout(() => void poll(), delay);
      this.startTimer.unref();
      delay = Math.min(delay * 2, START_POLL_MS.max);
    };
    this.startTimer = setTimeout(() => void poll(), 0);
    this.startTimer.unref();
  }

  /** Cancels the start poll, the retry, the roster listener and the rest of an upgrade in flight; later requests do nothing. */
  stop(): void {
    this.running = false;
    this.generation += 1;
    clearTimeout(this.startTimer);
    clearTimeout(this.retryTimer);
    this.startTimer = undefined;
    this.retryTimer = undefined;
    this.unsubscribe?.();
    this.unsubscribe = undefined;
  }

  shutdown(): Promise<void> {
    this.stop();
    return this.sweeps;
  }

  /** A device registered with `clientVersion`; one that can write an older version makes every workspace stale. */
  deviceReported(clientVersion: string | null | undefined): Promise<void> {
    if (!clientVersion || compareVersions(clientVersion, NEWEST_RELEASE) < 0)
      this.markStale();
    return this.request();
  }

  /** A roster changed: its workspace may hold a new member's lagging device, or lost one. */
  rosterChanged(rosterId: string): Promise<void> {
    const workspaceId = this.rosterOwners.get(rosterId);
    if (workspaceId) this.markStale(workspaceId);
    return this.request();
  }

  private markStale(workspaceId?: string): void {
    this.staleness += 1;
    if (workspaceId) this.upToDate.delete(workspaceId);
    else this.upToDate.clear();
  }

  /** Sweeps every owned workspace after the sweep in flight. Never throws. */
  request(): Promise<void> {
    if (!this.running) return Promise.resolve();
    if (this.waiting) return this.waiting;
    const sweep = this.sweeps.then(() => {
      this.waiting = undefined;
      return this.sweep();
    });
    this.waiting = sweep;
    this.sweeps = sweep;
    return sweep;
  }

  /** The models whose documents wait in the workspace, after anything in flight for it. */
  pending(workspaceId: string): Promise<PendingUpgrade[]> {
    return this.serial(workspaceId, async () => {
      if (this.upToDate.has(workspaceId)) return [];
      const { scan, devices } = await this.scan(
        workspaceId,
        await this.ready(),
      );
      const failures = this.failures.get(workspaceId);
      return [...scan.below].map(([documentType, ids]) => {
        const { version, release } = LATEST.get(documentType)!;
        return {
          documentType,
          toVersion: version,
          release,
          documents: ids.length,
          failed: ids.filter((id) => failures?.has(id)).length,
          blockingDevices: laggingOf(devices, release),
        };
      });
    });
  }

  /** Upgrades `documentType` in the workspace past lagging devices, after anything in flight for it. */
  force(workspaceId: string, documentType: string): Promise<ForceOutcome> {
    const latest = LATEST.get(documentType);
    if (!latest)
      return Promise.reject(
        new Error(`No release is recorded as reading ${documentType}.`),
      );
    return this.serial(workspaceId, async () => {
      const store = await this.ready();
      const { scan } = await this.scan(workspaceId, store);
      const outcome = await this.upgradeEach(
        store,
        workspaceId,
        documentType,
        scan.below.get(documentType) ?? [],
        true,
      );
      if (outcome.failed.length > 0) this.retryLater();
      return outcome;
    });
  }

  private async sweep(): Promise<void> {
    if (!this.running) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    let again: boolean;
    try {
      const owned = await this.deps.ownedWorkspaces();
      this.rosterOwners = new Map(
        owned.flatMap(({ workspaceId, rosterIds }) =>
          rosterIds.map((id) => [id, workspaceId] as const),
        ),
      );
      // A workspace that left and comes back is read again.
      const ids = new Set(owned.map(({ workspaceId }) => workspaceId));
      for (const id of this.upToDate)
        if (!ids.has(id)) this.upToDate.delete(id);
      const left = await Promise.all(
        owned.map(({ workspaceId }) =>
          this.serial(workspaceId, () => this.pass(workspaceId)).catch(
            (error: unknown) => {
              this.deps.warn(
                `Model upgrade of workspace ${workspaceId} failed: ${String(error)}`,
              );
              return true;
            },
          ),
        ),
      );
      again = left.some(Boolean);
    } catch (error) {
      this.deps.warn(`Model upgrades can't list workspaces: ${String(error)}`);
      again = true;
    }
    if (again) this.retryLater();
    else this.retryDelay = this.retry.first;
  }

  /**
   * Upgrades each model whose devices all read its latest version. True when
   * work is left that a later sweep may do: a failed document, or a move. A
   * model that waits for a device isn't retried: `registerDevice`,
   * `revokeDevice` or a roster change starts the sweep that can run it.
   */
  private async pass(workspaceId: string): Promise<boolean> {
    if (this.upToDate.has(workspaceId) || !this.running) return false;
    if (workspaceMoving(workspaceId)) return true;
    const store = await this.ready();
    const staleness = this.staleness;
    const { scan, devices } = await this.scan(workspaceId, store);
    let left = false;
    for (const [documentType, ids] of scan.below) {
      if (laggingOf(devices, LATEST.get(documentType)!.release).length > 0)
        continue;
      const outcome = await this.upgradeEach(
        store,
        workspaceId,
        documentType,
        ids,
        false,
      );
      if (outcome.interrupted) return true;
      left ||= outcome.failed.length > 0;
    }
    // A model that waited means a lagging device, below NEWEST_RELEASE too.
    if (
      !left &&
      staleness === this.staleness &&
      laggingOf(devices, NEWEST_RELEASE).length === 0
    )
      this.upToDate.add(workspaceId);
    return left;
  }

  /** Scans the workspace, forgets failures of documents now upgraded, and records it up to date when it is. */
  private async scan(workspaceId: string, store: UpgradeStore) {
    const staleness = this.staleness;
    const scan = await store.scan(workspaceId);
    const devices = await store.devices(scan.addresses);
    const failures = this.failures.get(workspaceId);
    if (failures) {
      const below = new Set([...scan.below.values()].flat());
      for (const id of failures) if (!below.has(id)) failures.delete(id);
    }
    if (
      scan.below.size === 0 &&
      staleness === this.staleness &&
      laggingOf(devices, NEWEST_RELEASE).length === 0
    )
      this.upToDate.add(workspaceId);
    return { scan, devices };
  }

  /** Upgrades the documents one by one, and stops before the next one once the workspace is moving. */
  private async upgradeEach(
    store: UpgradeStore,
    workspaceId: string,
    documentType: string,
    ids: string[],
    forced: boolean,
  ): Promise<ForceOutcome> {
    const { version } = LATEST.get(documentType)!;
    const generation = this.generation;
    const outcome: ForceOutcome = {
      upgraded: [],
      failed: [],
      interrupted: false,
    };
    const failures = this.failures.get(workspaceId) ?? new Set<string>();
    this.failures.set(workspaceId, failures);
    for (const id of ids) {
      if (generation !== this.generation)
        throw new Error("the upgrade job stopped.");
      if (workspaceMoving(workspaceId)) {
        outcome.interrupted = true;
        break;
      }
      try {
        await store.upgrade(id, version);
        outcome.upgraded.push(id);
        failures.delete(id);
      } catch (error) {
        outcome.failed.push(id);
        failures.add(id);
        this.deps.warn(
          `Upgrading ${documentType} ${id} to v${version} failed: ${String(error)}`,
        );
      }
    }
    if (outcome.upgraded.length > 0)
      this.deps.info(
        `${forced ? "Forced upgrade" : "Upgraded"}: ${outcome.upgraded.length} ${documentType} documents of workspace ${workspaceId} to v${version}.`,
      );
    if (outcome.interrupted)
      this.deps.info(
        `Model upgrade of workspace ${workspaceId} stopped: the workspace is moving.`,
      );
    return outcome;
  }

  private retryLater(): void {
    if (!this.running || this.retryTimer) return;
    const delay = this.retryDelay;
    this.retryDelay = Math.min(delay * 2, this.retry.max);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.request();
    }, delay);
    this.retryTimer.unref();
  }

  private async ready(): Promise<UpgradeStore> {
    const store = await this.deps.store();
    if (!store) throw new Error("The owner isn't ready.");
    return store;
  }

  /** Runs `task` after every earlier task of the workspace settles. */
  private serial<T>(workspaceId: string, task: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(workspaceId) ?? Promise.resolve();
    const next = previous.then(task);
    const tail = next.catch(() => undefined);
    this.tails.set(workspaceId, tail);
    void tail.then(() => {
      if (this.tails.get(workspaceId) === tail) this.tails.delete(workspaceId);
    });
    return next;
  }
}
