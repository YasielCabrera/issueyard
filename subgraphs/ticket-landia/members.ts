/**
 * Owner: lane L1a. Roles and the membership lifecycle (04 "Role rules",
 * "Removing a member", "Deleting a workspace"; 18 "Members (owner)").
 * `myMemberships` and `setWorkspaceSlug` have no lane in the plan; they sit
 * here with the rosters they read and write.
 */
import type { AdminContext } from "./admin.js";
import type {
  MembershipStatusRow,
  OwnerMembershipRow,
  SetRoleArgs,
} from "./sharing-types.js";
import type { Role } from "./admin.js";

/** Workspaces this Switchboard owns whose rosters hold the caller. */
export function myMemberships(
  _ctx: AdminContext,
): Promise<OwnerMembershipRow[]> {
  throw new Error("not built: myMemberships");
}

/** `MEMBER`, `REMOVED`, `DELETED` (within 30 days) or `UNKNOWN`; answers a non-member too. */
export function membershipStatus(
  _ctx: AdminContext,
  _args: { workspaceId: string },
): Promise<MembershipStatusRow> {
  throw new Error("not built: membershipStatus");
}

export function setRole(
  _ctx: AdminContext,
  _input: SetRoleArgs,
): Promise<Role> {
  throw new Error("not built: setRole");
}

export function removeMember(
  _ctx: AdminContext,
  _args: { workspaceId: string; address: string },
): Promise<boolean> {
  throw new Error("not built: removeMember");
}

export function leaveWorkspace(
  _ctx: AdminContext,
  _args: { workspaceId: string },
): Promise<boolean> {
  throw new Error("not built: leaveWorkspace");
}

export function deleteWorkspace(
  _ctx: AdminContext,
  _args: { workspaceId: string; confirmSlug: string },
): Promise<boolean> {
  throw new Error("not built: deleteWorkspace");
}

/** Reserves the slug, dispatches `SET_WORKSPACE_SLUG`, releases the old one after 30 days. */
export function setWorkspaceSlug(
  _ctx: AdminContext,
  _args: { workspaceId: string; slug: string },
): Promise<string> {
  throw new Error("not built: setWorkspaceSlug");
}
