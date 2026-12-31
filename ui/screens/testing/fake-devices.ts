// Devices for component tests (18 `registerDevice`, `revokeDevice`, `myDevices`).
import { IndexApiError, type OwnerDevice } from "../../lib/index-api.js";
import { AT } from "./documents.js";
import type { FakeMethod } from "./fake-types.js";

/** An owner's `devices` table: a registered key refreshes its version, a signed-out one is refused. */
export class FakeDevices {
  readonly devices = new Map<string, OwnerDevice>();

  registerDevice: FakeMethod<"registerDevice"> = (input) => {
    const known = this.devices.get(input.switchboardKey);
    if (known?.revokedAt)
      throw new IndexApiError(
        "DEVICE_REVOKED",
        "This device was signed out. Sign in again on it.",
      );
    this.devices.set(input.switchboardKey, {
      switchboardKey: input.switchboardKey,
      label: input.label,
      clientVersion: input.clientVersion,
      registeredAt: known?.registeredAt ?? AT,
      revokedAt: null,
    });
    return true;
  };

  /** Marks the key signed out; a key this owner never saw is recorded as signed out too. */
  revokeDevice: FakeMethod<"revokeDevice"> = ({ switchboardKey }) => {
    const known = this.devices.get(switchboardKey);
    this.devices.set(switchboardKey, {
      switchboardKey,
      label: known?.label ?? "Signed-out device",
      clientVersion: known?.clientVersion ?? null,
      registeredAt: known?.registeredAt ?? AT,
      revokedAt: known?.revokedAt ?? AT,
    });
    return true;
  };

  myDevices: FakeMethod<"myDevices"> = () => [...this.devices.values()];
}
