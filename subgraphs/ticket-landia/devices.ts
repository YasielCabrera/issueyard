/** Owner: lane L4. Devices (04 "Devices"; 18 `registerDevice`, `revokeDevice`, `myDevices`). */
import type { AdminContext } from "./admin.js";
import type {
  DeviceInputArgs,
  OwnerDeviceRow,
  SubgraphHost,
} from "./sharing-types.js";

/** Home: `REGISTER_DEVICE`. Owner: a row in `devices`. `DEVICE_REVOKED` for a revoked key. */
export function registerDevice(
  _ctx: AdminContext,
  _input: DeviceInputArgs,
): Promise<boolean> {
  throw new Error("not built: registerDevice");
}

/** Marks the key revoked, drops its grants, `invalidateCredential`, and refuses its token at once. */
export function revokeDevice(
  _ctx: AdminContext,
  _host: SubgraphHost,
  _args: { switchboardKey: string },
): Promise<boolean> {
  throw new Error("not built: revokeDevice");
}

/** The caller's rows in this owner's `devices` table. */
export function myDevices(_ctx: AdminContext): Promise<OwnerDeviceRow[]> {
  throw new Error("not built: myDevices");
}
