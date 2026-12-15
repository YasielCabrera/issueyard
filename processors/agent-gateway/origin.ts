/**
 * 10 "Agent sessions": the bridge reports where its agent runs in
 * `_meta["issueyard/origin"]` on every forwarded tool call. The values come
 * from the agent's computer and are untrusted: each is checked and cut to
 * its limit here, and one that fails is dropped, never refused.
 */
import {
  CWD_MAX,
  HOST_MAX,
  isSessionCwd,
} from "../../packages/agent-sessions/src/index.js";

export const ORIGIN_META = "issueyard/origin";

/**
 * The bridge's keepalive of a session it saw start (10 "Agent sessions"):
 * an `iy_issue_set_agent` the agent didn't make.
 */
export const KEEPALIVE_META = "issueyard/keepalive";

/** The MCP client's name, the computer's name and the working folder. */
export type Origin = { client?: string; host?: string; cwd?: string };

const CLIENT_MAX = 100;

// oxlint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

const text = (value: unknown, max: number) =>
  typeof value === "string" &&
  value.trim() &&
  value.length <= max &&
  !CONTROL.test(value)
    ? value.trim()
    : undefined;

export function originOf(value: unknown): Origin | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return undefined;
  const raw = value as Record<string, unknown>;
  const origin: Origin = {};
  const client = text(raw.client, CLIENT_MAX);
  if (client) origin.client = client;
  const host = text(raw.host, HOST_MAX);
  if (host) origin.host = host;
  const cwd = text(raw.cwd, CWD_MAX);
  if (cwd && isSessionCwd(cwd)) origin.cwd = cwd;
  return Object.keys(origin).length > 0 ? origin : undefined;
}
