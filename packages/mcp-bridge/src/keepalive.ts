/**
 * 10 "Agent sessions": the bridge keeps each session its agent reported
 * working live until the agent finishes it, or makes no call on its issue
 * for AGENT_IDLE_MS. A bridge that closes finishes nothing: an agent's app
 * also stops it while the agent waits, and the conversation's next bridge
 * goes on from the store. A session nobody keeps reads silent 30 minutes
 * after its last update.
 */
import type {
  CallContext,
  CallOrigin,
  ToolResult,
} from "../../agent-client/src/index.js";
import type { Kept, KeptStore } from "./kept-store.js";

const SET_AGENT = "iy_issue_set_agent";

/** How often the bridge sends a keepalive for each session it keeps. */
export const KEEPALIVE_MS = 5 * 60_000;

/**
 * After this long without a call of the agent's own that names a session's
 * issue, the bridge stops keeping that session: the agent may have forgotten
 * to finish it. Restarts don't extend it.
 */
export const AGENT_IDLE_MS = 8 * 60 * 60_000;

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

const textOr = (value: unknown) => (typeof value === "string" ? value : null);

const sessionIdOf = (args: Record<string, unknown>) =>
  textOr((args.session as { id?: unknown } | undefined)?.id);

/** The document id of the issue a result is about. */
const issueIdOf = (result: ToolResult) =>
  textOr((result.structuredContent?.issue as { id?: unknown } | undefined)?.id);

/**
 * Whether a call is about a kept session's issue: the same document, however
 * the agent wrote its key, or the same key or id when an answer gave no id.
 */
const sameIssue = (
  kept: Kept,
  call: { issue: string; issueId: string | null },
) =>
  kept.issueId !== null && call.issueId !== null
    ? kept.issueId === call.issueId
    : kept.issueId === call.issue ||
      kept.issue.toLowerCase() === call.issue.toLowerCase();

/** One key per session, so a repeat under another spelling replaces it. */
const keyOf = (kept: Kept) =>
  JSON.stringify(
    kept.issueId !== null
      ? [kept.issueId, kept.sessionId]
      : [kept.workspace, kept.issue.toLowerCase(), kept.sessionId],
  );

/** The sessions this conversation's agent reported working and hasn't finished. */
export class KeptSessions {
  readonly #call: BridgeCall;
  readonly #now: () => number;
  readonly #kept = new Map<string, Kept>();
  #store: KeptStore | undefined;
  #sending = false;

  constructor(call: BridgeCall, now: () => number) {
    this.#call = call;
    this.#now = now;
  }

  /** Goes on with the sessions an earlier bridge of the conversation kept, and stores every change from now on. */
  async resume(store: KeptStore): Promise<void> {
    this.#store = store;
    const now = this.#now();
    for (const kept of store.load(now - AGENT_IDLE_MS))
      this.#kept.set(keyOf(kept), {
        ...kept,
        lastCall: Math.min(kept.lastCall, now),
      });
    await this.keepAlive();
  }

  #keep(kept: Kept): void {
    const key = keyOf(kept);
    this.#kept.set(key, kept);
    this.#store?.save(key, kept);
  }

  #forget(key: string): void {
    this.#kept.delete(key);
    this.#store?.remove(key);
  }

  /**
   * Records a tool call of the agent's own and what it answered. A call
   * about a kept session's issue that names no other session id keeps that
   * session from going idle.
   */
  called(
    name: string,
    args: Record<string, unknown>,
    result: ToolResult,
    origin?: CallOrigin,
  ): void {
    if (typeof args.issue !== "string") return;
    const call = { issue: args.issue, issueId: issueIdOf(result) };
    const sessionId = sessionIdOf(args);
    const workspace = textOr(args.workspace);
    const at = this.#now();
    const reports = name === SET_AGENT && !result.isError;
    const finishes = reports && args.working !== true;
    for (const [key, kept] of this.#kept) {
      if (!sameIssue(kept, call)) continue;
      if (sessionId !== null && kept.sessionId !== sessionId) continue;
      // A finish without a session id ends every session the agent has on the issue.
      if (!finishes) this.#keep({ ...kept, lastCall: at });
      else if (call.issueId !== null || kept.workspace === workspace)
        this.#forget(key);
    }
    if (reports && !finishes)
      this.#keep({
        workspace,
        ...call,
        sessionId,
        args: {
          // The id still names the issue after a move to another project.
          issue: call.issueId ?? call.issue,
          ...(workspace !== null ? { workspace } : {}),
          ...(args.session !== undefined ? { session: args.session } : {}),
        },
        origin,
        lastCall: at,
      });
  }

  /**
   * Sends each kept session's keepalive. A session whose issue the agent
   * named in no call for AGENT_IDLE_MS, or that the server says isn't
   * working, is forgotten.
   */
  async keepAlive(): Promise<void> {
    const now = this.#now();
    for (const [key, kept] of this.#kept)
      // The file stays: another bridge of the conversation may have written a
      // later call to it, and a load deletes it once it is past the limit.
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
          // Unless the agent called about it while the keepalive ran.
          if (
            result?.isError &&
            !RETRYABLE.has(error?.code ?? "") &&
            this.#kept.get(key) === kept
          )
            this.#forget(key);
        }),
      );
    } finally {
      this.#sending = false;
    }
  }
}
