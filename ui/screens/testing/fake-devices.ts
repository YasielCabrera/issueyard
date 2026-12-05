// Owner: lane L4. Devices for component tests (18 `registerDevice`, `revokeDevice`, `myDevices`).
import type { FakeIndexApi } from "./fake-index-api.js";
import type { FakeMethod } from "./fake-types.js";

export class FakeDevices {
  constructor(readonly api: FakeIndexApi) {}

  registerDevice: FakeMethod<"registerDevice"> = () => {
    throw new Error("not built: registerDevice");
  };
  revokeDevice: FakeMethod<"revokeDevice"> = () => {
    throw new Error("not built: revokeDevice");
  };
  myDevices: FakeMethod<"myDevices"> = () => {
    throw new Error("not built: myDevices");
  };
}
