/**
 * MCP over stdio: one JSON-RPC message per line. Tool calls go to a tool
 * source: the Switchboard through the agent client, which signs writes (the
 * model sees neither `iy_commit`, `iy_attachment_upload` nor the signing
 * step), or `iy_pair` until this machine is paired. A client that declares
 * `roots` is asked for them, and the source reads attachments under them.
 */
import { hostname } from "node:os";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import {
  CLIENT_NAME,
  CLIENT_VERSION,
  type AgentClient,
  type CallContext,
  type CallOrigin,
  type ToolResult,
} from "../../agent-client/src/index.js";
import { KEEPALIVE_MS, KeptSessions } from "./keepalive.js";
import type { KeptStore } from "./kept-store.js";

export type ToolSource = {
  listTools(): Promise<unknown[]>;
  /**
   * `origin` says where the agent runs, and `keepalive` marks the bridge's
   * own call that keeps a session live (10 "Agent sessions").
   */
  callTool(
    name: string,
    args: Record<string, unknown>,
    extra?: Pick<CallContext, "origin" | "keepalive">,
  ): Promise<ToolResult>;
  /** Receives the function that tells the client the tool list changed. */
  watch?(changed: () => void): void;
  /** Receives the client's `file://` roots as paths, each time the client answers `roots/list`. */
  setRoots?(roots: string[]): void;
  /** Called when the client closes the session. */
  close?(): void;
};

/** The workspace's tools, with the session's call context on every call. */
export function clientTools(
  client: AgentClient,
  context: CallContext,
): ToolSource {
  return {
    listTools: () => client.listTools(),
    callTool: (name, args, extra) =>
      client.callTool(name, args, { ...context, ...extra }),
    setRoots: (roots) => client.setRoots(roots),
  };
}

type Message = {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: {
    name?: string;
    arguments?: Record<string, unknown>;
    protocolVersion?: string;
    capabilities?: { roots?: unknown };
    clientInfo?: { name?: unknown };
  };
  result?: { roots?: { uri?: unknown }[] };
  error?: unknown;
};

/** How long the bridge waits for the client's answer to `roots/list`; a tool call waits for it too. */
const ROOTS_WAIT_MS = 5_000;

/** How long a bridge that closes waits for running calls, such as the agent's own finish. */
export const PENDING_WAIT_MS = 2_000;

function rootPaths(answer: Message): string[] {
  const roots = Array.isArray(answer.result?.roots) ? answer.result.roots : [];
  return roots.flatMap(({ uri }) => {
    if (typeof uri !== "string" || !uri.startsWith("file:")) return [];
    try {
      return [fileURLToPath(uri)];
    } catch {
      return [];
    }
  });
}

/** Where the agent runs: the client's name, this computer, and its folder. */
export function originOf(
  clientName: string | undefined,
  roots: readonly string[],
  host = hostname(),
  cwd = process.cwd(),
): CallOrigin {
  return {
    ...(clientName ? { client: clientName } : {}),
    ...(host ? { host } : {}),
    cwd: roots[0] ?? cwd,
  };
}

export async function serveStdio(
  source: ToolSource,
  io: {
    input?: NodeJS.ReadableStream;
    output?: NodeJS.WritableStream;
    /** For tests: this computer's name and the bridge's folder. */
    host?: string;
    cwd?: string;
    /** Ends the session as if the client closed it, such as on SIGTERM. */
    signal?: AbortSignal;
    /** For tests: the clock and the timer of the keepalives. */
    clock?: Clock;
    /** Where this client's conversation keeps its agent sessions, for the bridge after this one. */
    keptStore?: (client: string | undefined) => KeptStore | undefined;
    /** For tests: how long a closing bridge waits for running calls. */
    pendingWaitMs?: number;
  } = {},
): Promise<void> {
  const output = io.output ?? process.stdout;
  const write = (message: unknown) =>
    output.write(`${JSON.stringify(message)}\n`);
  const reply = (id: Message["id"], result: unknown) =>
    write({ jsonrpc: "2.0", id, result });
  const failure = (id: Message["id"], code: number, message: string) =>
    write({ jsonrpc: "2.0", id, error: { code, message } });
  const toolsChanged = () =>
    write({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
  source.watch?.(toolsChanged);
  // Requests the bridge sends the client, by id, until the client answers or
  // the wait ends; an answer after that is ignored like any unknown response.
  const asked = new Map<string, (answer: Message) => void>();
  let lastAsked = 0;
  const ask = (method: string) =>
    new Promise<Message | undefined>((resolve) => {
      const id = `issueyard-${++lastAsked}`;
      const done = (answer?: Message) => {
        clearTimeout(timer);
        asked.delete(id);
        resolve(answer);
      };
      const timer = setTimeout(done, ROOTS_WAIT_MS);
      timer.unref();
      asked.set(id, done);
      write({ jsonrpc: "2.0", id, method });
    });
  let clientHasRoots = false;
  let clientName: string | undefined;
  let rootList: string[] = [];
  let roots: Promise<void> = Promise.resolve();
  let rootsAsked = 0;
  let known: string | undefined;
  const refreshRoots = () => {
    if (!clientHasRoots || !source.setRoots) return;
    const turn = ++rootsAsked;
    roots = ask("roots/list").then((answer) => {
      // No answer, or an error, keeps the roots the bridge has.
      if (!answer || answer.error !== undefined || turn !== rootsAsked) return;
      const paths = rootPaths(answer);
      rootList = paths;
      source.setRoots?.(paths);
      const next = JSON.stringify(paths);
      // The `path` description names the roots.
      if (known !== undefined && known !== next) toolsChanged();
      known = next;
    });
  };
  const pending = new Set<Promise<unknown>>();
  const clock = io.clock ?? systemClock;
  const kept = new KeptSessions(
    (name, args, extra) => source.callTool(name, args, extra),
    () => clock.now(),
  );
  let resumed = false;
  const resumeKept = () => {
    if (resumed) return;
    resumed = true;
    const store = io.keptStore?.(clientName);
    if (store) void kept.resume(store);
  };
  const stopKeeping = clock.every(KEEPALIVE_MS, () => void kept.keepAlive());
  const lines = createInterface({
    input: io.input ?? process.stdin,
    terminal: false,
  });
  if (io.signal?.aborted) lines.close();
  io.signal?.addEventListener("abort", () => lines.close(), { once: true });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line);
    } catch {
      failure(null, -32700, "The message isn't JSON.");
      continue;
    }
    if (
      typeof parsed !== "object" ||
      parsed === null ||
      Array.isArray(parsed)
    ) {
      failure(null, -32600, "The message isn't a JSON-RPC object.");
      continue;
    }
    const message = parsed as Message;
    if (message.method === undefined) {
      // A response: to one of the bridge's requests, or else ignored, as
      // JSON-RPC answers no response. Anything else is no valid message.
      if ("result" in message || "error" in message)
        asked.get(String(message.id))?.(message);
      else failure(message.id ?? null, -32600, "The message has no method.");
      continue;
    }
    if (message.id === undefined || message.id === null) {
      if (
        message.method === "notifications/initialized" ||
        message.method === "notifications/roots/list_changed"
      )
        refreshRoots();
      continue;
    }
    const id = message.id;
    const task = (async () => {
      switch (message.method) {
        case "initialize":
          clientHasRoots = message.params?.capabilities?.roots !== undefined;
          if (typeof message.params?.clientInfo?.name === "string")
            clientName = message.params.clientInfo.name;
          resumeKept();
          return reply(id, {
            protocolVersion: message.params?.protocolVersion ?? "2025-06-18",
            capabilities: { tools: { listChanged: true } },
            serverInfo: { name: CLIENT_NAME, version: CLIENT_VERSION },
          });
        case "ping":
          return reply(id, {});
        case "tools/list":
          await roots;
          return reply(id, { tools: await source.listTools() });
        case "tools/call": {
          await roots;
          const name = message.params?.name ?? "";
          const args = message.params?.arguments ?? {};
          const origin = originOf(clientName, rootList, io.host, io.cwd);
          const result = await source.callTool(name, args, { origin });
          kept.called(name, args, result, origin);
          return reply(id, result);
        }
        default:
          return failure(id, -32601, `Unknown method ${message.method}.`);
      }
    })().catch((error: unknown) =>
      failure(
        id,
        -32603,
        error instanceof Error ? error.message : String(error),
      ),
    );
    pending.add(task);
    void task.finally(() => pending.delete(task));
  }
  stopKeeping();
  await settled(pending, io.pendingWaitMs ?? PENDING_WAIT_MS);
  source.close?.();
}

/** Waits for `pending` to settle, at most `ms`. */
async function settled(
  pending: ReadonlySet<Promise<unknown>>,
  ms: number,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(pending),
    new Promise<void>((done) => (timer = setTimeout(done, ms))),
  ]);
  clearTimeout(timer);
}

/** The time, and a repeating timer that doesn't keep the process running. */
export type Clock = {
  now(): number;
  /** Calls `run` every `ms` until the returned function stops it. */
  every(ms: number, run: () => void): () => void;
};

const systemClock: Clock = {
  now: () => Date.now(),
  every(ms, run) {
    const timer = setInterval(run, ms);
    timer.unref();
    return () => clearInterval(timer);
  },
};
