import type { IRelationalDb } from "@powerhousedao/reactor-browser";
import { AgentGateway } from "./processor.js";

/**
 * Newest `agent_calls.at` per agent. Empty when this Switchboard has no
 * agent-gateway tables, which is a replica (18 `agents.lastUsedAt`).
 */
export async function agentLastUsed(
  db: IRelationalDb,
  workspaceId: string,
): Promise<Map<string, Date>> {
  try {
    const rows = await AgentGateway.query("", db)
      .selectFrom("agent_calls")
      .select(["agent_id", (eb) => eb.fn.max("at").as("at")])
      .where("workspace_id", "=", workspaceId)
      .groupBy("agent_id")
      .execute();
    return new Map(rows.map((row) => [row.agent_id, new Date(row.at)]));
  } catch {
    // A replica has no `agent_calls` table.
    return new Map();
  }
}
