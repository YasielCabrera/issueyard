/**
 * The bridge harness (16 "Test doubles"): pairs agents with members of a
 * tracker's workspace through the real pairing routes and `approveAgent`,
 * with the member's delegation issued by the Renown double, and starts the
 * `issueyard-mcp` binary against the in-process Switchboard. No key is
 * registered without a delegation (10 criterion 16).
 */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import {
  agentCrypto,
  AgentClient,
  claimPairing,
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
  fingerprintOf,
  loadConnections,
  outputErrors,
  pollPairing,
  saveConnection,
  tools,
  WORKSPACE_HEADER,
  type Connection,
  type ToolResult,
} from "../../../packages/agent-client/src/index.js";
import type { DB as GatewayDB } from "../../../processors/agent-gateway/schema.js";
import type { TestIdentity } from "../renown/index.js";

export { fakeClient } from "./fake-client.js";
import { REPO_ROOT } from "../switchboard/index.js";
import type { Tracker, TrackerWorkspace } from "../tracker/index.js";

/** The package name the test Switchboard serves its routes under. */
export const TEST_PACKAGE = "issueyard-test-package";

export function serverUrl(tracker: Tracker): string {
  return `${tracker.switchboard.url}/api/${TEST_PACKAGE}`;
}

/** The agent gateway's own tables. */
export async function gatewayDb(tracker: Tracker) {
  const { api } = tracker.switchboard.handle as unknown as {
    api: { relationalDb: IRelationalDb };
  };
  return api.relationalDb.createNamespace<GatewayDB>("AgentGateway");
}

export async function operationCount(tracker: Tracker, id: string) {
  const { results } = await tracker.switchboard.client.read.getOperations(id, {
    branch: "main",
    scopes: ["global"],
  });
  return results.length;
}

export async function memberFetch(
  tracker: Tracker,
  member: TestIdentity | undefined,
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<Response> {
  return fetch(`${serverUrl(tracker)}/${path}`, {
    method: init.method ?? (init.body === undefined ? "GET" : "POST"),
    headers: {
      "content-type": "application/json",
      [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
      ...(member
        ? { authorization: `Bearer ${await member.bearerToken()}` }
        : {}),
    },
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

export type PairingOptions = {
  label?: string;
  access?: "read-only" | "issues";
  mayPostToGitHub?: boolean;
  defaultProjectId?: string;
  /** The projects of the first workspace the agent may work in; all when absent. */
  projectIds?: string[];
  /** More workspaces the agent works in, with the same access and GitHub switch. */
  also?: TrackerWorkspace[];
};

/** `POST …/agents/pairings` as the member, as Account → Your agents does. */
export async function openPairing(
  tracker: Tracker,
  member: TestIdentity,
  options: Pick<PairingOptions, "label"> = {},
): Promise<{ pairingId: string; code: string }> {
  const response = await memberFetch(tracker, member, "agents/pairings", {
    body: { label: options.label ?? "Claude Code on test-laptop" },
  });
  if (response.status !== 201)
    throw new Error(`pairings: ${response.status} ${await response.text()}`);
  return (await response.json()) as { pairingId: string; code: string };
}

/**
 * `POST …/agents/pairings/claim` as the member: takes a pairing the bridge
 * started, as the Authorize dialog does after an approval link.
 */
export async function claimStartedPairing(
  tracker: Tracker,
  member: TestIdentity,
  code: string,
  label = "Claude Code on test-laptop",
): Promise<{ pairingId: string; expiresAt: string }> {
  const response = await memberFetch(tracker, member, "agents/pairings/claim", {
    body: { code, label },
  });
  if (response.status !== 200)
    throw new Error(`claim: ${response.status} ${await response.text()}`);
  return (await response.json()) as { pairingId: string; expiresAt: string };
}

const APPROVE = `mutation ($input: ApproveAgentInput!) {
  approveAgent(input: $input) { id label appKey onBehalfOf access revokedAt lastUsedAt }
}`;

/**
 * Points `approveAgent`'s delegation check at the tracker's Renown double,
 * as the desktop bootstrap does from `auth.renown.url`
 * (`ISSUEYARD_RENOWN_URL`, 17). The Switchboard runs in this process.
 * Returns the restore.
 */
export function useRenownDouble(tracker: Tracker): () => void {
  const before = process.env.ISSUEYARD_RENOWN_URL;
  process.env.ISSUEYARD_RENOWN_URL = tracker.renown.url;
  return () => {
    if (before === undefined) delete process.env.ISSUEYARD_RENOWN_URL;
    else process.env.ISSUEYARD_RENOWN_URL = before;
  };
}

/** The `approveAgent` grants for `workspace` and `options.also`. */
export function grantsOf(
  workspace: TrackerWorkspace,
  options: PairingOptions = {},
) {
  return [workspace, ...(options.also ?? [])].map((entry) => ({
    workspaceId: entry.workspaceId,
    access: options.access === "read-only" ? "READ_ONLY" : "ISSUES",
    mayPostToGitHub: options.mayPostToGitHub ?? false,
    defaultProjectId:
      entry === workspace ? (options.defaultProjectId ?? null) : null,
    projectIds: entry === workspace ? (options.projectIds ?? null) : null,
  }));
}

/** The member delegates the key in Renown, then approves in Connect. */
export async function approve(
  tracker: Tracker,
  workspace: TrackerWorkspace,
  member: TestIdentity,
  pairingId: string,
  did: string,
  options: PairingOptions = {},
): Promise<{ id: string }> {
  await tracker.renown.issue(member.wallet, did, "issueyard-mcp");
  const result = await tracker.call<{ approveAgent: { id: string }[] }>(
    APPROVE,
    {
      input: {
        pairingId,
        fingerprint: fingerprintOf(did),
        grants: grantsOf(workspace, options),
      },
    },
    member,
  );
  if (!result.data)
    throw new Error(`approveAgent: ${JSON.stringify(result.errors)}`);
  return result.data.approveAgent[0];
}

export type PairedAgent = {
  client: AgentClient;
  connection: Connection;
  did: string;
  agentId: string;
  configDir: string;
  /** A bearer token the agent mints, as the bridge does. */
  bearer(): Promise<string>;
  /** One raw JSON-RPC request to the MCP route, with the agent's token. */
  rpc(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<{ status: number; body: Record<string, unknown> }>;
  dispose(): void;
};

/** Pairs an agent in process, with the calls the bridge's `pair` makes. */
export async function pairAgent(
  tracker: Tracker,
  workspace: TrackerWorkspace,
  member: TestIdentity,
  options: PairingOptions = {},
): Promise<PairedAgent> {
  const url = serverUrl(tracker);
  const { code } = await openPairing(tracker, member, options);
  const { crypto, keys } = await agentCrypto();
  const claimed = await claimPairing(url, {
    code,
    did: crypto.did,
    client: "issueyard-mcp",
    clientVersion: "test",
  });
  if ("error" in claimed) throw new Error(`pair: ${claimed.error}`);
  const agent = await approve(
    tracker,
    workspace,
    member,
    claimed.pairingId,
    crypto.did,
    options,
  );
  const poll = await pollPairing(url, claimed.pairingId);
  if (poll.status !== "approved") throw new Error(`pair poll: ${poll.status}`);
  const configDir = mkdtempSync(join(tmpdir(), "iy-agent-"));
  await saveConnection(
    { configDir },
    {
      serverUrl: url,
      agentId: poll.agentId,
      address: poll.address,
      workspaces: poll.workspaces,
      pairedAt: new Date().toISOString(),
    },
    keys,
  );
  const [connection] = loadConnections({ configDir });
  const home = connection.workspaces.find(
    (entry) => entry.id === workspace.workspaceId,
  );
  if (!home) throw new Error("pair poll: the workspace isn't granted");
  const client = checkedClient(
    await AgentClient.open({ configDir }, connection, home),
  );
  const bearer = () => crypto.getBearerToken(poll.address, { expiresIn: 3600 });
  return {
    client,
    connection,
    did: crypto.did,
    agentId: agent.id,
    configDir,
    bearer,
    async rpc(method, params = {}) {
      const response = await fetch(`${url}/mcp`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
          [WORKSPACE_HEADER]: workspace.workspaceId,
          authorization: `Bearer ${await bearer()}`,
        },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      });
      const text = await response.text();
      return {
        status: response.status,
        body: (text ? JSON.parse(text) : {}) as Record<string, unknown>,
      };
    },
    dispose: () => rmSync(configDir, { recursive: true, force: true }),
  };
}

/** A tool result's structured content, or a failure naming the error. */
export function structured<T = Record<string, unknown>>(result: ToolResult): T {
  if (result.isError)
    throw new Error(`tool failed: ${JSON.stringify(result.structuredContent)}`);
  return result.structuredContent as T;
}

/**
 * Throws unless a tool result has the form 10 "Results" and "Errors" give
 * it: an error's text is the JSON of its `{code, message, details}`
 * (criterion 40), and any other result of a `tools.json` tool fits its
 * output schema (criterion 1).
 */
export function checkResult(name: string, result: ToolResult): ToolResult {
  if (result.isError) {
    const text = result.content.map((part) => part.text).join("");
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(`${name} error text isn't JSON: ${text}`);
    }
    const keys = Object.keys(result.structuredContent ?? {}).sort();
    if (
      !isDeepStrictEqual(parsed, result.structuredContent) ||
      !isDeepStrictEqual(keys, ["code", "details", "message"])
    )
      throw new Error(
        `${name} error text doesn't equal {code, message, details}: ${text}`,
      );
    return result;
  }
  if (!tools.some((tool) => tool.name === name)) return result;
  const problems = outputErrors(name, result.structuredContent);
  if (problems.length > 0)
    throw new Error(
      `${name} result doesn't fit tools.json: ${problems.join("; ")}\n${JSON.stringify(result.structuredContent)}`,
    );
  return result;
}

/** The client with every `callTool` result passed through `checkResult`. */
export function checkedClient(client: AgentClient): AgentClient {
  const call = client.callTool.bind(client);
  client.callTool = async (name, args, context) =>
    checkResult(name, await call(name, args, context));
  return client;
}

export function errorOf(result: ToolResult): {
  code: string;
  message: string;
  details: Record<string, unknown>;
} {
  if (!result.isError)
    throw new Error(
      `expected an error: ${JSON.stringify(result.structuredContent)}`,
    );
  return result.structuredContent as never;
}

const BIN = join(REPO_ROOT, "packages/mcp-bridge/bin.mjs");

export type BridgeEvent = { event: string; [field: string]: unknown };

/**
 * Runs `issueyard-mcp` with arguments; `input` is written to its stdin, and
 * `env` is added to this process's environment (PATH, HOME for `--install`).
 * `bin` replaces the checkout's script.
 */
export function runBridge(
  args: string[],
  options: {
    bin?: string;
    cwd?: string;
    input?: string;
    env?: NodeJS.ProcessEnv;
  } = {},
): {
  child: ChildProcessWithoutNullStreams;
  stdout: () => string;
  stderr: () => string;
  exited: Promise<number>;
  waitFor(pattern: RegExp, ms?: number): Promise<RegExpMatchArray>;
  /** The `--json` events printed so far. */
  events(): BridgeEvent[];
  event(name: string, ms?: number): Promise<BridgeEvent>;
} {
  const child = spawn(process.execPath, [options.bin ?? BIN, ...args], {
    cwd: options.cwd ?? REPO_ROOT,
    stdio: "pipe",
    env: {
      ...process.env,
      // The bridge keeps sessions per conversation; a test run by an agent isn't in the agent's own.
      VETRA_THREAD_ID: undefined,
      CLAUDE_CODE_SESSION_ID: undefined,
      CODEX_THREAD_ID: undefined,
      ...options.env,
    },
  });
  let out = "";
  let err = "";
  const waiters = new Set<() => void>();
  child.stdout.on("data", (chunk: Buffer) => {
    out += chunk.toString();
    waiters.forEach((wake) => wake());
  });
  child.stderr.on("data", (chunk: Buffer) => {
    err += chunk.toString();
    waiters.forEach((wake) => wake());
  });
  if (options.input !== undefined) child.stdin.write(options.input);
  const exited = new Promise<number>((resolve) =>
    child.on("exit", (code) => resolve(code ?? -1)),
  );
  const events = () =>
    out
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line) as BridgeEvent);
  const wait = <T>(
    find: () => T | null | undefined,
    what: string,
    ms = 20_000,
  ) =>
    new Promise<T>((resolve, reject) => {
      const check = () => {
        const found = find();
        if (!found) return;
        waiters.delete(check);
        clearTimeout(timer);
        resolve(found);
      };
      const timer = setTimeout(() => {
        waiters.delete(check);
        reject(new Error(`no ${what} in ${ms} ms:\n${out}\n${err}`));
      }, ms);
      waiters.add(check);
      check();
    });
  return {
    child,
    stdout: () => out,
    stderr: () => err,
    exited,
    events,
    event: (name, ms) =>
      wait(
        () => events().find((entry) => entry.event === name),
        `${name} event`,
        ms,
      ),
    waitFor: (pattern, ms) =>
      wait(() => (out + err).match(pattern), String(pattern), ms),
  };
}

/**
 * A scripted MCP client over a running `issueyard-mcp serve`. `client.capabilities` is what it declares, and
 * `client.answer` answers the bridge's requests, such as `roots/list`.
 */
export function mcpSession(
  bridge: ReturnType<typeof runBridge>,
  client: {
    capabilities?: Record<string, unknown>;
    answer?: (method: string) => unknown;
  } = {},
) {
  let next = 1;
  let buffer = "";
  const answers = new Map<number, (message: Record<string, unknown>) => void>();
  /** Answers to no request of this client: what the bridge said to its answers. */
  const strays: Record<string, unknown>[] = [];
  const notifications: string[] = [];
  const notified = new Set<() => void>();
  bridge.child.stdout.on("data", (chunk: Buffer) => {
    buffer += chunk.toString();
    let newline = buffer.indexOf("\n");
    while (newline >= 0) {
      const line = buffer.slice(0, newline);
      buffer = buffer.slice(newline + 1);
      newline = buffer.indexOf("\n");
      if (!line.trim()) continue;
      const message = JSON.parse(line) as {
        id?: number | string;
        method?: string;
      };
      if (message.id === undefined) {
        notifications.push(message.method ?? "");
        notified.forEach((wake) => wake());
        continue;
      }
      if (message.method !== undefined) {
        bridge.child.stdin.write(
          `${JSON.stringify({ jsonrpc: "2.0", id: message.id, result: client.answer?.(message.method) ?? {} })}\n`,
        );
        continue;
      }
      const waiting =
        typeof message.id === "number" ? answers.get(message.id) : undefined;
      if (!waiting) strays.push(message);
      waiting?.(message);
      answers.delete(message.id as number);
    }
  });
  const request = (method: string, params: Record<string, unknown> = {}) =>
    new Promise<Record<string, unknown>>((resolve) => {
      const id = next++;
      answers.set(id, resolve);
      bridge.child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`,
      );
    });
  return {
    request,
    strays,
    notify(method: string) {
      bridge.child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", method })}\n`,
      );
    },
    /** Resolves once the bridge has sent the notification `method`. */
    notification(method: string, ms = 20_000): Promise<void> {
      return new Promise((resolve, reject) => {
        const check = () => {
          if (!notifications.includes(method)) return;
          notified.delete(check);
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          notified.delete(check);
          reject(
            new Error(`no ${method} in ${ms} ms: ${notifications.join(", ")}`),
          );
        }, ms);
        notified.add(check);
        check();
      });
    },
    async initialize() {
      const answer = await request("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: client.capabilities ?? {},
        clientInfo: { name: "test", version: "1" },
      });
      bridge.child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
      );
      return answer;
    },
    async tools(): Promise<{ name: string }[]> {
      const answer = await request("tools/list");
      return (answer.result as { tools: { name: string }[] }).tools;
    },
    async call(
      name: string,
      args: Record<string, unknown> = {},
    ): Promise<ToolResult> {
      const answer = await request("tools/call", { name, arguments: args });
      return checkResult(name, answer.result as ToolResult);
    },
    close() {
      bridge.child.stdin.end();
    },
  };
}
