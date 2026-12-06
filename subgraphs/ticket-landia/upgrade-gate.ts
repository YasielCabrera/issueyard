/**
 * The version gate of 15 "Upgrades and version skew": the owner upgrades a
 * workspace's documents to a model version only when every device of the
 * workspace's members that isn't revoked reports a client that reads it.
 * The first model v2 that touches shared workspace documents calls
 * `upgradeWorkspaceDocuments`; nothing calls it from a request yet (D15).
 */
import { compareVersions } from "../../packages/agent-client/src/version.js";
import {
  activeDevices,
  type DeviceRecord,
  type DevicesDb,
} from "../../processors/sharing/devices.js";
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
  "ticket-landia/account": { 2: "1.0.0" },
};

/** The devices that stop an upgrade, with the version each last reported. */
export class UpgradeBlockedError extends Error {
  readonly devices: Pick<
    DeviceRecord,
    "label" | "deviceKey" | "accountAddress" | "clientVersion"
  >[];

  constructor(devices: UpgradeBlockedError["devices"], release: string) {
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

const ROLE_ROSTERS = ["owners", "admins", "members", "guests"] as const;

/** The members' addresses and the drives of a workspace this Switchboard holds. */
async function workspaceRosters(deps: UpgradeDeps, workspaceId: string) {
  const workspace = await deps.botRead.get(workspaceId);
  const { rosters } = (
    workspace.state as unknown as {
      global: { rosters: Record<(typeof ROLE_ROSTERS)[number], string> };
    }
  ).global;
  const addresses = new Set<string>();
  for (const role of ROLE_ROSTERS) {
    const roster = await deps.botRead.get(rosters[role]).catch(() => undefined);
    for (const address of (
      roster?.state as { global?: { members?: string[] } } | undefined
    )?.global?.members ?? [])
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

/** The non-revoked devices of the workspace's members below `release`. */
export async function lagging(
  deps: UpgradeDeps,
  workspaceId: string,
  release: string,
): Promise<DeviceRecord[]> {
  const { addresses } = await workspaceRosters(deps, workspaceId);
  const devices = await activeDevices(deps.db, addresses);
  return devices.filter(
    (device) =>
      !device.clientVersion ||
      compareVersions(device.clientVersion, release) < 0,
  );
}

/**
 * Upgrades every document of `documentType` in the workspace's drives to
 * `toVersion`, or throws `UpgradeBlockedError` naming the devices that read
 * an older version. Returns the ids it upgraded.
 */
export async function upgradeWorkspaceDocuments(
  deps: UpgradeDeps,
  workspaceId: string,
  documentType: string,
  toVersion: number,
  release = MODEL_RELEASES[documentType]?.[toVersion],
): Promise<string[]> {
  if (!release)
    throw new Error(
      `No release is recorded as reading ${documentType} v${toVersion}.`,
    );
  const behind = await lagging(deps, workspaceId, release);
  if (behind.length > 0) throw new UpgradeBlockedError(behind, release);

  const { driveIds } = await workspaceRosters(deps, workspaceId);
  const upgraded: string[] = [];
  for (const driveId of driveIds) {
    let cursor = "";
    for (;;) {
      const page = await deps.botRead.drives.listNodes(driveId, undefined, {
        cursor,
        limit: 1000,
      });
      for (const node of page.results) {
        if (
          node.kind !== "file" ||
          (node as { documentType?: string }).documentType !== documentType
        )
          continue;
        const id = (node as { id: string }).id;
        const upgrade = await deps.write.upgradeDocument(id, toVersion);
        await upgrade.readable;
        upgraded.push(id);
      }
      if (!page.nextCursor) break;
      cursor = page.nextCursor;
    }
  }
  return upgraded;
}
