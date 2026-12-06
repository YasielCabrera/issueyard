// Owners: lane L7a for `attachReplica` and `detachReplica`, lane L7b for
// `moveWorkspace`. The component-test stand-ins of 18 "Replicas" and
// `moveWorkspace`.
import type { FakeIndexApi } from "./fake-index-api.js";
import type { FakeMethod } from "./fake-types.js";

export class FakeMove {
  constructor(readonly api: FakeIndexApi) {}

  /** The drives this device replicates, by drive id: the owner URL each came from. */
  readonly replicas = new Map<string, string>();

  /** The phases this Switchboard was asked for, by workspace id, in order. */
  readonly phases: { workspaceId: string; phase: string; peerUrl: string }[] =
    [];
  /** The identity a cloud answers `PREPARE` and `FINALIZE` with. */
  identity = {
    address: "0xc10dd00000000000000000000000000000000001",
    appKey: "did:key:cloud",
    url: "https://home.test",
  };

  attachReplica: FakeMethod<"attachReplica"> = ({ driveId, ownerUrl }) => {
    this.replicas.set(driveId, ownerUrl);
    return true;
  };
  detachReplica: FakeMethod<"detachReplica"> = ({ driveId }) =>
    this.replicas.delete(driveId);
  moveWorkspace: FakeMethod<"moveWorkspace"> = (input) => {
    this.phases.push(input);
    const cloud = input.phase === "PREPARE" || input.phase === "FINALIZE";
    return {
      phase: input.phase,
      switchboard: cloud ? this.identity : null,
      pendingOperations: 0,
    };
  };
}
