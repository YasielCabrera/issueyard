// The `devices` table (04 "Devices", 15 "Upgrades and version skew").
import type { Kysely, Selectable } from "kysely";
import { sharing, sharingStarted } from "./factory.js";
import type { DB } from "./schema.js";

export type DevicesDb = Kysely<DB>;

export type DeviceRecord = {
  accountAddress: string;
  deviceKey: string;
  deviceId: string;
  label: string;
  registeredAt: Date;
  revokedAt: Date | null;
  clientVersion: string | null;
};

const KEY = Symbol.for("ticket-landia.refused-device-keys");

/**
 * The signed-out devices this process refuses on every path, sync included,
 * as `refusalKey(address, deviceKey)`. The `agent-revocation` host plugin
 * reads it; the set lives on `globalThis` because the plugin and the package
 * load separate module instances (10 "Expiry and revocation", Q36). An entry
 * names the address too: an app key is public, so a member who signed out a
 * key they registered for themselves must not cut off another account's.
 */
export function refusedDeviceKeys(): Set<string> {
  const holder = globalThis as { [KEY]?: Set<string> };
  holder[KEY] ??= new Set<string>();
  return holder[KEY];
}

export const refusalKey = (address: string, deviceKey: string) =>
  `${address.toLowerCase()}|${deviceKey}`;

const toRecord = (row: Selectable<DB["devices"]>): DeviceRecord => ({
  accountAddress: row.account_address,
  deviceKey: row.device_key,
  deviceId: row.device_id,
  label: row.label,
  registeredAt: row.registered_at,
  revokedAt: row.revoked_at,
  clientVersion: row.client_version,
});

/**
 * The keys of an account's devices that aren't revoked. Roster sync admits
 * each one wherever it grants the address (04 "Devices"). Empty on a
 * Switchboard without sharing.
 */
export async function deviceKeysOf(address: string): Promise<string[]> {
  if (!sharingStarted()) return [];
  return activeKeysOf(await sharing(), address);
}

/** The keys of the account's devices that aren't signed out. */
export async function activeKeysOf(
  db: DevicesDb,
  address: string,
): Promise<string[]> {
  const rows = await db
    .selectFrom("devices")
    .select("device_key")
    .where("account_address", "=", address.toLowerCase())
    .where("revoked_at", "is", null)
    .execute();
  return rows.map((row) => row.device_key);
}

/** Whether an account other than `address` holds the key on a device that isn't signed out. */
export async function keyHeldByOthers(
  db: DevicesDb,
  address: string,
  deviceKey: string,
): Promise<boolean> {
  const row = await db
    .selectFrom("devices")
    .select("account_address")
    .where("device_key", "=", deviceKey)
    .where("account_address", "!=", address.toLowerCase())
    .where("revoked_at", "is", null)
    .executeTakeFirst();
  return row !== undefined;
}

/** Writes the row of a new device, or refreshes the version of a known key. */
export async function upsertDevice(
  db: DevicesDb,
  device: DeviceRecord,
): Promise<void> {
  await db
    .insertInto("devices")
    .values({
      account_address: device.accountAddress.toLowerCase(),
      device_key: device.deviceKey,
      device_id: device.deviceId,
      label: device.label,
      registered_at: device.registeredAt,
      revoked_at: device.revokedAt,
      client_version: device.clientVersion,
    })
    .onConflict((conflict) =>
      conflict
        .columns(["account_address", "device_key"])
        .doUpdateSet({ client_version: device.clientVersion }),
    )
    .execute();
}

/** Marks the device revoked; false when the account has no such key. */
export async function revokeDeviceRow(
  db: DevicesDb,
  accountAddress: string,
  deviceKey: string,
  at: Date,
): Promise<boolean> {
  const row = await db
    .selectFrom("devices")
    .select("revoked_at")
    .where("account_address", "=", accountAddress.toLowerCase())
    .where("device_key", "=", deviceKey)
    .executeTakeFirst();
  if (!row) return false;
  if (!row.revoked_at)
    await db
      .updateTable("devices")
      .set({ revoked_at: at })
      .where("account_address", "=", accountAddress.toLowerCase())
      .where("device_key", "=", deviceKey)
      .execute();
  return true;
}

/** The account's rows, revoked ones included. */
export async function devicesOf(
  db: DevicesDb,
  accountAddress: string,
): Promise<DeviceRecord[]> {
  const rows = await db
    .selectFrom("devices")
    .selectAll()
    .where("account_address", "=", accountAddress.toLowerCase())
    .orderBy("registered_at")
    .execute();
  return rows.map(toRecord);
}

/** Puts every device revoked before this start in the refused set (D7). */
export async function loadRefusedDeviceKeys(db: DevicesDb): Promise<void> {
  const rows = await db
    .selectFrom("devices")
    .select(["account_address", "device_key"])
    .where("revoked_at", "is not", null)
    .execute();
  for (const row of rows)
    refusedDeviceKeys().add(refusalKey(row.account_address, row.device_key));
}

/** Every non-revoked device, for the upgrade gate (15-10). */
export async function activeDevices(
  db: DevicesDb,
  addresses: readonly string[],
): Promise<DeviceRecord[]> {
  if (addresses.length === 0) return [];
  const rows = await db
    .selectFrom("devices")
    .selectAll()
    .where(
      "account_address",
      "in",
      addresses.map((address) => address.toLowerCase()),
    )
    .where("revoked_at", "is", null)
    .execute();
  return rows.map(toRecord);
}
