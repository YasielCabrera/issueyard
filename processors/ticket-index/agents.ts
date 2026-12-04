/**
 * The `agents` index rows (03 "Index tables"), from the workspace
 * document's list, and the agent behind a signer's app key (03 "Deriving
 * ActorKind").
 */
import type { Kysely } from "kysely";
import type { DB } from "./schema.js";

type AgentEntry = {
  id: string;
  label: string;
  appKey: string;
  onBehalfOf: string;
  access: string;
  revokedAt?: string | null;
};

/** Replaces a workspace's rows with the document's list. */
export async function syncAgents(
  db: Kysely<DB>,
  workspaceId: string,
  driveId: string,
  agents: readonly AgentEntry[],
): Promise<void> {
  await db
    .deleteFrom("agents")
    .where("workspace_id", "=", workspaceId)
    .execute();
  if (agents.length === 0) return;
  await db
    .insertInto("agents")
    .values(
      agents.map((agent) => ({
        workspace_id: workspaceId,
        agent_id: agent.id,
        drive_id: driveId,
        app_key: agent.appKey,
        label: agent.label,
        on_behalf_of: agent.onBehalfOf.toLowerCase(),
        access: agent.access,
        revoked_at: agent.revokedAt ? new Date(agent.revokedAt) : null,
      })),
    )
    .execute();
}

/** The workspace's agent that signs with `appKey`, if any. */
export async function agentOfKey(
  db: Kysely<DB>,
  workspaceId: string,
  appKey: string | null,
): Promise<string | undefined> {
  if (!appKey) return undefined;
  const row = await db
    .selectFrom("agents")
    .select("agent_id")
    .where("workspace_id", "=", workspaceId)
    .where("app_key", "=", appKey)
    .executeTakeFirst();
  return row?.agent_id;
}
