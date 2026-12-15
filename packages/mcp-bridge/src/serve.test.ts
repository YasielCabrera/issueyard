import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import type { CallOrigin } from "../../agent-client/src/index.js";
import { conversationOf, keptStore, type KeptStore } from "./kept-store.js";
import { originOf, serveStdio, type ToolSource } from "./serve.js";

type Message = {
  id?: string | number;
  method?: string;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
};

/** A client on in-memory stdio, with the roots it declares. */
function session(
  source: ToolSource,
  place: Omit<
    NonNullable<Parameters<typeof serveStdio>[1]>,
    "input" | "output"
  > = {},
) {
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
  const served = serveStdio(source, { input, output, ...place });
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

describe("serveStdio and where the agent runs (10 Agent sessions)", () => {
  function originSource() {
    const origins: (CallOrigin | undefined)[] = [];
    const source: ToolSource = {
      listTools: () => Promise.resolve([]),
      callTool: (_name, _args, extra) => {
        origins.push(extra?.origin);
        return Promise.resolve({ content: [] });
      },
      setRoots: () => undefined,
    };
    return { source, origins };
  }

  // AC 10-67
  it("sends the client's name, the computer and the first root with every call", async () => {
    const { source, origins } = originSource();
    const client = session(source, { host: "alice-mac", cwd: "/bridge" });
    client.send({
      id: 1,
      method: "initialize",
      params: {
        capabilities: { roots: {} },
        clientInfo: { name: "claude-code", version: "2.1.0" },
      },
    });
    client.send({ method: "notifications/initialized" });
    const ask = await client.next((message) => message.method === "roots/list");
    client.send({
      id: ask.id,
      result: {
        roots: [{ uri: "file:///work/app" }, { uri: "file:///work/other" }],
      },
    });
    client.send({ id: 2, method: "tools/call", params: { name: "x" } });
    await client.next((message) => message.id === 2);
    client.end();
    await client.served;
    expect(origins).toEqual([
      { client: "claude-code", host: "alice-mac", cwd: "/work/app" },
    ]);
  });

  it("falls back to the bridge's folder without roots or a client name", async () => {
    const { source, origins } = originSource();
    const client = session(source, { host: "alice-mac", cwd: "/bridge" });
    client.send({ id: 1, method: "initialize", params: { capabilities: {} } });
    client.send({ id: 2, method: "tools/call", params: { name: "x" } });
    await client.next((message) => message.id === 2);
    client.end();
    await client.served;
    expect(origins).toEqual([{ host: "alice-mac", cwd: "/bridge" }]);
  });

  it("reads this computer's name and folder by default", () => {
    expect(originOf("codex", [])).toMatchObject({
      client: "codex",
      cwd: process.cwd(),
    });
    expect(typeof originOf(undefined, ["/r"]).host).toBe("string");
    expect(originOf(undefined, ["/r"], "").cwd).toBe("/r");
  });
});

describe("serveStdio and the sessions its agent works in (10 Agent sessions)", () => {
  type Sent = {
    name: string;
    args: Record<string, unknown>;
    keepalive: boolean;
  };
  const ORIGIN = { client: "claude-code", host: "alice-mac", cwd: "/w" };

  /** A source that records each call; `answer` gives a keepalive's error code, `issueId` an issue's document id. */
  function keptSource(
    answer: (args: Record<string, unknown>) => string | null,
    issueId?: (issue: string) => string | undefined,
  ) {
    const sent: Sent[] = [];
    const source: ToolSource = {
      listTools: () => Promise.resolve([]),
      callTool: (name, args, extra) => {
        sent.push({ name, args, keepalive: extra?.keepalive === true });
        const code = extra?.keepalive ? answer(args) : null;
        return Promise.resolve(
          code
            ? { content: [], structuredContent: { code }, isError: true }
            : {
                content: [],
                ...(issueId && typeof args.issue === "string"
                  ? {
                      structuredContent: { issue: { id: issueId(args.issue) } },
                    }
                  : {}),
              },
        );
      },
    };
    return { source, sent };
  }

  /** A clock the test moves; each move runs the keepalive timer once. */
  function testClock() {
    let at = Date.parse("2026-12-15T19:11:47Z");
    let tick: (() => void) | undefined;
    return {
      clock: {
        now: () => at,
        every: (_ms: number, run: () => void) => {
          tick = run;
          return () => (tick = undefined);
        },
      },
      async advance(minutes: number) {
        at += minutes * 60_000;
        tick?.();
        await new Promise((done) => setImmediate(done));
      },
    };
  }

  function start(
    answer: (args: Record<string, unknown>) => string | null,
    options: {
      time?: ReturnType<typeof testClock>;
      keptStore?: () => KeptStore | undefined;
      issueId?: (issue: string) => string | undefined;
    } = {},
  ) {
    const { source, sent } = keptSource(answer, options.issueId);
    const time = options.time ?? testClock();
    const client = session(source, {
      keptStore: options.keptStore,
      host: ORIGIN.host,
      cwd: ORIGIN.cwd,
      clock: time.clock,
    });
    client.send({
      id: 0,
      method: "initialize",
      params: { capabilities: {}, clientInfo: { name: "claude-code" } },
    });
    let id = 0;
    const call = async (name: string, args: Record<string, unknown>) => {
      const mine = ++id;
      client.send({
        id: mine,
        method: "tools/call",
        params: { name, arguments: args },
      });
      await client.next((message) => message.id === mine);
    };
    const keepalives = () => sent.filter((entry) => entry.keepalive);
    return { client, sent, time, call, keepalives };
  }

  // AC 10-75
  it("keeps each reported session live every 5 minutes until the agent finishes it", async () => {
    const { client, time, call, keepalives } = start(() => null);
    await call("iy_issue_set_agent", {
      issue: "IY-1",
      working: true,
      session: { id: "s-1", tool: "vetra-code" },
    });
    await call("iy_issue_set_agent", {
      issue: "IY-2",
      workspace: "acme",
      working: true,
    });
    await time.advance(5);
    expect(keepalives().map((entry) => entry.args)).toEqual([
      {
        issue: "IY-1",
        session: { id: "s-1", tool: "vetra-code" },
        working: true,
      },
      { issue: "IY-2", workspace: "acme", working: true },
    ]);
    await call("iy_issue_set_agent", {
      issue: "IY-1",
      working: false,
      session: { id: "s-1" },
    });
    await time.advance(5);
    expect(
      keepalives()
        .slice(2)
        .map((entry) => entry.args.issue),
    ).toEqual(["IY-2"]);
    client.end();
    await client.served;
  });

  it("stops keeping a session the server says isn't working, but not after an outage", async () => {
    const { client, time, call, keepalives } = start((args) =>
      args.issue === "IY-1" ? "not_found" : "unavailable",
    );
    await call("iy_issue_set_agent", { issue: "IY-1", working: true });
    await call("iy_issue_set_agent", { issue: "IY-2", working: true });
    await time.advance(5);
    await time.advance(5);
    expect(keepalives().map((entry) => entry.args.issue)).toEqual([
      "IY-1",
      "IY-2",
      "IY-2",
    ]);
    client.end();
    await client.served;
  });

  // AC 10-75
  it("stops keeping a session after 8 hours without a call of the agent's own on its issue", async () => {
    const { client, time, call, keepalives } = start(() => null);
    const sent = (issue: string) =>
      keepalives().filter((entry) => entry.args.issue === issue).length;
    await call("iy_issue_set_agent", {
      issue: "IY-1",
      working: true,
      session: { id: "s-1" },
    });
    await call("iy_issue_set_agent", { issue: "IY-2", working: true });
    for (let tick = 1; tick <= 96; tick++) {
      // The agent works on IY-2; on IY-1 it only finishes another session.
      await call("iy_issue_get", { issue: "iy-2" });
      if (tick === 48)
        await call("iy_issue_set_agent", {
          issue: "IY-1",
          working: false,
          session: { id: "s-9" },
        });
      await time.advance(5);
    }
    // IY-1's ticks before 8 hours send; the one at 8 hours finds it idle.
    expect(sent("IY-1")).toBe(95);
    expect(sent("IY-2")).toBe(96);
    // Only a report of the agent's own brings it back.
    await call("iy_issue_get", { issue: "IY-1" });
    await time.advance(5);
    expect(sent("IY-1")).toBe(95);
    client.end();
    await client.served;
  });

  it("takes an issue's key in any case and its id for the same issue", async () => {
    const { client, time, call, keepalives } = start(() => null, {
      issueId: (issue) => (/^(iy-1|doc-1)$/i.test(issue) ? "doc-1" : issue),
    });
    await call("iy_issue_set_agent", { issue: "IY-1", working: true });
    await call("iy_issue_set_agent", { issue: "iy-1", working: true });
    await time.advance(5);
    expect(keepalives().map((entry) => entry.args)).toEqual([
      { issue: "doc-1", working: true },
    ]);
    await call("iy_issue_set_agent", { issue: "doc-1", working: false });
    await time.advance(5);
    expect(keepalives()).toHaveLength(1);
    client.end();
    await client.served;
  });

  // AC 10-75
  it("counts a call that names the issue by its id, though the answer names no issue", async () => {
    const { client, time, call, keepalives } = start(() => null, {
      issueId: (issue) => (issue === "IY-1" ? "doc-1" : undefined),
    });
    await call("iy_issue_set_agent", { issue: "IY-1", working: true });
    await time.advance(5 * 60);
    await call("iy_plan_list", { issue: "doc-1" });
    await time.advance(5 * 60);
    expect(keepalives()).toHaveLength(2);
    client.end();
    await client.served;
  });

  // AC 10-75
  it("keeps a session whose keepalive lost a race with another write", async () => {
    let lost = 0;
    const { client, time, call, keepalives } = start(() =>
      lost++ < 2 ? "prepare_expired" : null,
    );
    await call("iy_issue_set_agent", { issue: "IY-1", working: true });
    for (let tick = 0; tick < 3; tick++) await time.advance(5);
    expect(keepalives()).toHaveLength(3);
    client.end();
    await client.served;
  });

  it("keeps no session whose report failed", async () => {
    const { source, sent } = keptSource(() => null);
    const failing: ToolSource = {
      ...source,
      callTool: async (name, args, extra) => ({
        ...(await source.callTool(name, args, extra)),
        isError: true,
      }),
    };
    const client = session(failing);
    client.send({
      id: 1,
      method: "tools/call",
      params: {
        name: "iy_issue_set_agent",
        arguments: { issue: "IY-1", working: true },
      },
    });
    await client.next((message) => message.id === 1);
    client.end();
    await client.served;
    expect(sent).toHaveLength(1);
  });

  // AC 10-75
  it("finishes nothing when the client closes or a signal stops it", async () => {
    for (const how of ["close", "signal"]) {
      const { source, sent } = keptSource(() => null);
      const stop = new AbortController();
      const client = session(source, { signal: stop.signal });
      client.send({
        id: 1,
        method: "tools/call",
        params: {
          name: "iy_issue_set_agent",
          arguments: { issue: "IY-1", working: true },
        },
      });
      await client.next((message) => message.id === 1);
      if (how === "close") client.end();
      else stop.abort();
      await client.served;
      expect(sent).toHaveLength(1);
    }
  });

  // AC 10-75
  it("waits only so long for a running call when it closes", async () => {
    const { source } = keptSource(() => null);
    const hanging: ToolSource = {
      ...source,
      callTool: () => new Promise(() => undefined),
    };
    for (const how of ["close", "signal"]) {
      const stop = new AbortController();
      const client = session(hanging, {
        signal: stop.signal,
        pendingWaitMs: 50,
      });
      client.send({
        id: 1,
        method: "tools/call",
        params: { name: "iy_issue_get", arguments: { issue: "IY-1" } },
      });
      if (how === "close") client.end();
      else stop.abort();
      await client.served;
    }
  });

  describe("across restarts", () => {
    const dirs: string[] = [];
    const folder = () => {
      const dir = mkdtempSync(join(tmpdir(), "iy-kept-"));
      dirs.push(dir);
      return dir;
    };
    afterAll(() => {
      for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
    });
    const conversation = (
      env: NodeJS.ProcessEnv,
      client = "claude-code",
      workspace = "acme",
    ) =>
      conversationOf({ env, client, serverUrl: "http://127.0.0.1", workspace });
    const THREAD = { VETRA_THREAD_ID: "t-1", CLAUDE_CODE_SESSION_ID: "c-1" };
    const storeIn = (configDir: string, name: string | null) => () =>
      name === null ? undefined : keptStore({ configDir }, name);
    const working = {
      issue: "IY-245",
      workspace: "powerhouse",
      working: true,
      note: "Wave 2",
      session: { id: "s-1" },
    };
    const settle = () => new Promise((done) => setImmediate(done));

    // AC 10-77
    it("goes on with the conversation's sessions at once, though the bridge before was killed", async () => {
      const configDir = folder();
      const keptStore = storeIn(configDir, conversation(THREAD));
      const time = testClock();
      // Never closed: SIGKILL ends it without a word.
      const killed = start(() => null, { time, keptStore });
      await killed.call("iy_issue_set_agent", working);
      await time.advance(7);
      const next = start(() => null, { time, keptStore });
      await next.client.next((message) => message.id === 0);
      await settle();
      const { note: _, ...args } = working;
      expect(next.keepalives().map((entry) => entry.args)).toEqual([args]);
      // Hours later and restarted again, it still goes on.
      for (let tick = 0; tick < 80; tick++) await time.advance(5);
      expect(next.keepalives()).toHaveLength(81);
      // The agent's finish ends it for every bridge to come.
      await next.call("iy_issue_set_agent", { ...working, working: false });
      const last = start(() => null, { time, keptStore });
      await last.client.next((message) => message.id === 0);
      await settle();
      expect(last.keepalives()).toEqual([]);
      expect(readdirSync(join(configDir, "sessions"))).toEqual([]);
    });

    // AC 10-77
    it("leaves the sessions of other conversations alone", async () => {
      const configDir = folder();
      const time = testClock();
      const own = start(() => null, {
        time,
        keptStore: storeIn(configDir, conversation(THREAD)),
      });
      await own.call("iy_issue_set_agent", working);
      for (const other of [
        conversation({ ...THREAD, VETRA_THREAD_ID: "t-2" }),
        // An agent started in this agent's shell inherits the thread id.
        conversation({ ...THREAD, CLAUDE_CODE_SESSION_ID: "c-2" }),
        conversation(THREAD, "codex"),
        conversation(THREAD, "claude-code", "powerhouse"),
        conversation({}),
      ]) {
        const next = start(() => null, {
          time,
          keptStore: storeIn(configDir, other),
        });
        await next.client.next((message) => message.id === 0);
        await settle();
        expect(next.keepalives()).toEqual([]);
      }
      expect(conversation({})).toBeNull();
      expect(readdirSync(join(configDir, "sessions"))).toHaveLength(1);
    });

    // AC 10-77
    it("counts the 8 hours across restarts, and drops what it can't read", async () => {
      const configDir = folder();
      const keptStore = storeIn(configDir, conversation(THREAD));
      const time = testClock();
      const first = start(() => null, { time, keptStore });
      await first.call("iy_issue_set_agent", working);
      writeFileSync(join(configDir, "sessions", "broken.json"), "{");
      await time.advance(7 * 60);
      const second = start(() => null, { time, keptStore });
      await second.client.next((message) => message.id === 0);
      await settle();
      expect(second.keepalives()).toHaveLength(1);
      expect(readdirSync(join(configDir, "sessions"))).toHaveLength(1);
      await time.advance(61);
      const third = start(() => null, { time, keptStore });
      await third.client.next((message) => message.id === 0);
      await settle();
      expect(third.keepalives()).toEqual([]);
      expect(readdirSync(join(configDir, "sessions"))).toEqual([]);
    });

    it("leaves the file of an idle bridge's session to the conversation's other bridge", async () => {
      const configDir = folder();
      const keptStore = storeIn(configDir, conversation(THREAD));
      const time = testClock();
      const idleTime = testClock();
      const idle = start(() => null, { time: idleTime, keptStore });
      await idle.call("iy_issue_set_agent", working);
      const used = start(() => null, { time, keptStore });
      await used.client.next((message) => message.id === 0);
      await time.advance(5 * 60);
      await used.call("iy_issue_get", { issue: working.issue });
      await time.advance(4 * 60);
      await idleTime.advance(9 * 60);
      expect(idle.keepalives()).toEqual([]);
      const next = start(() => null, { time, keptStore });
      await next.client.next((message) => message.id === 0);
      await settle();
      expect(next.keepalives()).toHaveLength(1);
    });

    it("forgets a stored session the server says isn't working, and works where it can't write", async () => {
      const configDir = folder();
      const time = testClock();
      const keptStore = storeIn(configDir, conversation(THREAD));
      const first = start(() => null, { time, keptStore });
      await first.call("iy_issue_set_agent", working);
      const second = start(() => "not_found", { time, keptStore });
      await second.client.next((message) => message.id === 0);
      await settle();
      expect(second.keepalives()).toHaveLength(1);
      expect(readdirSync(join(configDir, "sessions"))).toEqual([]);

      const file = join(folder(), "a-file");
      writeFileSync(file, "");
      const blocked = start(() => null, {
        time,
        keptStore: storeIn(file, conversation(THREAD)),
      });
      await blocked.call("iy_issue_set_agent", working);
      await time.advance(5);
      expect(blocked.keepalives()).toHaveLength(1);
    });
  });
});
