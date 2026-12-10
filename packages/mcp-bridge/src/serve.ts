/**
 * MCP over stdio: one JSON-RPC message per line. Tool calls go to a tool
 * source: the Switchboard through the agent client, which signs writes (the
 * model sees neither `iy_commit`, `iy_attachment_upload` nor the signing
 * step), or `iy_pair` until this machine is paired.
 */
import { createInterface } from "node:readline";
import {
  CLIENT_NAME,
  CLIENT_VERSION,
  type AgentClient,
  type CallContext,
  type ToolResult,
} from "../../agent-client/src/index.js";

export type ToolSource = {
  listTools(): Promise<unknown[]>;
  callTool(name: string, args: Record<string, unknown>): Promise<ToolResult>;
  /** Receives the function that tells the client the tool list changed. */
  watch?(changed: () => void): void;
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
    callTool: (name, args) => client.callTool(name, args, context),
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
  };
};

export async function serveStdio(
  source: ToolSource,
  io: { input?: NodeJS.ReadableStream; output?: NodeJS.WritableStream } = {},
): Promise<void> {
  const output = io.output ?? process.stdout;
  const write = (message: unknown) =>
    output.write(`${JSON.stringify(message)}\n`);
  const reply = (id: Message["id"], result: unknown) =>
    write({ jsonrpc: "2.0", id, result });
  const failure = (id: Message["id"], code: number, message: string) =>
    write({ jsonrpc: "2.0", id, error: { code, message } });
  source.watch?.(() =>
    write({ jsonrpc: "2.0", method: "notifications/tools/list_changed" }),
  );
  const pending = new Set<Promise<unknown>>();
  const lines = createInterface({
    input: io.input ?? process.stdin,
    terminal: false,
  });
  for await (const line of lines) {
    if (!line.trim()) continue;
    let message: Message;
    try {
      message = JSON.parse(line) as Message;
    } catch {
      failure(null, -32700, "The message isn't JSON.");
      continue;
    }
    if (message.id === undefined || message.id === null) continue;
    const id = message.id;
    const task = (async () => {
      switch (message.method) {
        case "initialize":
          return reply(id, {
            protocolVersion: message.params?.protocolVersion ?? "2025-06-18",
            capabilities: { tools: { listChanged: true } },
            serverInfo: { name: CLIENT_NAME, version: CLIENT_VERSION },
          });
        case "ping":
          return reply(id, {});
        case "tools/list":
          return reply(id, { tools: await source.listTools() });
        case "tools/call":
          return reply(
            id,
            await source.callTool(
              message.params?.name ?? "",
              message.params?.arguments ?? {},
            ),
          );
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
  await Promise.all(pending);
  source.close?.();
}
