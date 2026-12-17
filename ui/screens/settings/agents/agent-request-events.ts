/**
 * The app-wide prompt for a pairing another computer started
 * (agent-requests.tsx) tells Your agents when it opens and when the member
 * approved it, so that page steps aside and then lists the new agent.
 */
export type AgentRequestEvent = "opened" | "approved";

const listeners = new Set<(event: AgentRequestEvent) => void>();

export function announceAgentRequest(event: AgentRequestEvent): void {
  for (const listener of listeners) listener(event);
}

export function onAgentRequest(
  listener: (event: AgentRequestEvent) => void,
): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}
