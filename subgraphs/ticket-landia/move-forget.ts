/**
 * Owner: lane L7b. Step 8 of the move on the desktop (02 "Moving a workspace
 * to a cloud home"): the private rows and the pairings for the workspace go,
 * because the cloud owns the workspace now and holds its own copies. The index
 * tables stay: the desktop is a replica and reads from them.
 */
import { forgetAllocations } from "../../processors/allocator/index.js";
import {
  gateway,
  gatewayStarted,
} from "../../processors/agent-gateway/index.js";
import { githubSync } from "../../processors/github-sync/index.js";
import { notifierDb } from "../../processors/notifier/index.js";
import { sharing, sharingStarted } from "../../processors/sharing/index.js";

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
    for (const table of [
      "agent_pairings",
      "agent_calls",
      "prepared_writes",
    ] as const)
      await db
        .deleteFrom(table)
        .where("workspace_id", "=", entry.workspaceId)
        .execute();
  }
  await notifierDb()
    ?.deleteFrom("notifications")
    .where("workspace_id", "=", entry.workspaceId)
    .execute();
  if (sharingStarted())
    await (
      await sharing()
    )
      .deleteFrom("invites")
      .where("workspace_id", "=", entry.workspaceId)
      .execute();
  await forgetBindings(entry.workspaceId);
}
