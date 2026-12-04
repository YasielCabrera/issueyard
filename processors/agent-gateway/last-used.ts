import type { IRelationalDb } from "@powerhousedao/reactor-browser";
import { AgentGateway } from "./processor.js";

/**
 * Newest `agent_calls.at` per agent. Null when this Switchboard has no
 * agent-gateway tables, which is a replica (18 `agents.lastUsedAt`).
 */
export async function agentLastUsed(
  db: IRelationalDb,
  workspaceId: string,
): Promise<Map<string, Date>> {
  try {
    const rows = await AgentGateway.query("", db)
      .selectFrom("agent_calls")
      .select(["agent_id", "at"])
      .where("workspace_id", "=", workspaceId)
      .execute();
    const latest = new Map<string, Date>();
    for (const row of rows) {
      const at = new Date(row.at as unknown as string);
      const known = latest.get(row.agent_id);
      if (!known || at > known) latest.set(row.agent_id, at);
    }
    return latest;
  } catch {
    return new Map();
  }
}
