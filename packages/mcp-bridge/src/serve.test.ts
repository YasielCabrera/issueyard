import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import { serveStdio, type ToolSource } from "./serve.js";

type Message = {
  id?: string | number;
  method?: string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
};

/** A client on in-memory stdio, with the roots it declares. */
function session(source: ToolSource) {
  const input = new PassThrough();
  const output = new PassThrough();
  const received: Message[] = [];
  const waiters = new Set<() => void>();
  let buffer = "";
  output.on("data", (chunk: Buffer) => {
    buffer += chunk.toString();
    const lines = buffer.split("\n");
    buffer = lines.pop() ?? "";
    for (const line of lines) received.push(JSON.parse(line) as Message);
    waiters.forEach((wake) => wake());
  });
  const served = serveStdio(source, { input, output });
  const send = (message: object) =>
    input.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  const next = (match: (message: Message) => boolean, from = 0) =>
    new Promise<Message>((resolve) => {
      const check = () => {
        const found = received.slice(from).find(match);
        if (!found) return;
        waiters.delete(check);
        resolve(found);
      };
      waiters.add(check);
      check();
    });
  return { input, send, next, received, served, end: () => input.end() };
}

function rootSource() {
  const seen: string[][] = [];
  const source: ToolSource = {
    listTools: () => Promise.resolve([]),
    callTool: () =>
      Promise.resolve({
        content: [{ type: "text", text: JSON.stringify(seen.at(-1) ?? null) }],
      }),
    setRoots: (roots) => seen.push(roots),
  };
  return { source, seen };
}

describe("serveStdio and the client's roots", () => {
  // AC 10-22
  it("asks a client that declares roots, refreshes on list_changed, and takes the answers as responses", async () => {
    const { source, seen } = rootSource();
    const client = session(source);
    client.send({
      id: 1,
      method: "initialize",
      params: { capabilities: { roots: { listChanged: true } } },
    });
    await client.next((message) => message.id === 1);
    client.send({ method: "notifications/initialized" });
    const ask = await client.next((message) => message.method === "roots/list");
    client.send({
      id: ask.id,
      result: {
        roots: [
          { uri: "file:///work/project", name: "project" },
          { uri: "https://example.com/not-a-file" },
        ],
      },
    });
    client.send({ id: 2, method: "tools/call", params: { name: "x" } });
    const call = await client.next((message) => message.id === 2);
    expect(call.result?.content).toEqual([
      { type: "text", text: JSON.stringify(["/work/project"]) },
    ]);

    const before = client.received.length;
    client.send({ method: "notifications/roots/list_changed" });
    const again = await client.next(
      (message) => message.method === "roots/list",
      before,
    );
    expect(again.id).not.toBe(ask.id);
    client.send({
      id: again.id,
      result: { roots: [{ uri: "file:///work/other" }] },
    });
    await client.next(
      (message) => message.method === "notifications/tools/list_changed",
    );
    expect(seen).toEqual([["/work/project"], ["/work/other"]]);

    client.end();
    await client.served;
    expect(client.received.filter((message) => message.error)).toEqual([]);
  });

  it("keeps its roots when the client answers roots/list with an error", async () => {
    const { source, seen } = rootSource();
    const client = session(source);
    client.send({
      id: 1,
      method: "initialize",
      params: { capabilities: { roots: {} } },
    });
    client.send({ method: "notifications/initialized" });
    const ask = await client.next((message) => message.method === "roots/list");
    client.send({ id: ask.id, result: { roots: [{ uri: "file:///work/a" }] } });
    const before = client.received.length;
    client.send({ method: "notifications/roots/list_changed" });
    const again = await client.next(
      (message) => message.method === "roots/list",
      before,
    );
    client.send({ id: again.id, error: { code: -1, message: "no roots" } });
    client.send({ id: 2, method: "tools/call", params: { name: "x" } });
    const call = await client.next((message) => message.id === 2);
    expect(call.result?.content).toEqual([
      { type: "text", text: JSON.stringify(["/work/a"]) },
    ]);
    expect(seen).toEqual([["/work/a"]]);
    client.end();
    await client.served;
  });

  describe("with a client that never answers", () => {
    afterEach(() => vi.useRealTimers());

    it("stops waiting after 5 seconds and ignores the late answer", async () => {
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const { source, seen } = rootSource();
      const client = session(source);
      client.send({
        id: 1,
        method: "initialize",
        params: { capabilities: { roots: {} } },
      });
      client.send({ method: "notifications/initialized" });
      const ask = await client.next(
        (message) => message.method === "roots/list",
      );
      client.send({ id: 2, method: "tools/call", params: { name: "x" } });
      await vi.advanceTimersByTimeAsync(5_000);
      const call = await client.next((message) => message.id === 2);
      expect(call.result?.content).toEqual([{ type: "text", text: "null" }]);
      client.send({ id: ask.id, result: { roots: [{ uri: "file:///late" }] } });
      client.send({ id: 3, method: "ping" });
      await client.next((message) => message.id === 3);
      expect(seen).toEqual([]);
      client.end();
      await client.served;
      expect(client.received.filter((message) => message.error)).toEqual([]);
    });
  });

  it("answers a message with neither a method nor a result as an invalid request, and ignores a response it didn't ask for", async () => {
    const client = session(rootSource().source);
    client.send({ id: "stray", result: {} });
    client.send({ id: 7 });
    const invalid = await client.next((message) => message.id === 7);
    expect(invalid.error?.code).toBe(-32600);
    client.end();
    await client.served;
    expect(client.received).toHaveLength(1);
  });

  it("answers a line that isn't an object as an invalid request, and keeps serving", async () => {
    const client = session(rootSource().source);
    for (const line of ["5", "null", '"x"', "[]"])
      client.input.write(`${line}\n`);
    client.send({ id: "after", method: "ping" });
    await client.next((message) => message.id === "after");
    client.end();
    await client.served;
    expect(client.received.map((message) => message.error?.code)).toEqual([
      -32600,
      -32600,
      -32600,
      -32600,
      undefined,
    ]);
  });

  it("doesn't ask a client that declares no roots", async () => {
    const { source, seen } = rootSource();
    const client = session(source);
    client.send({ id: 1, method: "initialize", params: { capabilities: {} } });
    client.send({ method: "notifications/initialized" });
    client.send({ id: 2, method: "tools/list" });
    await client.next((message) => message.id === 2);
    client.end();
    await client.served;
    expect(seen).toEqual([]);
    expect(client.received.map((message) => message.method)).not.toContain(
      "roots/list",
    );
  });
});
