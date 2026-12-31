/** The check that every workspace mutation runs first (18 "Errors", `NOT_OWNER`). */
import type { AdminContext, WorkspaceState } from "./admin.js";
import { fail } from "./errors.js";

/** The workspace document this Switchboard holds, read as the bot; undefined before it arrives. */
export async function heldWorkspace(
  context: AdminContext,
  workspaceId: string,
) {
  const document = await context.botRead
    .get(workspaceId)
    .catch(() => undefined);
  if (document?.header.documentType !== "issueyard/workspace") return undefined;
  return (document.state as unknown as { global: WorkspaceState }).global;
}

/**
 * Refuses with `NOT_OWNER` and the owner's URL when this Switchboard holds
 * the workspace document and its key isn't `workspace.switchboard.appKey`:
 * the Switchboard replicates the workspace and doesn't own it. A workspace
 * this Switchboard doesn't hold passes, and the mutation answers `NOT_FOUND`.
 */
export async function requireOwnedWorkspace(
  context: AdminContext,
  workspaceId: string,
): Promise<void> {
  const held = await heldWorkspace(context, workspaceId);
  if (!held || held.switchboard.appKey === context.host.key) return;
  fail("NOT_OWNER", "Only the workspace's own server can do this.", {
    ownerUrl: held.switchboard.url ?? null,
  });
}
