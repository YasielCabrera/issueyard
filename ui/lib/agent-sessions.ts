/**
 * How the UI names and orders an issue's agent sessions (05 "Agent
 * sessions"). The rules of what a session is and how it reopens live in
 * packages/agent-sessions; this file only presents them.
 */
import {
  sessionAt,
  toolOf,
  type AgentSessionRow,
} from "../../packages/agent-sessions/src/index.js";

export type { AgentSessionRow };

/** A session as a card or row shows it; `startedAt` is null when only the index knows the agent. */
export type RowSession = Omit<AgentSessionRow, "startedAt"> & {
  startedAt: string | null;
};

/** The tool's name, such as "Claude Code"; an unknown tool's own name; null without one. */
export const toolName = (tool: string | null | undefined): string | null =>
  toolOf(tool)?.name ?? (tool?.trim() || null);

const finishedAt = (session: RowSession) =>
  Date.parse(session.finishedAt ?? session.updatedAt);

/**
 * The sessions as they read at `now`, working ones then finished ones, each
 * with the latest update first. A working session silent too long reads
 * finished at its last update.
 */
export function groupSessions<T extends RowSession>(
  sessions: readonly T[],
  now: Date,
) {
  const read = sessions.map((s) => sessionAt(s, now));
  const working = read
    .filter((s) => s.state === "WORKING")
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
  const finished = read
    .filter((s) => s.state === "FINISHED")
    .sort((a, b) => finishedAt(b) - finishedAt(a));
  return { working, finished };
}
