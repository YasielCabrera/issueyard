/**
 * The field rules of 05 "Fields and validation" that more than one issue
 * operation checks.
 */
import { EPOCH } from "../../shared/types.js";
import { normalizeAddress, sameAddress } from "../../shared/rules.js";

export const TITLE_MAX = 500;
export const DESCRIPTION_MAX = 100_000;
export const ASSIGNEE_MAX = 10;
export const LABEL_MAX = 50;
export const ESTIMATE_MAX = 1000;

/** 05 "Sort keys": fractional-indexing base-62 digits, at most 64. */
export const isSortKey = (key: string) => /^[0-9A-Za-z]{1,64}$/.test(key);

/** Trimmed, 1 to 500 characters, no line breaks. */
export function titleOf(title: string): string | null {
  const trimmed = title.trim();
  return trimmed.length >= 1 &&
    trimmed.length <= TITLE_MAX &&
    !/[\r\n]/.test(trimmed)
    ? trimmed
    : null;
}

/** Null, or 0 to 1000 with at most two decimals. */
export const isEstimate = (estimate: number | null | undefined) =>
  estimate == null ||
  (estimate >= 0 &&
    estimate <= ESTIMATE_MAX &&
    Number.isInteger(Number((estimate * 100).toFixed(6))));

/** Calendar days compare as strings (`YYYY-MM-DD`). */
export const datesInOrder = (
  start: string | null | undefined,
  due: string | null | undefined,
) => start == null || due == null || start <= due;

type AssigneeValue = {
  address?: string | null;
  githubLogin?: string | null;
};

/**
 * An assignee with exactly one of `address` and `githubLogin`, normalized,
 * or null when the input names both or neither.
 */
export function assigneeOf(input: AssigneeValue) {
  const hasAddress = input.address != null && input.address !== "";
  const hasLogin = input.githubLogin != null && input.githubLogin !== "";
  if (hasAddress === hasLogin) return null;
  return hasAddress
    ? { address: normalizeAddress(input.address!), githubLogin: null }
    : { address: null, githubLogin: input.githubLogin! };
}

/** GitHub logins compare without case, addresses in lowercase. */
export const sameAssignee = (a: AssigneeValue, b: AssigneeValue) =>
  a.address != null
    ? sameAddress(a.address, b.address)
    : a.githubLogin != null &&
      b.githubLogin != null &&
      a.githubLogin.toLowerCase() === b.githubLogin.toLowerCase();

export const unique = <T>(values: readonly T[]) => [...new Set(values)];

export const isInitialized = (state: { createdAt: string }) =>
  state.createdAt !== EPOCH;

/** The longest value of each agent session field (05 "Agent sessions"). */
export const AGENT_SESSION_MAX = {
  sessionId: 128,
  note: 200,
  tool: 40,
  host: 255,
  cwd: 1024,
  url: 2048,
} as const;

/** The issue keeps at most this many agent sessions. */
export { AGENT_SESSIONS_KEPT } from "../../../packages/agent-sessions/src/index.js";

type AgentSessionInput = Partial<
  Record<keyof typeof AGENT_SESSION_MAX, string | null>
>;

/** The first field of the input over its limit, or null. */
export function agentSessionTooLong(input: AgentSessionInput): string | null {
  for (const [field, max] of Object.entries(AGENT_SESSION_MAX)) {
    const value = input[field as keyof typeof AGENT_SESSION_MAX];
    if (value != null && value.length > max) return field;
  }
  return null;
}
