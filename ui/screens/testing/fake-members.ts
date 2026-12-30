// Roles and the membership lifecycle for component tests (18 "Members (owner)").
import type { MembershipStatus } from "../../lib/index-api.js";
import type { FakeMethod } from "./fake-types.js";

/** What the owner answers to the caller; the rules of the roles live in the server's tests. */
export class FakeMembers {
  /** `membershipStatus` by workspace id; an id not in it is `UNKNOWN`. */
  statuses = new Map<string, MembershipStatus>();

  myMemberships: FakeMethod<"myMemberships"> = () => [];
  membershipStatus: FakeMethod<"membershipStatus"> = ({ workspaceId }) =>
    this.statuses.get(workspaceId) ?? { state: "UNKNOWN" };
  setRole: FakeMethod<"setRole"> = ({ role }) => role;
  removeMember: FakeMethod<"removeMember"> = () => true;
  leaveWorkspace: FakeMethod<"leaveWorkspace"> = () => true;
  deleteWorkspace: FakeMethod<"deleteWorkspace"> = () => true;
}
