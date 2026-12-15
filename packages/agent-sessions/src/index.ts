/**
 * Agent sessions on an issue (05 "Agent sessions"): which tool an agent
 * session runs in, and how Issueyard may reopen it. The agent gateway, the
 * agent bridge and the UI share these rules. The desktop shell checks the
 * same rules again in Rust before it opens anything, so keep the constants
 * here equal to its own.
 */

/** The tools Issueyard knows by key. */
export type ToolKey =
  | "claude-code"
  | "codex"
  | "cursor"
  | "vetra-code"
  | "t3-code";

export type ToolInfo = {
  /** The tool's name as people know it. */
  name: string;
  /** The command that reopens a session in a terminal, when the tool has one. */
  resume?: { program: string; args: (sessionId: string) => string[] };
};

export const TOOLS: Readonly<Record<ToolKey, ToolInfo>> = {
  "claude-code": {
    name: "Claude Code",
    resume: { program: "claude", args: (id) => ["--resume", id] },
  },
  codex: {
    name: "Codex",
    resume: { program: "codex", args: (id) => ["resume", id] },
  },
  cursor: { name: "Cursor" },
  "vetra-code": { name: "Vetra Code" },
  "t3-code": { name: "T3 Code" },
};

export const TOOL_MAX = 40;

/** A session id Issueyard puts in a resume command. */
export const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

/**
 * The app links of the tools that reopen a session from one, by scheme. Each
 * opens only for its own tool; an https link opens for any tool.
 */
export const APP_LINK_TOOLS: Readonly<Partial<Record<string, ToolKey>>> = {
  vetra: "vetra-code",
  "vetra-dev": "vetra-code",
  t3code: "t3-code",
  "t3code-dev": "t3-code",
};

export const URL_MAX = 2048;
export const CWD_MAX = 1024;
export const HOST_MAX = 255;

// oxlint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;
// oxlint-disable-next-line no-control-regex
const CONTROLS = /[\u0000-\u001f\u007f]/g;

const isToolKey = (value: string): value is ToolKey => value in TOOLS;

/**
 * The tool key for an MCP client name or a tool an agent names, such as
 * "claude-code" for "Claude Code". An unknown name stays as written, trimmed
 * to 40 characters; an empty one is null.
 */
export function normalizeTool(
  clientName: string | null | undefined,
): string | null {
  if (typeof clientName !== "string") return null;
  const trimmed = clientName.replace(CONTROLS, "").trim();
  if (!trimmed) return null;
  const key = trimmed.toLowerCase().replace(/[\s_]+/g, "-");
  if (key === "claude" || key === "claude-code") return "claude-code";
  if (key === "codex" || key.startsWith("codex-")) return "codex";
  if (key === "cursor" || key === "cursor-vscode") return "cursor";
  if (key === "vetra" || key === "vetra-code") return "vetra-code";
  if (key === "t3code" || key === "t3-code") return "t3-code";
  return trimmed.slice(0, TOOL_MAX);
}

/** The known tool of a session's `tool`, or undefined. */
export function toolOf(tool: string | null | undefined): ToolInfo | undefined {
  return tool && isToolKey(tool) ? TOOLS[tool] : undefined;
}

// oxlint-disable-next-line no-control-regex
const CONTROL_OR_SPACE = /[\s\u0000-\u001f\u007f-\u009f]/;
const THREAD_PATH = /^:\/\/threads\/[A-Za-z0-9._~-]+\/[A-Za-z0-9._~-]+\/?$/;

/**
 * What kind of session link `url` is for `tool`: "web" for `https://` and a
 * host, "app" for a `<scheme>://threads/<a>/<b>` link of the tool's own app,
 * null for anything else. At most 2,048 characters, with no space or
 * control character anywhere. The desktop shell checks the same in Rust.
 */
export function sessionLinkKind(
  url: unknown,
  tool: string | null | undefined,
): "web" | "app" | null {
  if (typeof url !== "string" || url.length > URL_MAX) return null;
  if (CONTROL_OR_SPACE.test(url)) return null;
  const colon = url.indexOf(":");
  if (colon < 1) return null;
  // Lowercase only, as the URL parser writes it and the desktop shell checks.
  const scheme = url.slice(0, colon);
  const rest = url.slice(colon);
  if (scheme === "https") {
    if (!rest.startsWith("://")) return null;
    const authority = rest.slice(3).split(/[/\\?#]/)[0];
    const host = authority.slice(authority.lastIndexOf("@") + 1);
    return host && !host.startsWith(":") ? "web" : null;
  }
  const owner = APP_LINK_TOOLS[scheme];
  return owner && owner === tool && THREAD_PATH.test(rest) ? "app" : null;
}

/** Whether `url` is a link Issueyard may store and open for a session of `tool`. */
export const isSessionUrl = (
  url: unknown,
  tool: string | null | undefined,
): url is string => sessionLinkKind(url, tool) !== null;

/**
 * Whether `cwd` is a folder a resume command may start in: an absolute path,
 * or one under the home folder ("~/"), with no control characters and at
 * most 1,024 characters. A network share (`//`, `\\`, `/net/`) is refused:
 * even looking at one reaches another computer.
 */
export function isSessionCwd(cwd: string | null | undefined): cwd is string {
  if (typeof cwd !== "string" || !cwd || cwd.length > CWD_MAX) return false;
  if (CONTROL.test(cwd)) return false;
  // Network shares (//host, \\host, ~//host) would reach the network on a check.
  if (/^(~\/)?[\\/]{2}|^~\/[\\/]/.test(cwd) || cwd.startsWith("/net/"))
    return false;
  return (
    cwd.startsWith("/") || cwd.startsWith("~/") || /^[A-Za-z]:[\\/]/.test(cwd)
  );
}

export const isSessionId = (id: string | null | undefined): id is string =>
  typeof id === "string" && SESSION_ID.test(id);

/** The part of a session that says where it runs and how to reopen it. */
export type SessionPlace = {
  tool?: string | null;
  sessionId?: string | null;
  cwd?: string | null;
  url?: string | null;
};

export type OpenTarget =
  | { kind: "url"; url: string }
  | {
      kind: "command";
      program: string;
      args: string[];
      /** The command as a person reads it, such as `claude --resume abc`. */
      display: string;
      cwd: string;
    };

/**
 * How to reopen a session: its link when it fits the session's tool, else
 * the tool's resume command in the session's folder. Null when neither
 * applies. The command comes only from TOOLS, never from text the session
 * gave.
 */
export function openTarget(session: SessionPlace): OpenTarget | null {
  if (isSessionUrl(session.url, session.tool))
    return { kind: "url", url: session.url };
  const resume = toolOf(session.tool)?.resume;
  if (!resume || !isSessionId(session.sessionId) || !isSessionCwd(session.cwd))
    return null;
  const args = resume.args(session.sessionId);
  return {
    kind: "command",
    program: resume.program,
    args,
    display: [resume.program, ...args].join(" "),
    cwd: session.cwd,
  };
}

/** A computer's name up to its first dot, trimmed and in lowercase; null when empty. */
const hostKey = (host: string | null | undefined) =>
  (typeof host === "string" &&
    host.trim().split(".")[0].trim().toLowerCase()) ||
  null;

/**
 * Whether two computer names name the same computer: their first DNS labels
 * agree, ignoring case, so `Name.local` and `name.lan` match. A missing name
 * matches nothing.
 */
export function sameHost(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const left = hostKey(a);
  return left !== null && left === hostKey(b);
}

/** The first 8 characters of a session id, as the activity shows it. */
export const shortSessionId = (id: string | null | undefined) =>
  id ? id.slice(0, 8) : null;

/** What an issue stores: an agent finishes its session, nothing else does. */
export type AgentSessionState = "WORKING" | "FINISHED";

/**
 * How a session reads: SILENT is one stored WORKING that nobody reported on
 * for a while, so whether its agent still works is unknown.
 */
export type SessionReading = AgentSessionState | "SILENT";

/** A session, or the part of one `T` holds, as it reads at some time. */
export type ReadAs<T> = Omit<T, "state"> & { state: SessionReading };

/** One row of an issue's `agents` (Issue v2). */
export type AgentSessionRow = {
  id: string;
  agentId: string;
  sessionId?: string | null;
  state: AgentSessionState;
  note?: string | null;
  tool?: string | null;
  host?: string | null;
  cwd?: string | null;
  url?: string | null;
  startedAt: string;
  updatedAt: string;
  finishedAt?: string | null;
};

/** Whether a session is the one an agent names by its session id; no id matches no id. */
export const isSession = (
  session: Pick<AgentSessionRow, "agentId" | "sessionId">,
  agentId: unknown,
  sessionId: unknown,
) =>
  session.agentId === agentId &&
  (session.sessionId ?? null) === (sessionId ?? null);

/** The row id an Issue v1 `agent` gets as a session, in the upgrade and here. */
export const V1_AGENT_ROW_ID = "agent-v1";

/**
 * An issue's global state of either version: v2 holds `agents`; v1 holds
 * one `agent`, which reads as a single working session.
 */
export type AgentsState = {
  agents?: readonly AgentSessionRow[] | null;
  agent?: { agentId: string; since: string; note?: string | null } | null;
};

/** Whether the issue is at Issue v2 or later, where `agents` holds sessions. */
export const holdsSessions = (state: AgentsState) => state.agents != null;

/** The issue's agent sessions, from either version of the issue. */
export function sessionsOf(state: AgentsState): readonly AgentSessionRow[] {
  if (state.agents) return state.agents;
  const agent = state.agent;
  if (!agent) return [];
  return [
    {
      id: V1_AGENT_ROW_ID,
      agentId: agent.agentId,
      sessionId: null,
      state: "WORKING",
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

/**
 * A working session with no report for longer than this reads silent: its
 * agent, its tool or its computer stopped without saying so, or the server
 * was out of reach. Only readers apply it; the stored session stays WORKING,
 * and a later report or keepalive brings it back.
 */
export const SESSION_LIVE_MS = 30 * 60_000;

/** Cards and list rows stop showing a silent session this long after its last update. */
export const SILENT_SHOWN_MS = 24 * 60 * 60_000;

/**
 * The gateway writes an unchanged report again once the session had no
 * update for this long, so a session that keeps reporting stays live.
 */
export const AGENT_REFRESH_MS = 10 * 60_000;

/** The issue keeps at most this many agent sessions, working or finished. */
export const AGENT_SESSIONS_KEPT = 20;

/** Whether `session` works but had no update for more than SESSION_LIVE_MS before `at`. */
export const isStaleAt = (
  session: Pick<AgentSessionRow, "state" | "updatedAt">,
  at: string | Date,
) =>
  session.state === "WORKING" &&
  new Date(at).getTime() - Date.parse(session.updatedAt) > SESSION_LIVE_MS;

/**
 * The session as it reads at `at`: a stale working session reads silent
 * since its last update, never finished. Every reader shows sessions through
 * this, never the stored state alone.
 */
export const sessionAt = <
  T extends Pick<AgentSessionRow, "state" | "updatedAt">,
>(
  session: T,
  at: string | Date,
): ReadAs<T> =>
  isStaleAt(session, at) ? { ...session, state: "SILENT" } : session;

/** The issue's sessions as they read at `at`, in the order the issue holds them. */
export const sessionsAt = (state: AgentsState, at: string | Date) =>
  sessionsOf(state).map((session) => sessionAt(session, at));

/** The sessions still working at `at`, in the order the issue holds them. */
export const workingSessions = (state: AgentsState, at: string | Date) =>
  sessionsOf(state).filter(
    (session) => session.state === "WORKING" && !isStaleAt(session, at),
  );

/**
 * The session working at `at` with the latest update, which stands for "the
 * issue's agent" where one fits; of equal updates, the one the issue holds
 * first. A session another one outlived doesn't hide the live one.
 */
export const latestWorking = (
  state: AgentsState,
  at: string | Date,
): AgentSessionRow | null =>
  workingSessions(state, at).reduce<AgentSessionRow | null>(
    (latest, session) =>
      !latest || Date.parse(session.updatedAt) > Date.parse(latest.updatedAt)
        ? session
        : latest,
    null,
  );

/** The input of Issue v2's SET_AGENT. */
export type SetAgentInput = {
  id: string;
  agentId: string;
  sessionId?: string | null;
  state?: AgentSessionState | null;
  note?: string | null;
  tool?: string | null;
  host?: string | null;
  cwd?: string | null;
  url?: string | null;
  at: string;
};

/**
 * What a SET_AGENT did to the session it names: "started" a new session or
 * one that had finished, "working" for an update of one that works, or
 * "finished" it. Null for a finish with no working session.
 */
export type SessionChange = "started" | "working" | "finished" | null;

export type SetAgentResult<T> =
  | { agents: T[]; row: T | null; change: SessionChange }
  | { duplicateId: true };

/**
 * Issue v2's SET_AGENT on an issue's sessions (05 "Agent sessions"). The
 * reducer and the activity timeline both apply it, so they agree.
 *
 * 1. A finish ends the session of the agent and session id, when it is
 *    stored working, at `at`.
 * 2. Otherwise that session works from now on; one stored working keeps
 *    its `startedAt`, even when it read silent. With no such session, the
 *    agent's session without a session id that is stored working takes the
 *    id, however long ago its last update was; with none of those either, a
 *    new session gets the row id `id`.
 * 3. At most AGENT_SESSIONS_KEPT sessions stay: the oldest finished go
 *    first, then the working ones updated longest ago. The session this
 *    call names stays.
 *
 * Nothing here reads a session's liveness, so the reducer doesn't depend
 * on SESSION_LIVE_MS.
 *
 * Rows change in place and a new one is pushed onto `agents`; `agents` in
 * the result is a new array only when the cap dropped a row. A new row
 * whose id is taken changes nothing and answers `duplicateId`.
 */
export function applySetAgent<T extends AgentSessionRow>(
  agents: T[],
  input: SetAgentInput,
): SetAgentResult<T> {
  const { at, agentId } = input;
  const sessionId = input.sessionId ?? null;
  let row = agents.find((entry) => isSession(entry, agentId, sessionId));
  const finish = input.state === "FINISHED";
  const adopted =
    !finish && !row && sessionId !== null
      ? agents.find(
          (entry) =>
            entry.state === "WORKING" && isSession(entry, agentId, null),
        )
      : undefined;
  if (!finish && !row && !adopted && agents.some((e) => e.id === input.id))
    return { duplicateId: true };

  let change: SessionChange = null;
  if (finish) {
    if (row?.state === "WORKING") {
      row.state = "FINISHED";
      row.finishedAt = at;
      row.updatedAt = at;
      if (input.note != null) row.note = input.note;
      change = "finished";
    } else row = undefined;
  } else {
    if (adopted) {
      adopted.sessionId = sessionId;
      row = adopted;
    }
    if (row) {
      change = row.state === "WORKING" ? "working" : "started";
      if (change === "started") row.startedAt = at;
      row.state = "WORKING";
      row.finishedAt = null;
      row.updatedAt = at;
      row.note = input.note ?? null;
      row.tool = input.tool ?? row.tool;
      row.host = input.host ?? row.host;
      row.cwd = input.cwd ?? row.cwd;
      row.url = input.url ?? row.url;
    } else {
      row = {
        id: input.id,
        agentId,
        sessionId,
        state: "WORKING",
        note: input.note ?? null,
        tool: input.tool ?? null,
        host: input.host ?? null,
        cwd: input.cwd ?? null,
        url: input.url ?? null,
        startedAt: at,
        updatedAt: at,
        finishedAt: null,
      } as T;
      agents.push(row);
      change = "started";
    }
  }
  return { agents: keepRecent(agents, row), row: row ?? null, change };
}

const lastChange = (row: AgentSessionRow) =>
  Date.parse(
    row.state === "FINISHED"
      ? (row.finishedAt ?? row.updatedAt)
      : row.updatedAt,
  );

/**
 * `agents` without the rows over AGENT_SESSIONS_KEPT: the oldest finished
 * first, then the working ones updated longest ago, never `keep`. The same
 * array when nothing goes.
 */
function keepRecent<T extends AgentSessionRow>(
  agents: T[],
  keep: T | undefined,
): T[] {
  const extra = agents.length - AGENT_SESSIONS_KEPT;
  if (extra <= 0) return agents;
  const rank = (row: T) => (row.state === "FINISHED" ? 0 : 1);
  const dropped = new Set(
    agents
      .filter((row) => row.id !== keep?.id)
      .sort((a, b) => rank(a) - rank(b) || lastChange(a) - lastChange(b))
      .slice(0, extra)
      .map((row) => row.id),
  );
  return agents.filter((row) => !dropped.has(row.id));
}
