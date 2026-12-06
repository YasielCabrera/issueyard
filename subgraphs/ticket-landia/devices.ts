/** Owner: lane L4. Devices (04 "Devices"; 18 `registerDevice`, `revokeDevice`, `myDevices`). */
import { Account } from "../../document-models/account/index.js";
import { compareVersions } from "../../packages/agent-client/src/version.js";
import {
  devicesOf,
  refusalKey,
  refusedDeviceKeys,
  revokeDeviceRow,
  upsertDevice,
} from "../../processors/sharing/devices.js";
import { sharing } from "../../processors/sharing/index.js";
import { run, type AdminContext } from "./admin.js";
import { fail, invalid } from "./errors.js";
import { ensureAccountV2, isHomeOf } from "./home.js";
import type {
  DeviceInputArgs,
  OwnerDeviceRow,
  SubgraphHost,
} from "./sharing-types.js";
import { accountInfo } from "./admin.js";

const LABEL_MAX = 60;
const DAY_MS = 24 * 60 * 60 * 1000;
const ROLE_ROSTERS = ["owners", "admins", "members", "guests"] as const;

type OwnedWorkspace = { id: string; driveId: string };

/** The workspaces this Switchboard owns where a role roster holds the caller. */
async function memberWorkspaces(
  context: AdminContext,
): Promise<OwnedWorkspace[]> {
  const rows = await context.index
    .selectFrom("workspaces")
    .select(["id", "drive_id", "rosters"])
    .where("bot_app_key", "=", context.host.key)
    .execute();
  const held: OwnedWorkspace[] = [];
  for (const row of rows) {
    const rosters = row.rosters as unknown as Record<string, string>;
    for (const role of ROLE_ROSTERS) {
      const roster = await context.botRead
        .get(rosters[role])
        .catch(() => undefined);
      const members =
        (roster?.state as { global?: { members?: string[] } } | undefined)
          ?.global?.members ?? [];
      if (members.some((address) => address.toLowerCase() === context.caller)) {
        held.push({ id: row.id, driveId: row.drive_id });
        break;
      }
    }
  }
  return held;
}

/** Every drive of those workspaces: the workspace's own and each project's. */
async function drivesOf(
  context: AdminContext,
  workspaces: OwnedWorkspace[],
): Promise<string[]> {
  if (workspaces.length === 0) return [];
  const projects = await context.index
    .selectFrom("projects")
    .select("drive_id")
    .where(
      "workspace_id",
      "in",
      workspaces.map((workspace) => workspace.id),
    )
    .execute();
  return [
    ...new Set([
      ...workspaces.map((workspace) => workspace.driveId),
      ...projects.map((project) => project.drive_id),
    ]),
  ];
}

function validated(input: DeviceInputArgs) {
  const label = input.label.trim();
  if (label.length < 1 || label.length > LABEL_MAX)
    invalid("label", `label is 1 to ${LABEL_MAX} characters.`);
  if (!/^did:key:\S+$/.test(input.switchboardKey))
    invalid("switchboardKey", "switchboardKey isn't a did:key.");
  try {
    compareVersions(input.clientVersion, "0.0.0");
  } catch {
    invalid("clientVersion", "clientVersion isn't a version.");
  }
  return { ...input, label };
}

/** Home: `REGISTER_DEVICE`. Owner: a row in `devices`. `DEVICE_REVOKED` for a revoked key. */
export async function registerDevice(
  context: AdminContext,
  input: DeviceInputArgs,
): Promise<boolean> {
  const device = validated(input);
  const db = await sharing();
  const account = await accountInfo(context);
  const atHome = account !== null && isHomeOf(context, account);
  const owned = await memberWorkspaces(context);
  if (!atHome && owned.length === 0) {
    if (!account)
      fail("ACCOUNT_NOT_FOUND", "This server holds no account for you.");
    fail("NOT_HOME", "Only your home server can do this.", {
      homeUrl: account.homeUrl,
    });
  }
  const known = (await devicesOf(db, context.caller)).find(
    (row) => row.deviceKey === device.switchboardKey,
  );
  const listed = account?.devices.find(
    (entry) =>
      (entry as { switchboardKey: string }).switchboardKey ===
      device.switchboardKey,
  ) as { revokedAt?: string | null; lastSeenAt?: string | null } | undefined;
  if (known?.revokedAt || listed?.revokedAt)
    fail("DEVICE_REVOKED", "This device was signed out. Sign in again on it.");

  const now = context.now();
  if (atHome) {
    const documentId = account.documentId;
    if (!listed) {
      if (
        account.devices.some(
          (entry) => (entry as { id: string }).id === device.id,
        )
      )
        fail("DUPLICATE_DEVICE", "This device is already registered.");
      await ensureAccountV2(context, documentId);
      await run(context, documentId, [
        Account.actions.registerDevice({
          id: device.id,
          label: device.label,
          switchboardKey: device.switchboardKey,
          at: now.toISOString(),
        }),
      ]);
    } else if (
      !listed.lastSeenAt ||
      now.getTime() - Date.parse(listed.lastSeenAt) >= DAY_MS
    ) {
      await ensureAccountV2(context, documentId);
      await run(context, documentId, [
        Account.actions.touchDevice({
          id: (listed as { id: string }).id,
          at: now.toISOString(),
        }),
      ]);
    }
  }
  await upsertDevice(db, {
    accountAddress: context.caller,
    deviceKey: device.switchboardKey,
    deviceId: device.id,
    label: device.label,
    registeredAt: now,
    revokedAt: null,
    clientVersion: device.clientVersion,
  });
  return true;
}

/**
 * Marks the key revoked, drops its grants, `invalidateCredential`, and refuses
 * its token at once. An owner that never saw the device records the sign-out
 * too, so a replay after an unreachable start still cuts the key off.
 */
export async function revokeDevice(
  context: AdminContext,
  host: SubgraphHost,
  args: { switchboardKey: string },
): Promise<boolean> {
  const key = args.switchboardKey;
  const db = await sharing();
  const account = await accountInfo(context);
  const atHome = account !== null && isHomeOf(context, account);
  const owned = await memberWorkspaces(context);
  const row = (await devicesOf(db, context.caller)).find(
    (entry) => entry.deviceKey === key,
  );
  const listed = atHome
    ? (account.devices.find(
        (entry) => (entry as { switchboardKey: string }).switchboardKey === key,
      ) as { id: string; label: string; revokedAt?: string | null } | undefined)
    : undefined;
  if (!atHome && owned.length === 0) {
    if (account)
      fail("NOT_HOME", "Only your home server can do this.", {
        homeUrl: account.homeUrl,
      });
    fail("DEVICE_NOT_FOUND", "This device isn't registered.");
  }
  if (!row && !listed && owned.length === 0)
    fail("DEVICE_NOT_FOUND", "This device isn't registered.");

  const now = context.now();
  if (listed && !listed.revokedAt) {
    await ensureAccountV2(context, account!.documentId);
    await run(context, account!.documentId, [
      Account.actions.revokeDevice({ id: listed.id, at: now.toISOString() }),
    ]);
  }
  if (!row)
    await upsertDevice(db, {
      accountAddress: context.caller,
      deviceKey: key,
      deviceId: listed?.id ?? context.ids.id(),
      label: listed?.label ?? "Signed-out device",
      registeredAt: now,
      revokedAt: null,
      clientVersion: null,
    });
  await revokeDeviceRow(db, context.caller, key, now);
  refusedDeviceKeys().add(refusalKey(context.caller, key));

  if (context.permissions)
    for (const driveId of await drivesOf(context, owned))
      await context.permissions.revokePermission(driveId, key).catch(() => {});
  host.credentials.invalidateCredential(context.caller, 1, key);
  return true;
}

/** The caller's rows in this owner's `devices` table. */
export async function myDevices(
  context: AdminContext,
): Promise<OwnerDeviceRow[]> {
  return (await devicesOf(await sharing(), context.caller)).map((row) => ({
    switchboardKey: row.deviceKey,
    label: row.label,
    clientVersion: row.clientVersion,
    registeredAt: row.registeredAt.toISOString(),
    revokedAt: row.revokedAt?.toISOString() ?? null,
  }));
}
