// Owners: lane L7a for `attachReplica` and `detachReplica`, lane L7b for
// `moveWorkspace`. The component-test stand-ins of 18 "Replicas" and
// `moveWorkspace`; L7b edits this file after L7a has merged.
import type { FakeIndexApi } from "./fake-index-api.js";
import type { FakeMethod } from "./fake-types.js";

export class FakeMove {
  constructor(readonly api: FakeIndexApi) {}

  attachReplica: FakeMethod<"attachReplica"> = () => {
    throw new Error("not built: attachReplica");
  };
  detachReplica: FakeMethod<"detachReplica"> = () => {
    throw new Error("not built: detachReplica");
  };
  moveWorkspace: FakeMethod<"moveWorkspace"> = () => {
    throw new Error("not built: moveWorkspace");
  };
}
