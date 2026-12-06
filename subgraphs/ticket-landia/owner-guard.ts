/** Owner: lane L4. The check that every workspace mutation runs first (18 "Errors", `NOT_OWNER`). */
import type { AdminContext } from "./admin.js";
import { fail } from "./errors.js";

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
  const document = await context.botRead
    .get(workspaceId)
    .catch(() => undefined);
  if (document?.header.documentType !== "ticket-landia/workspace") return;
  const { switchboard } = (
    document.state as unknown as {
      global: { switchboard: { appKey: string; url?: string | null } };
    }
  ).global;
  if (switchboard.appKey === context.host.key) return;
  fail("NOT_OWNER", "Only the workspace's own server can do this.", {
    ownerUrl: switchboard.url ?? null,
  });
}
