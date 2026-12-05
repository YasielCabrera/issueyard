/**
 * Owner: lane L7b. True while the workspace is frozen for a move to another
 * Switchboard (02 "Moving a workspace to a cloud home"): every authoritative
 * job on this Switchboard then leaves the workspace alone, as if it didn't
 * own it. The guards in the owner checks of the allocator, automation,
 * github-sync, notifier and agent-gateway call it.
 */
export function workspaceMoving(_workspaceId: string): boolean {
  return false;
}
