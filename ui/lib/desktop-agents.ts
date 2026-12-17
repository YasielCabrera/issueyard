/**
 * Pairing an agent from the desktop app (10 "Pairing"): the `issueyard-mcp`
 * the app carries, Connect Claude Code, and the links that open the
 * Pair agent dialog with a code a terminal or an agent started.
 */

/** The app's own Node and its bundled bridge, as absolute paths. */
export type BridgeCommand = { node: string; script: string; hostname: string };

export type ConnectAgentInput = {
  server: string;
  code: string;
  client: "claude" | "codex" | "cursor";
  /** Omitted when the agent gets one workspace: the bridge picks it. */
  workspace?: string;
};

export type ConnectAgentOutcome =
  | { ok: true; installed: boolean }
  | { ok: false; message: string };

/** The shell runs the bundled bridge with `pair --install` and reads its output. */
export type AgentConnector = {
  /** Resolves with the fingerprint the bridge printed; the process keeps running. */
  connectAgent: (
    input: ConnectAgentInput,
  ) => Promise<{ id: string; fingerprint: string }>;
  /** Resolves when that process exits. */
  connectAgentResult: (id: string) => Promise<ConnectAgentOutcome>;
};

export type DesktopAgents = {
  /** Null when the app carries no bridge. */
  bridgeCommand: () => Promise<BridgeCommand | null>;
  /** Absent in a shell that can't run the bridge itself. */
  connector?: AgentConnector;
};

type Bridge = Partial<DesktopAgents & AgentConnector> & {
  onDeepLink?: (handler: (url: string) => void) => void;
};
type Scope = { phDesktop?: Bridge };

/** The desktop shell's agent functions, or undefined outside the desktop app. */
export function desktopAgents(
  scope: Scope = globalThis as never,
): DesktopAgents | undefined {
  const bridge = scope.phDesktop;
  if (typeof bridge?.bridgeCommand !== "function") return undefined;
  const connects =
    typeof bridge.connectAgent === "function" &&
    typeof bridge.connectAgentResult === "function";
  return {
    bridgeCommand: () => bridge.bridgeCommand!(),
    ...(connects ? { connector: bridge as AgentConnector } : {}),
  };
}

const POSIX_SAFE = /^[\w@%+=:,./-]+$/;
const WINDOWS_SAFE = /^[\w@+=:,./\\-]+$/;

/** One argument as a shell reads it: POSIX single quotes, or Windows double quotes. */
export function shellQuote(arg: string, windows: boolean): string {
  if (windows) return WINDOWS_SAFE.test(arg) ? arg : `"${arg}"`;
  return POSIX_SAFE.test(arg) ? arg : `'${arg.replaceAll("'", `'\\''`)}'`;
}

/** What to type for `issueyard-mcp`: the app's bridge when it has one. */
export function bridgeCommandLine(bridge: BridgeCommand | null): string {
  if (!bridge) return "issueyard-mcp";
  const windows = /^([A-Za-z]:[\\/]|\\\\)/.test(bridge.node);
  return [bridge.node, bridge.script]
    .map((path) => shellQuote(path, windows))
    .join(" ");
}

/** A pairing a terminal or an agent started, which the member claims. */
export type PairArrival = { code: string; label?: string; server?: string };

const CODE = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{10}$/;

// The router parses query values as JSON, so a code of digits arrives as a number.
const text = (value: unknown) =>
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean"
    ? String(value).trim()
    : "";

function arrival(
  code: unknown,
  label: unknown,
  server: unknown,
): PairArrival | undefined {
  const normalized = text(code).toUpperCase();
  if (!CODE.test(normalized)) return undefined;
  const named = text(label).slice(0, 80);
  const at = text(server);
  return {
    code: normalized,
    ...(named ? { label: named } : {}),
    ...(at ? { server: at } : {}),
  };
}

/** `?pairAgent=<CODE>&label=<text>` on any app URL (`server` only from a deep link). */
export const pairArrivalFromSearch = (
  search: Record<string, unknown>,
): PairArrival | undefined =>
  arrival(search.pairAgent, search.label, search.server);

/** `issueyard://pair?server=<origin>&code=<CODE>&label=<text>`; anything else is ignored. */
export function pairArrivalFromDeepLink(url: string): PairArrival | undefined {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return undefined;
  }
  const target = parsed.host || parsed.pathname.replace(/^\/+|\/+$/g, "");
  if (parsed.protocol !== "issueyard:" || target !== "pair") return undefined;
  const server = parsed.searchParams.get("server");
  if (!server) return undefined;
  return arrival(
    parsed.searchParams.get("code"),
    parsed.searchParams.get("label"),
    server,
  );
}

/** Settings → Your agents of `slug`, with the Pair agent dialog claiming `pair`. */
export function myAgentsHref(slug: string, pair: PairArrival): string {
  const search = new URLSearchParams({ pairAgent: pair.code });
  if (pair.label) search.set("label", pair.label);
  if (pair.server) search.set("server", pair.server);
  return `/${encodeURIComponent(slug)}/settings/my-agents?${search}`;
}

type Listener = { handler?: (url: string) => void; queued: string[] };
const listeners = new WeakMap<Bridge, Listener>();

/**
 * Delivers the shell's `issueyard://` links to `handler`. The shell takes one
 * handler for the page's life, so it is registered once; links that arrive
 * while no handler listens wait for the next one.
 */
export function listenForDeepLinks(
  handler: (url: string) => void,
  scope: Scope = globalThis as never,
): () => void {
  const bridge = scope.phDesktop;
  if (!bridge || typeof bridge.onDeepLink !== "function")
    return () => undefined;
  let listener = listeners.get(bridge);
  if (!listener) {
    const created: Listener = { queued: [] };
    listener = created;
    listeners.set(bridge, created);
    bridge.onDeepLink((url) =>
      created.handler ? created.handler(url) : created.queued.push(url),
    );
  }
  listener.handler = handler;
  for (const url of listener.queued.splice(0)) handler(url);
  const current = listener;
  return () => {
    if (current.handler === handler) current.handler = undefined;
  };
}
