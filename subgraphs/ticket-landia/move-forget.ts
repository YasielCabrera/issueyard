/**
 * Owner: lane L7b. Step 8 of the move on the desktop (02 "Moving a workspace
 * to a cloud home"): the allocator rows, pairings, prepared writes and GitHub
 * bindings for the workspace go, because the cloud owns the workspace now. The index
 * tables stay: the desktop is a replica and reads from them.
 */
import { forgetAllocations } from "../../processors/allocator/index.js";
import {
  gateway,
  gatewayStarted,
} from "../../processors/agent-gateway/index.js";
import { githubSync } from "../../processors/github-sync/index.js";

export type Forgotten = {
  workspaceId: string;
  slug: string;
  projectIds: string[];
};

async function forgetBindings(workspaceId: string) {
  const service = await githubSync().catch(() => undefined);
  if (!service) return;
  for (const binding of await service.tables.bindings())
    if (binding.workspaceId === workspaceId)
      await service.tables.unbind(binding.repositoryId);
}

export async function forgetWorkspace(entry: Forgotten): Promise<void> {
  await forgetAllocations(entry.workspaceId, entry.projectIds, entry.slug);
  if (gatewayStarted()) {
    const { db } = await gateway();
    for (const table of ["agent_pairings", "prepared_writes"] as const)
      await db
        .deleteFrom(table)
        .where("workspace_id", "=", entry.workspaceId)
        .execute();
  }
  // `agent_calls`, `notifications` and `invites` stay until step 5 copies
  // them to the cloud (`move-transfer.ts` isn't wired into the move yet):
  // deleting them now would lose the only copy.
  await forgetBindings(entry.workspaceId);
}
