// Owners: lane L7a for `attachReplica` and `detachReplica`, lane L7b for
// `moveWorkspace`. The component-test stand-ins of 18 "Replicas" and
// `moveWorkspace`; L7b edits this file after L7a has merged.
import type { FakeIndexApi } from "./fake-index-api.js";
import type { FakeMethod } from "./fake-types.js";

export class FakeMove {
  constructor(readonly api: FakeIndexApi) {}

  /** The drives this device replicates, by drive id: the owner URL each came from. */
  readonly replicas = new Map<string, string>();

  attachReplica: FakeMethod<"attachReplica"> = ({ driveId, ownerUrl }) => {
    this.replicas.set(driveId, ownerUrl);
    return true;
  };
  detachReplica: FakeMethod<"detachReplica"> = ({ driveId }) =>
    this.replicas.delete(driveId);
  moveWorkspace: FakeMethod<"moveWorkspace"> = () => {
    throw new Error("not built: moveWorkspace");
  };
}
