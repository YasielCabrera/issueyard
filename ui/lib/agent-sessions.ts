/**
 * How the UI names and orders an issue's agent sessions (05 "Agent
 * sessions"). The rules of what a session is and how it reopens live in
 * packages/agent-sessions; this file only presents them.
 */
import {
  sessionAt,
  toolOf,
  type AgentSessionRow,
  type ReadAs,
  type SessionReading,
} from "../../packages/agent-sessions/src/index.js";

export type { AgentSessionRow };

/** A session as it reads now: working, silent, or finished. */
export type AgentSession = ReadAs<AgentSessionRow>;

/** A session as a card or row shows it; `startedAt` is null when only the index knows the agent. */
export type RowSession = Omit<AgentSessionRow, "startedAt"> & {
  startedAt: string | null;
};

/** The tool's name, such as "Claude Code"; an unknown tool's own name; null without one. */
export const toolName = (tool: string | null | undefined): string | null =>
  toolOf(tool)?.name ?? (tool?.trim() || null);

/** When a session finished, or was last heard from. */
export const lastSign = (
  session: Pick<RowSession, "finishedAt" | "updatedAt">,
) => session.finishedAt ?? session.updatedAt;

const latestFirst = (
  a: Parameters<typeof lastSign>[0],
  b: Parameters<typeof lastSign>[0],
) => Date.parse(lastSign(b)) - Date.parse(lastSign(a));

/**
 * The sessions as they read at `now`, in three groups, each with the latest
 * update first. A working session with no report for too long reads silent.
 */
export function groupSessions<T extends RowSession>(
  sessions: readonly T[],
  now: Date,
) {
  const read: ReadAs<T>[] = sessions.map((s) => sessionAt(s, now));
  const group = (state: SessionReading) =>
    read.filter((s) => s.state === state).sort(latestFirst);
  return {
    working: group("WORKING"),
    silent: group("SILENT"),
    finished: group("FINISHED"),
  };
}
