import { describe, expect, it } from "vitest";
import {
  APP_LINK_TOOLS,
  TOOLS,
  V1_AGENT_ROW_ID,
  AGENT_SESSIONS_KEPT,
  applySetAgent,
  holdsSessions,
  isSessionCwd,
  isSessionId,
  isSessionUrl,
  latestWorking,
  normalizeTool,
  openTarget,
  sameHost,
  sessionAt,
  sessionLinkKind,
  sessionsOf,
  shortSessionId,
  toolOf,
  workingSessions,
  type AgentSessionRow,
} from "./index.js";

const AT = "2026-12-14T10:00:00.000Z";

const row = (overrides: Partial<AgentSessionRow> = {}): AgentSessionRow => ({
  id: "row-1",
  agentId: "agent-1",
  sessionId: null,
  state: "WORKING",
  note: null,
  tool: null,
  host: null,
  cwd: null,
  url: null,
  startedAt: AT,
  updatedAt: AT,
  finishedAt: null,
  ...overrides,
});

describe("normalizeTool", () => {
  it.each([
    ["claude-code", "claude-code"],
    ["claude", "claude-code"],
    ["Claude Code", "claude-code"],
    [" claude_code ", "claude-code"],
    ["codex", "codex"],
    ["codex-mcp-client", "codex"],
    ["codex_cli_rs", "codex"],
    ["Codex", "codex"],
    ["cursor", "cursor"],
    ["cursor-vscode", "cursor"],
    ["vetra-code", "vetra-code"],
    ["vetra code", "vetra-code"],
    ["Vetra", "vetra-code"],
    ["t3-code", "t3-code"],
    ["t3code", "t3-code"],
    ["T3 Code", "t3-code"],
  ])("%j is %j", (name, key) => {
    expect(normalizeTool(name)).toBe(key);
  });

  it("keeps an unknown name trimmed to 40 characters", () => {
    expect(normalizeTool("  Zed Agent ")).toBe("Zed Agent");
    expect(normalizeTool("x".repeat(60))).toBe("x".repeat(40));
    expect(normalizeTool("bad\u0000name")).toBe("badname");
  });

  it("is null for nothing", () => {
    expect(normalizeTool(undefined)).toBeNull();
    expect(normalizeTool(null)).toBeNull();
    expect(normalizeTool("   ")).toBeNull();
    expect(normalizeTool(42 as unknown as string)).toBeNull();
  });
});

describe("TOOLS", () => {
  it("names every tool, and only Claude Code and Codex resume", () => {
    expect(
      Object.entries(TOOLS).map(([key, tool]) => [key, tool.name]),
    ).toEqual([
      ["claude-code", "Claude Code"],
      ["codex", "Codex"],
      ["cursor", "Cursor"],
      ["vetra-code", "Vetra Code"],
      ["t3-code", "T3 Code"],
    ]);
    expect(
      Object.entries(TOOLS)
        .filter(([, tool]) => tool.resume)
        .map(([key]) => key),
    ).toEqual(["claude-code", "codex"]);
    expect(toolOf("codex")?.name).toBe("Codex");
    expect(toolOf("Zed")).toBeUndefined();
    expect(toolOf(null)).toBeUndefined();
  });
});

describe("validation", () => {
  it("accepts session ids of 1 to 128 safe characters", () => {
    expect(isSessionId("a")).toBe(true);
    expect(isSessionId("0f3c-91.ab_C")).toBe(true);
    expect(isSessionId("a".repeat(128))).toBe(true);
    expect(isSessionId("a".repeat(129))).toBe(false);
    expect(isSessionId("-starts-with-dash")).toBe(false);
    expect(isSessionId("has space")).toBe(false);
    expect(isSessionId("a;rm -rf /")).toBe(false);
    expect(isSessionId("")).toBe(false);
    expect(isSessionId(null)).toBe(false);
  });

  it("accepts https links for any tool, up to 2,048 characters", () => {
    expect(sessionLinkKind("https://example.com/x", "codex")).toBe("web");
    expect(sessionLinkKind("https://example.com", null)).toBe("web");
    // Lowercase schemes only, as the URL parser writes them and Rust checks.
    expect(sessionLinkKind("HTTPS://example.com/x", "codex")).toBeNull();
    expect(sessionLinkKind("https://user@example.com:8443/x", null)).toBe(
      "web",
    );
    expect(isSessionUrl(`https://example.com/${"a".repeat(2028)}`, null)).toBe(
      true,
    );
    for (const url of [
      `https://example.com/${"a".repeat(2029)}`,
      "https:example.com",
      "https:///x",
      "https://user@/x",
      "https://:443/x",
      "https://?x",
      "https://example.com/a b",
      "https://example.com/\nx",
      "https://example.com/\u0085",
      "https://example.com/\u00a0",
      "http://example.com",
      "file:///etc/passwd",
      "javascript:alert(1)",
      "not a url",
      "",
    ])
      expect(isSessionUrl(url, "codex"), url).toBe(false);
    expect(isSessionUrl(undefined, null)).toBe(false);
    expect(isSessionUrl(42, null)).toBe(false);
  });

  it("accepts a thread link only for the tool of its scheme", () => {
    expect(APP_LINK_TOOLS).toEqual({
      vetra: "vetra-code",
      "vetra-dev": "vetra-code",
      t3code: "t3-code",
      "t3code-dev": "t3-code",
    });
    expect(
      sessionLinkKind("vetra://threads/env-1/thread_2", "vetra-code"),
    ).toBe("app");
    expect(isSessionUrl("vetra-dev://threads/e/t/", "vetra-code")).toBe(true);
    expect(isSessionUrl("t3code://threads/a.b/c~d", "t3-code")).toBe(true);
    expect(isSessionUrl("t3code-dev://threads/a/b", "t3-code")).toBe(true);
    expect(isSessionUrl("VETRA://threads/e/t", "vetra-code")).toBe(false);
    for (const [url, tool] of [
      ["vetra://threads/e/t", "t3-code"],
      ["vetra://threads/e/t", "claude-code"],
      ["vetra://threads/e/t", null],
      ["t3code://threads/a/b", "vetra-code"],
      ["t3code://threads/a", "t3-code"],
      ["t3code://threads/a/b/c", "t3-code"],
      ["t3code://threads//b", "t3-code"],
      ["t3code://threads/a/b?x=1", "t3-code"],
      ["t3code://threads/a/b#x", "t3-code"],
      ["t3code://threads/a%20/b", "t3-code"],
      ["t3code://Threads/a/b", "t3-code"],
      ["t3code:threads/a/b", "t3-code"],
      ["cursor://open", "cursor"],
      ["vscode://x", "cursor"],
    ] as const)
      expect(isSessionUrl(url, tool), `${url} ${tool}`).toBe(false);
  });

  it("accepts absolute and home folders without control characters", () => {
    expect(isSessionCwd("/Users/alice/work")).toBe(true);
    expect(isSessionCwd("~/work")).toBe(true);
    expect(isSessionCwd("C:\\work")).toBe(true);
    expect(isSessionCwd("work")).toBe(false);
    expect(isSessionCwd("~work")).toBe(false);
    expect(isSessionCwd("/a\nb")).toBe(false);
    expect(isSessionCwd(`/${"a".repeat(1024)}`)).toBe(false);
    expect(isSessionCwd("")).toBe(false);
    expect(isSessionCwd(null)).toBe(false);
  });

  it("refuses folders on a network share", () => {
    expect(isSessionCwd("//server/share")).toBe(false);
    expect(isSessionCwd("\\\\server\\share")).toBe(false);
    expect(isSessionCwd("/net/server/home")).toBe(false);
    expect(isSessionCwd("\\\\?\\C:\\x")).toBe(false);
    expect(isSessionCwd("~//server/share")).toBe(false);
    expect(isSessionCwd("~/\\server")).toBe(false);
    expect(isSessionCwd("/network/x")).toBe(true);
  });
});

describe("openTarget", () => {
  it("prefers a link that fits the tool", () => {
    expect(
      openTarget({
        tool: "vetra-code",
        sessionId: "abc",
        cwd: "/w",
        url: "vetra://threads/e/t",
      }),
    ).toEqual({ kind: "url", url: "vetra://threads/e/t" });
    expect(
      openTarget({
        tool: "claude-code",
        sessionId: "abc",
        cwd: "/w",
        url: "https://claude.ai/code/abc",
      }),
    ).toEqual({ kind: "url", url: "https://claude.ai/code/abc" });
  });

  it("falls back to the resume command when the link doesn't fit the tool", () => {
    expect(
      openTarget({
        tool: "claude-code",
        sessionId: "abc",
        cwd: "/w",
        url: "vetra://threads/e/t",
      }),
    ).toMatchObject({ kind: "command", display: "claude --resume abc" });
    expect(
      openTarget({ tool: "t3-code", url: "vetra://threads/e/t" }),
    ).toBeNull();
  });

  // AC 10-70
  it("builds the resume command of Claude Code and Codex from the table", () => {
    expect(
      openTarget({ tool: "claude-code", sessionId: "abc-1", cwd: "/w" }),
    ).toEqual({
      kind: "command",
      program: "claude",
      args: ["--resume", "abc-1"],
      display: "claude --resume abc-1",
      cwd: "/w",
    });
    expect(
      openTarget({
        tool: "codex",
        sessionId: "019a",
        cwd: "~/w",
        url: "http://not-allowed",
      }),
    ).toEqual({
      kind: "command",
      program: "codex",
      args: ["resume", "019a"],
      display: "codex resume 019a",
      cwd: "~/w",
    });
  });

  it("is null without a way to reopen the session", () => {
    expect(
      openTarget({ tool: "cursor", sessionId: "a", cwd: "/w" }),
    ).toBeNull();
    expect(openTarget({ tool: "claude-code", cwd: "/w" })).toBeNull();
    expect(
      openTarget({ tool: "claude-code", sessionId: "a b", cwd: "/w" }),
    ).toBeNull();
    expect(
      openTarget({ tool: "claude-code", sessionId: "a", cwd: "relative" }),
    ).toBeNull();
    expect(
      openTarget({ tool: "claude --dangerous", sessionId: "a", cwd: "/w" }),
    ).toBeNull();
    expect(openTarget({})).toBeNull();
  });
});

describe("sameHost", () => {
  it("compares the first DNS label without case", () => {
    expect(sameHost("Alice-MacBook.local", "alice-macbook")).toBe(true);
    expect(sameHost("alice", "ALICE")).toBe(true);
    expect(sameHost(" alice.lan ", "Alice.local")).toBe(true);
    expect(sameHost("alice", "bob")).toBe(false);
    expect(sameHost("alice.example.com", "bob.example.com")).toBe(false);
  });

  it("never matches a missing name", () => {
    expect(sameHost(null, null)).toBe(false);
    expect(sameHost("", "")).toBe(false);
    expect(sameHost("alice", undefined)).toBe(false);
    expect(sameHost(".lan", ".lan")).toBe(false);
    expect(sameHost(" ", " ")).toBe(false);
  });
});

describe("sessions of either issue version", () => {
  it("reads v2 rows as they are", () => {
    const agents = [
      row({ id: "a", state: "FINISHED", finishedAt: AT }),
      row({ id: "b" }),
      row({ id: "c" }),
    ];
    expect(holdsSessions({ agents })).toBe(true);
    expect(sessionsOf({ agents })).toBe(agents);
    expect(workingSessions({ agents }, AT).map((s) => s.id)).toEqual([
      "b",
      "c",
    ]);
    expect(latestWorking({ agents }, AT)?.id).toBe("b");
    expect(latestWorking({ agents: [] }, AT)).toBeNull();
  });

  it("takes the live session updated last as the issue's agent", () => {
    const minutes = (n: number) =>
      new Date(Date.parse(AT) + n * 60_000).toISOString();
    // A crashed at AT; B reported 20 minutes later.
    const agents = [
      row({ id: "a", agentId: "agent-a" }),
      row({ id: "b", agentId: "agent-b", updatedAt: minutes(20) }),
    ];
    expect(latestWorking({ agents }, minutes(20))?.id).toBe("b");
    expect(latestWorking({ agents }, minutes(35))?.id).toBe("b");
    expect(latestWorking({ agents }, minutes(51))).toBeNull();
  });

  // AC 10-73
  it("reads a session with no report for more than 30 minutes as silent, not finished", () => {
    const working = row({ updatedAt: AT });
    const minutes = (n: number) =>
      new Date(Date.parse(AT) + n * 60_000).toISOString();
    expect(sessionAt(working, minutes(30))).toBe(working);
    expect(sessionAt(working, new Date(minutes(31)))).toEqual({
      ...working,
      state: "SILENT",
    });
    const finished = row({ state: "FINISHED", finishedAt: AT });
    expect(sessionAt(finished, minutes(600))).toBe(finished);
    const v1 = { agent: { agentId: "agent-1", since: AT } };
    expect(latestWorking(v1, minutes(30))?.agentId).toBe("agent-1");
    expect(latestWorking(v1, minutes(31))).toBeNull();
    // The stored session doesn't change.
    expect(working.state).toBe("WORKING");
  });

  it("reads a v1 agent as one working session", () => {
    expect(holdsSessions({ agent: null })).toBe(false);
    expect(sessionsOf({ agent: null })).toEqual([]);
    expect(
      sessionsOf({ agent: { agentId: "agent-1", since: AT, note: "on it" } }),
    ).toEqual([row({ id: V1_AGENT_ROW_ID, note: "on it" })]);
  });

  it("shortens a session id to 8 characters", () => {
    expect(shortSessionId("0123456789abcdef")).toBe("01234567");
    expect(shortSessionId(null)).toBeNull();
  });
});

describe("applySetAgent", () => {
  const input = { id: "new", agentId: "agent-1", sessionId: "s1", at: AT };
  const later = "2026-12-14T11:00:00.000Z";

  it("says whether the call started, updated or finished its session", () => {
    const agents: AgentSessionRow[] = [];
    expect(applySetAgent(agents, input)).toMatchObject({ change: "started" });
    expect(
      applySetAgent(agents, { ...input, id: "x", at: later }),
    ).toMatchObject({ change: "working", row: { id: "new" } });
    expect(
      applySetAgent(agents, { ...input, state: "FINISHED", at: later }),
    ).toMatchObject({ change: "finished" });
    expect(
      applySetAgent(agents, { ...input, state: "FINISHED", at: later }),
    ).toEqual({ agents, row: null, change: null });
    expect(applySetAgent(agents, { ...input, at: later })).toMatchObject({
      change: "started",
      row: { startedAt: later },
    });
  });

  it("resumes a session that read silent, and stores no finish for another", () => {
    const quiet = "2026-12-14T08:00:00.000Z";
    const agents = [
      row({ id: "mine", sessionId: "s1", startedAt: quiet, updatedAt: quiet }),
      row({ id: "other", agentId: "agent-2", updatedAt: quiet }),
    ];
    expect(applySetAgent(agents, { ...input, note: "back" })).toMatchObject({
      change: "working",
      row: { id: "mine", startedAt: quiet, updatedAt: AT, note: "back" },
    });
    expect(agents[1]).toEqual(
      row({ id: "other", agentId: "agent-2", updatedAt: quiet }),
    );
  });

  it("finishes a session that went without a report when it says it finished", () => {
    const quiet = "2026-12-14T08:00:00.000Z";
    const agents = [row({ sessionId: "s1", updatedAt: quiet })];
    expect(
      applySetAgent(agents, { ...input, state: "FINISHED", note: "done" }),
    ).toMatchObject({
      change: "finished",
      row: { state: "FINISHED", finishedAt: AT, note: "done" },
    });
  });

  it("gives a session id to the agent's session without one that is stored working, however old", () => {
    const live = [row({ updatedAt: "2026-12-14T09:45:00.000Z" })];
    expect(applySetAgent(live, input)).toMatchObject({
      change: "working",
      row: { id: "row-1", sessionId: "s1" },
    });
    const quiet = [row({ updatedAt: "2026-12-13T09:00:00.000Z" })];
    expect(applySetAgent(quiet, input)).toMatchObject({
      change: "working",
      row: { id: "row-1", sessionId: "s1", updatedAt: AT },
    });
    const finished = [row({ state: "FINISHED", finishedAt: AT })];
    expect(applySetAgent(finished, input)).toMatchObject({
      change: "started",
      row: { id: "new", sessionId: "s1" },
    });
    expect(finished[0].sessionId).toBeNull();
  });

  it("drops the oldest finished session past the cap, comparing times, not text", () => {
    const agents = Array.from({ length: AGENT_SESSIONS_KEPT }, (_, n) =>
      row({
        id: `f${n}`,
        sessionId: `f${n}`,
        state: "FINISHED",
        // f0 finished half a second after f1, written with milliseconds.
        finishedAt:
          n === 0
            ? "2026-12-14T09:00:00.500Z"
            : `2026-12-14T09:00:0${Math.min(n - 1, 9)}Z`,
      }),
    );
    const result = applySetAgent(agents, input);
    if ("duplicateId" in result) throw new Error("duplicate");
    expect(result.agents.map((entry) => entry.id)).not.toContain("f1");
    expect(result.agents.map((entry) => entry.id)).toContain("f0");
  });

  it("answers duplicateId and changes nothing when a new row's id is taken", () => {
    const stale = row({ id: "taken", sessionId: "s0" });
    const agents = [stale];
    expect(
      applySetAgent(agents, {
        ...input,
        id: "taken",
        at: "2026-12-16T10:00:00.000Z",
      }),
    ).toEqual({ duplicateId: true });
    expect(agents).toEqual([row({ id: "taken", sessionId: "s0" })]);
  });
});
