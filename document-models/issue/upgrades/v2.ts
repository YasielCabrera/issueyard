import type { Action, DocumentOf, UpgradeTransition } from "document-model";
import { V1_AGENT_ROW_ID } from "../../../packages/agent-sessions/src/index.js";
import type { IssueV1, IssueV2 } from "../index.js";

type AgentV1 = DocumentOf<typeof IssueV1>["state"]["global"]["agent"];

/** Version 1's single agent as version 2's sessions: one WORKING row, or none. */
function agentsOf(agent: AgentV1) {
  if (!agent) return [];
  return [
    {
      id: V1_AGENT_ROW_ID,
      agentId: agent.agentId,
      sessionId: null,
      state: "WORKING" as const,
      note: agent.note ?? null,
      tool: null,
      host: null,
      cwd: null,
      url: null,
      startedAt: agent.since,
      updatedAt: agent.since,
      finishedAt: null,
    },
  ];
}

function upgradeGlobal<G extends { agent: AgentV1 }>(global: G) {
  const { agent, ...rest } = global;
  return { ...rest, agents: agentsOf(agent) };
}

/**
 * Version 2 replaces `agent` with `agents`. A stored document's agent, in its
 * state and in the initial state replay starts from, becomes one working
 * session with no session id and no tool, computer or folder.
 */
function upgradeReducer(
  document: DocumentOf<typeof IssueV1>,
  _action: Action,
): DocumentOf<typeof IssueV2> {
  return {
    ...document,
    state: {
      ...document.state,
      global: upgradeGlobal(document.state.global),
    },
    initialState: {
      ...document.initialState,
      global: upgradeGlobal(document.initialState.global),
    },
  };
}

export const v2: UpgradeTransition = {
  toVersion: 2,
  upgradeReducer,
  description: "Keep every agent session on the issue, not only one agent.",
};
