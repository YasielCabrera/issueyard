// Owner: lane L4. The `devices` table (04 "Devices", 15 "Upgrades and version skew").
import type { Kysely } from "kysely";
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

/**
 * The keys of an account's devices that aren't revoked. Roster sync admits
 * each one wherever it grants the address (04 "Devices"). Empty until L4
 * builds the table, and on a Switchboard without sharing.
 */
export function deviceKeysOf(_address: string): Promise<string[]> {
  return Promise.resolve([]);
}

/** Writes the row of a new device, or refreshes the version of a known key. */
export function upsertDevice(
  _db: DevicesDb,
  _device: DeviceRecord,
): Promise<void> {
  throw new Error("not built: upsertDevice");
}

/** Marks the device revoked; false when the account has no such key. */
export function revokeDeviceRow(
  _db: DevicesDb,
  _accountAddress: string,
  _deviceKey: string,
  _at: Date,
): Promise<boolean> {
  throw new Error("not built: revokeDeviceRow");
}

/** The account's rows, revoked ones included. */
export function devicesOf(
  _db: DevicesDb,
  _accountAddress: string,
): Promise<DeviceRecord[]> {
  throw new Error("not built: devicesOf");
}

/** Every revoked device key, for the refused set at start (D7). */
export function revokedDeviceKeys(_db: DevicesDb): Promise<string[]> {
  throw new Error("not built: revokedDeviceKeys");
}
