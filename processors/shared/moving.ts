/**
 * True while the workspace is frozen for a move to another Switchboard
 * (02 "Moving a workspace to a cloud home"): every authoritative job on this
 * Switchboard then leaves the workspace alone, as if it didn't own it. The
 * guards in the owner checks of the allocator, automation, github-sync, the
 * notifier and the agent gateway call it.
 *
 * The frozen set is process memory, because the guards are synchronous. The
 * `workspace_moves` table is the record, and the sharing processor fills the
 * set from it at start.
 */
const frozen = new Set<string>();

export function workspaceMoving(workspaceId: string): boolean {
  return frozen.has(workspaceId);
}

/** Freezes the workspace's authoritative jobs, or lets them run again. */
export function setWorkspaceMoving(workspaceId: string, moving: boolean): void {
  if (moving) frozen.add(workspaceId);
  else frozen.delete(workspaceId);
}

/** Replaces the frozen set, as a restart does from the `workspace_moves` rows. */
export function resetWorkspaceMoving(workspaceIds: Iterable<string>): void {
  frozen.clear();
  for (const id of workspaceIds) frozen.add(id);
}
