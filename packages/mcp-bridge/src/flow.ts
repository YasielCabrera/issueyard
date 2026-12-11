/**
 * The pairing steps `pair` and `serve`'s `iy_pair` share (10 "Pairing"): a
 * new key opens a pairing (from the terminal) or claims one (with a code
 * from Issueyard), the approval link, the poll, and the MCP configuration
 * that names this bridge.
 */
import { spawn } from "node:child_process";
import { realpathSync } from "node:fs";
import { hostname } from "node:os";
import {
  agentCrypto,
  claimPairing,
  CLIENT_NAME,
  CLIENT_VERSION,
  fingerprint,
  pollPairing,
  saveConnection,
  startPairing,
  type PairPoll,
  type StoreOptions,
} from "../../agent-client/src/index.js";

export type KeyPair = Awaited<ReturnType<typeof agentCrypto>>["keys"];

export type OpenedPairing = {
  pairingId: string;
  fingerprint: string;
  keys: KeyPair;
  /** Set when this bridge started the pairing: what the member claims it with. */
  started?: Started;
};

export type Started = {
  code: string;
  expiresAt: string;
  link: string | null;
  approval: "device" | "code";
  /** The server's host name, which the member approves a `device` request on. */
  host: string;
};

/** "Claude Code on alice-laptop". */
export function defaultLabel(clientName = "Agent"): string {
  return `${clientName} on ${hostname()}`.slice(0, 80);
}

/**
 * Where a member approves a pairing this bridge started: the hosted app with
 * the code, the desktop app's `issueyard://` link for a local server, or
 * nothing for a server whose app this bridge can't name.
 */
export function approveLink(
  server: string,
  started: { code: string; connectUrl: string | null },
  label: string,
): string | null {
  const code = encodeURIComponent(started.code);
  const named = encodeURIComponent(label);
  if (started.connectUrl)
    return `${started.connectUrl.replace(/\/+$/, "")}/?pairAgent=${code}&label=${named}`;
  const url = new URL(server);
  if (url.hostname === "127.0.0.1")
    return `issueyard://pair?server=${encodeURIComponent(url.origin)}&code=${code}&label=${named}`;
  return null;
}

/** The line that tells the member where to approve a started pairing. */
export function approveHint(
  started: Pick<Started, "code" | "link" | "approval" | "host">,
): string {
  if (started.approval === "device")
    return `Approve the request in Issueyard on ${started.host}.`;
  return started.link
    ? `Open this link to approve the agent in Issueyard: ${started.link}`
    : `Open Issueyard, go to Settings → Your agents → Authorize agent → I have a pairing code, and enter ${started.code}.`;
}

/** Opens a link in the default browser or app; a failure leaves the printed link. */
export function openLink(link: string): void {
  const [command, args, verbatim] =
    process.platform === "darwin"
      ? ["open", [link], false]
      : process.platform === "win32"
        ? ["cmd", [`/c start "" "${link}"`], true]
        : ["xdg-open", [link], false];
  try {
    const child = spawn(command, args, {
      stdio: "ignore",
      detached: true,
      windowsVerbatimArguments: verbatim,
    });
    child.on("error", () => undefined);
    child.unref();
  } catch {
    // The link is printed anyway.
  }
}

/**
 * A new key claims the pairing `code` names, or, without a code, opens one
 * for a member to claim.
 */
export async function openPairing(
  server: string,
  input: { code?: string; label: string },
): Promise<OpenedPairing | { error: string }> {
  const { crypto, keys } = await agentCrypto();
  const agent = {
    did: crypto.did,
    client: CLIENT_NAME,
    clientVersion: CLIENT_VERSION,
  };
  const unreachable = () => ({ error: `Can't reach ${server}.`, status: 0 });
  const shown = fingerprint(crypto.did);
  if (input.code) {
    const claimed = await claimPairing(server, {
      ...agent,
      code: input.code.trim().toUpperCase(),
    }).catch(unreachable);
    if ("error" in claimed) return { error: claimed.error };
    return { pairingId: claimed.pairingId, fingerprint: shown, keys };
  }
  const started = await startPairing(server, {
    ...agent,
    label: input.label,
  }).catch(unreachable);
  if ("error" in started) return { error: started.error };
  return {
    pairingId: started.pairingId,
    fingerprint: shown,
    keys,
    started: {
      code: started.code,
      expiresAt: started.expiresAt,
      link:
        started.approval === "device"
          ? null
          : approveLink(server, started, input.label),
      approval: started.approval,
      host: new URL(server).hostname,
    },
  };
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        resolve();
      },
      { once: true },
    );
  });

/** Polls until the member approves or rejects, or the code expires; an abort reads as expired. */
export async function waitForApproval(
  server: string,
  pairingId: string,
  options: { intervalMs: number; signal?: AbortSignal },
): Promise<PairPoll> {
  const deadline = Date.now() + 11 * 60 * 1000;
  for (;;) {
    if (options.signal?.aborted || Date.now() > deadline)
      return { status: "expired" };
    const poll = await pollPairing(server, pairingId).catch(() => ({
      status: "pending" as const,
    }));
    if (poll.status !== "pending") return poll;
    await sleep(options.intervalMs, options.signal);
  }
}

export type Approved = Extract<PairPoll, { status: "approved" }>;

/** Stores the approved key with the workspaces the member granted. */
export function saveApproved(
  options: StoreOptions,
  server: string,
  approved: Approved,
  keys: KeyPair,
): Promise<{ path: string; keychain: boolean }> {
  return saveConnection(
    options,
    {
      serverUrl: server,
      agentId: approved.agentId,
      address: approved.address,
      workspaces: approved.workspaces,
      pairedAt: new Date().toISOString(),
    },
    keys,
  );
}

export type McpServer = { command: string; args: string[] };

/** This bridge as it runs now, so the configuration works without npm. */
function self(): string {
  const script = process.argv[1] ?? "";
  try {
    return realpathSync(script);
  } catch {
    return script;
  }
}

/** `serve` for a workspace (`<slug>` while none is chosen), with the config directory this run used. */
export function mcpServer(input: {
  workspace?: string;
  project?: string;
  configDir?: string;
}): McpServer {
  return {
    command: process.execPath,
    args: [
      self(),
      "serve",
      "--workspace",
      input.workspace ?? "<slug>",
      ...(input.project ? ["--project", input.project] : []),
      ...(input.configDir ? ["--config-dir", input.configDir] : []),
    ],
  };
}
