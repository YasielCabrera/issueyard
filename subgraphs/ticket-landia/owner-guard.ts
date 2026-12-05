/** Owner: lane L4. The check that every workspace mutation runs first (18 "Errors", `NOT_OWNER`). */
import type { AdminContext } from "./admin.js";

/**
 * Refuses with `NOT_OWNER` and the owner's URL when this Switchboard's key
 * isn't `workspace.switchboard.appKey`. Does nothing until L4 builds it.
 */
export function requireOwnedWorkspace(
  _ctx: AdminContext,
  _workspaceId: string,
): Promise<void> {
  return Promise.resolve();
}
