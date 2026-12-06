// Owner: lane L1a. Roles and the membership lifecycle for component tests (18 "Members (owner)").
import type { FakeIndexApi } from "./fake-index-api.js";
import type { FakeMethod } from "./fake-types.js";

export class FakeMembers {
  constructor(readonly api: FakeIndexApi) {}

  myMemberships: FakeMethod<"myMemberships"> = () => {
    throw new Error("not built: myMemberships");
  };
  membershipStatus: FakeMethod<"membershipStatus"> = () => {
    throw new Error("not built: membershipStatus");
  };
  setRole: FakeMethod<"setRole"> = () => {
    throw new Error("not built: setRole");
  };
  removeMember: FakeMethod<"removeMember"> = () => {
    throw new Error("not built: removeMember");
  };
  leaveWorkspace: FakeMethod<"leaveWorkspace"> = () => {
    throw new Error("not built: leaveWorkspace");
  };
  deleteWorkspace: FakeMethod<"deleteWorkspace"> = () => {
    throw new Error("not built: deleteWorkspace");
  };
  setWorkspaceSlug: FakeMethod<"setWorkspaceSlug"> = () => {
    throw new Error("not built: setWorkspaceSlug");
  };
}
