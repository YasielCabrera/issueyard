import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { Kysely } from "kysely";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  activeDevices,
  activeKeysOf,
  devicesOf,
  loadRefusedDeviceKeys,
  refusalKey,
  refusedDeviceKeys,
  revokeDeviceRow,
  upsertDevice,
  type DeviceRecord,
} from "./devices.js";
import { up } from "./migrations.js";
import type { DB } from "./schema.js";

const ALICE = "0xa11ce00000000000000000000000000000000001";
const BOB = "0xb0b0000000000000000000000000000000000002";
const T1 = new Date("2026-12-01T10:00:00.000Z");
const T2 = new Date("2026-12-02T10:00:00.000Z");

let handle: IRelationalDb | undefined;
let db: Kysely<DB>;

beforeEach(async () => {
  handle = createTestRelationalDb();
  const store = await handle.createNamespace("Sharing");
  await up(store);
  db = store as unknown as Kysely<DB>;
  refusedDeviceKeys().clear();
});

afterEach(async () => {
  refusedDeviceKeys().clear();
  await handle?.destroy();
  handle = undefined;
});

const device = (change: Partial<DeviceRecord> = {}): DeviceRecord => ({
  accountAddress: ALICE,
  deviceKey: "did:key:laptop",
  deviceId: "d1",
  label: "Laptop",
  registeredAt: T1,
  revokedAt: null,
  clientVersion: "1.0.0",
  ...change,
});

describe("the devices table", () => {
  it("keeps one row per account and key, and a second write refreshes only the version", async () => {
    await upsertDevice(db, device({ clientVersion: "1.0.0" }));
    await upsertDevice(
      db,
      device({ clientVersion: "1.1.0", label: "Renamed", registeredAt: T2 }),
    );
    expect(await devicesOf(db, ALICE)).toEqual([
      device({ clientVersion: "1.1.0" }),
    ]);
  });

  it("keeps an address's rows apart and matches the address in any case", async () => {
    await upsertDevice(db, device());
    await upsertDevice(db, device({ accountAddress: BOB }));
    expect(
      (await devicesOf(db, ALICE.toUpperCase().replace("0X", "0x"))).map(
        (d) => d.accountAddress,
      ),
    ).toEqual([ALICE]);
    expect(await devicesOf(db, BOB)).toHaveLength(1);
  });

  it("signs a device out once and says whether the account had the key", async () => {
    await upsertDevice(db, device());
    expect(await revokeDeviceRow(db, ALICE, "did:key:laptop", T2)).toBe(true);
    expect(await revokeDeviceRow(db, ALICE, "did:key:laptop", new Date())).toBe(
      true,
    );
    expect((await devicesOf(db, ALICE))[0]?.revokedAt).toEqual(T2);
    expect(await revokeDeviceRow(db, ALICE, "did:key:other", T2)).toBe(false);
    expect(await revokeDeviceRow(db, BOB, "did:key:laptop", T2)).toBe(false);
  });

  it("lists the keys roster sync admits: the account's, not signed out", async () => {
    await upsertDevice(db, device());
    await upsertDevice(
      db,
      device({ deviceKey: "did:key:phone", deviceId: "d2" }),
    );
    await upsertDevice(
      db,
      device({ accountAddress: BOB, deviceKey: "did:key:bobs" }),
    );
    await revokeDeviceRow(db, ALICE, "did:key:phone", T2);
    expect(await activeKeysOf(db, ALICE)).toEqual(["did:key:laptop"]);
    expect(
      await activeKeysOf(db, "0xc4401e0000000000000000000000000000000003"),
    ).toEqual([]);
    expect(
      (await activeDevices(db, [ALICE, BOB])).map((d) => d.deviceKey).sort(),
    ).toEqual(["did:key:bobs", "did:key:laptop"]);
    expect(await activeDevices(db, [])).toEqual([]);
  });

  it("refuses at start every device signed out before it, by address and key", async () => {
    await upsertDevice(db, device());
    await upsertDevice(
      db,
      device({ deviceKey: "did:key:phone", deviceId: "d2" }),
    );
    await revokeDeviceRow(db, ALICE, "did:key:phone", T2);
    await loadRefusedDeviceKeys(db);
    expect([...refusedDeviceKeys()]).toEqual([
      refusalKey(ALICE, "did:key:phone"),
    ]);
    expect(refusedDeviceKeys().has(refusalKey(BOB, "did:key:phone"))).toBe(
      false,
    );
  });
});
