/**
 * 10 "Agent sessions": the bridge keeps each session its agent reported
 * working live while the agent keeps calling Issueyard tools on that
 * session's issue, and finishes them when the agent's app closes the bridge. A session the bridge stops
 * keeping reads finished on the issue 30 minutes after its last update.
 */
import type {
  CallContext,
  CallOrigin,
  ToolResult,
} from "../../agent-client/src/index.js";

const SET_AGENT = "iy_issue_set_agent";

/** How often the bridge sends a keepalive for each session it keeps. */
export const KEEPALIVE_MS = 5 * 60_000;

/**
 * After this long without a call of the agent's own that names a session's
 * issue, the bridge stops keeping that session.
 */
export const AGENT_IDLE_MS = 60 * 60_000;

/** How long the bridge waits for its finishes when it closes. */
export const FINISH_WAIT_MS = 3_000;

/** How long the bridge waits for running calls when its stdin closes, before it finishes. */
export const PENDING_WAIT_MS = 2_000;

/**
 * Errors after which a keepalive may work again later. `prepare_expired`
 * means another write landed on the issue first.
 */
const RETRYABLE = new Set(["unavailable", "rate_limited", "prepare_expired"]);

export type BridgeCall = (
  name: string,
  args: Record<string, unknown>,
  extra: Pick<CallContext, "origin" | "keepalive">,
) => Promise<ToolResult>;

type Kept = {
  workspace: string | null;
  issue: string;
  sessionId: string | null;
  /** `issue`, `workspace` and `session` as the agent sent them. */
  args: Record<string, unknown>;
  origin?: CallOrigin;
  /** When the agent last made a call that names this session's issue. */
  lastCall: number;
};

const sessionIdOf = (args: Record<string, unknown>) => {
  const session = args.session as { id?: unknown } | undefined;
  return typeof session?.id === "string" ? session.id : null;
};

/** The sessions this bridge's agent reported working and hasn't finished. */
export class KeptSessions {
  readonly #call: BridgeCall;
  readonly #now: () => number;
  readonly #kept = new Map<string, Kept>();
  #sending = false;

  constructor(call: BridgeCall, now: () => number) {
    this.#call = call;
    this.#now = now;
  }

  /**
   * Records a tool call of the agent's own and what it answered. A call
   * that names a kept session's issue, as the agent wrote it, and no other
   * session id keeps that session from going idle.
   */
  called(
    name: string,
    args: Record<string, unknown>,
    result: ToolResult,
    origin?: CallOrigin,
  ): void {
    if (typeof args.issue !== "string") return;
    const issue = args.issue;
    const sessionId = sessionIdOf(args);
    const at = this.#now();
    for (const kept of this.#kept.values())
      if (
        kept.issue === issue &&
        (sessionId === null || kept.sessionId === sessionId)
      )
        kept.lastCall = at;
    if (name !== SET_AGENT || result.isError) return;
    const workspace =
      typeof args.workspace === "string" ? args.workspace : null;
    if (args.working === true) {
      this.#kept.set(JSON.stringify([workspace, issue, sessionId]), {
        workspace,
        issue,
        sessionId,
        args: {
          issue,
          ...(workspace !== null ? { workspace } : {}),
          ...(args.session !== undefined ? { session: args.session } : {}),
        },
        origin,
        lastCall: at,
      });
      return;
    }
    // A finish without a session id ends every session the agent has on the issue.
    for (const [key, kept] of this.#kept)
      if (
        kept.workspace === workspace &&
        kept.issue === issue &&
        (sessionId === null || kept.sessionId === sessionId)
      )
        this.#kept.delete(key);
  }

  /**
   * Sends each kept session's keepalive. A session whose issue the agent
   * named in no call for AGENT_IDLE_MS, or that the server says isn't
   * working, is forgotten.
   */
  async keepAlive(): Promise<void> {
    const now = this.#now();
    for (const [key, kept] of this.#kept)
      if (now - kept.lastCall >= AGENT_IDLE_MS) this.#kept.delete(key);
    if (this.#sending || this.#kept.size === 0) return;
    this.#sending = true;
    try {
      await Promise.all(
        [...this.#kept].map(async ([key, kept]) => {
          const result = await this.#call(
            SET_AGENT,
            { ...kept.args, working: true },
            { origin: kept.origin, keepalive: true },
          ).catch(() => undefined);
          const error = result?.structuredContent as
            | { code?: string }
            | undefined;
          if (result?.isError && !RETRYABLE.has(error?.code ?? ""))
            this.#kept.delete(key);
        }),
      );
    } finally {
      this.#sending = false;
    }
  }

  /** Finishes every kept session, each only its own, waiting at most `waitMs`. */
  async finishAll(waitMs = FINISH_WAIT_MS): Promise<void> {
    const kept = [...this.#kept.values()];
    this.#kept.clear();
    if (kept.length === 0) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      Promise.allSettled(
        kept.map((entry) =>
          this.#call(
            SET_AGENT,
            { ...entry.args, working: false },
            { origin: entry.origin, keepalive: true },
          ),
        ),
      ),
      new Promise((done) => {
        timer = setTimeout(done, waitMs);
      }),
    ]);
    clearTimeout(timer);
  }
}
