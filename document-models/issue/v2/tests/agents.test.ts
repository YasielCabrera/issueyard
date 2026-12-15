import { describe, expect, it } from "vitest";
import {
  AT,
  LATER,
  expectNoOp,
  expectRejected,
} from "../../../shared/testing.js";
import { AGENT_SESSIONS_KEPT, AGENT_SESSION_MAX } from "../rules.js";
import { actions, apply, created, reducer } from "./helpers.js";

const LATEST = "2026-12-03T10:00:00.000Z";
const at = AT;
const minutes = (n: number) =>
  new Date(Date.parse(AT) + n * 60_000).toISOString();
const hours = (n: number) => minutes(n * 60);

const start = (
  id: string,
  overrides: Partial<Parameters<typeof actions.setAgent>[0]> = {},
) =>
  actions.setAgent({
    id,
    agentId: "agent-1",
    sessionId: "session-1",
    at: AT,
    ...overrides,
  });

const finish = (
  overrides: Partial<Parameters<typeof actions.setAgent>[0]> = {},
) =>
  actions.setAgent({
    id: "unused",
    agentId: "agent-1",
    sessionId: "session-1",
    state: "FINISHED",
    at: LATER,
    ...overrides,
  });

describe("Issue v2 agent sessions (05 Agent sessions)", () => {
  it("starts with no sessions", () => {
    expect(created().state.global.agents).toStrictEqual([]);
  });

  it("adds a working session with its tool, computer, folder and link", () => {
    const document = apply(
      created(),
      start("row-1", {
        note: "on it",
        tool: "vetra-code",
        host: "alice-mac",
        cwd: "/Users/alice/work",
        url: "vetra://threads/env/thread",
      }),
    );
    expect(document.state.global.agents).toStrictEqual([
      {
        id: "row-1",
        agentId: "agent-1",
        sessionId: "session-1",
        state: "WORKING",
        note: "on it",
        tool: "vetra-code",
        host: "alice-mac",
        cwd: "/Users/alice/work",
        url: "vetra://threads/env/thread",
        startedAt: AT,
        updatedAt: AT,
        finishedAt: null,
      },
    ]);
  });

  it("keeps one row per agent and session, and a second session gets its own row", () => {
    const document = apply(
      created(),
      start("row-1", { tool: "claude-code", host: "alice-mac", note: "a" }),
      start("row-2", { at: LATER, note: "b" }),
      start("row-3", { sessionId: "session-2", at: LATER }),
      start("row-4", { agentId: "agent-2", at: LATER }),
      start("row-5", { sessionId: null, at: LATER }),
      start("row-6", { sessionId: undefined, at: LATEST }),
    );
    const agents = document.state.global.agents;
    expect(agents.map((row) => [row.id, row.agentId, row.sessionId])).toEqual([
      ["row-1", "agent-1", "session-1"],
      ["row-3", "agent-1", "session-2"],
      ["row-4", "agent-2", "session-1"],
      ["row-5", "agent-1", null],
    ]);
    // The repeat keeps startedAt and the metadata it didn't send.
    expect(agents[0]).toMatchObject({
      note: "b",
      tool: "claude-code",
      host: "alice-mac",
      startedAt: AT,
      updatedAt: LATER,
    });
    expect(agents[3]).toMatchObject({ startedAt: LATER, updatedAt: LATEST });
  });

  it("finishes the matching working session, and a repeat starts it again", () => {
    let document = apply(
      created(),
      start("row-1", { note: "working" }),
      start("row-2", { sessionId: "session-2" }),
      finish({ note: "done" }),
    );
    expect(document.state.global.agents[0]).toMatchObject({
      id: "row-1",
      state: "FINISHED",
      note: "done",
      startedAt: AT,
      updatedAt: LATER,
      finishedAt: LATER,
    });
    expect(document.state.global.agents[1].state).toBe("WORKING");
    // A finish without a note keeps the note.
    document = apply(document, finish({ sessionId: "session-2" }));
    expect(document.state.global.agents[1]).toMatchObject({
      state: "FINISHED",
      note: null,
      finishedAt: LATER,
    });
    document = apply(document, start("row-9", { at: LATEST, host: "other" }));
    expect(document.state.global.agents[0]).toMatchObject({
      id: "row-1",
      state: "WORKING",
      note: null,
      host: "other",
      startedAt: LATEST,
      updatedAt: LATEST,
      finishedAt: null,
    });
  });

  it("ignores a finish with no working session", () => {
    expectNoOp(reducer, created(), finish());
    const finished = apply(created(), start("row-1"), finish());
    expectNoOp(reducer, finished, finish({ at: LATEST }));
    expectNoOp(reducer, finished, finish({ agentId: "agent-2" }));
  });

  it("clears a session by its id, and an unknown id is a no-op", () => {
    const document = apply(
      created(),
      start("row-1"),
      start("row-2", { sessionId: "session-2" }),
      actions.clearAgent({ id: "row-1", at: LATER }),
    );
    expect(document.state.global.agents.map((row) => row.id)).toEqual([
      "row-2",
    ]);
    expectNoOp(reducer, document, actions.clearAgent({ id: "row-1", at }));
  });

  it("refuses a new session whose row id is taken", () => {
    expectRejected(
      reducer,
      apply(created(), start("row-1")),
      start("row-1", { sessionId: "session-2" }),
      "DuplicateId",
    );
  });

  it("refuses a field over its limit", () => {
    for (const [field, max] of Object.entries(AGENT_SESSION_MAX)) {
      const value =
        field === "url"
          ? `https://example.com/${"a".repeat(max)}`
          : "a".repeat(max + 1);
      expectRejected(
        reducer,
        created(),
        start("row-1", { [field]: value }),
        "InvalidInput",
      );
    }
    const document = apply(
      created(),
      start("row-1", { note: "a".repeat(AGENT_SESSION_MAX.note) }),
    );
    expect(document.state.global.agents).toHaveLength(1);
  });

  // AC 10-72
  it("stores no finish for a session that goes without a report; another session's report leaves it working", () => {
    const document = apply(
      created(),
      start("row-1", { note: "left open" }),
      start("row-2", { agentId: "agent-2", at: hours(25) }),
    );
    expect(document.state.global.agents).toStrictEqual([
      expect.objectContaining({
        id: "row-1",
        state: "WORKING",
        note: "left open",
        updatedAt: AT,
        finishedAt: null,
      }),
      expect.objectContaining({ id: "row-2", state: "WORKING" }),
    ]);
  });

  it("resumes a quiet session that reports again, keeping its start", () => {
    const document = apply(
      created(),
      start("row-1"),
      start("x", { at: hours(2), note: "back" }),
    );
    expect(document.state.global.agents).toStrictEqual([
      expect.objectContaining({
        id: "row-1",
        state: "WORKING",
        note: "back",
        startedAt: AT,
        updatedAt: hours(2),
      }),
    ]);
  });

  it("finishes a quiet session when it says it finished, then, with its note", () => {
    const document = apply(
      created(),
      start("row-1"),
      finish({ at: hours(2), note: "done" }),
    );
    expect(document.state.global.agents[0]).toMatchObject({
      state: "FINISHED",
      note: "done",
      updatedAt: hours(2),
      finishedAt: hours(2),
    });
  });

  it("gives a session id to the agent's working session that had none", () => {
    const document = apply(
      created(),
      start("row-1", { sessionId: null, note: "v1" }),
      start("row-2", { agentId: "agent-2", sessionId: null }),
      start("row-3", {
        at: minutes(20),
        note: "now with an id",
        tool: "claude-code",
        host: "alice-mac",
      }),
    );
    expect(document.state.global.agents).toStrictEqual([
      expect.objectContaining({
        id: "row-1",
        agentId: "agent-1",
        sessionId: "session-1",
        state: "WORKING",
        note: "now with an id",
        tool: "claude-code",
        host: "alice-mac",
        startedAt: AT,
        updatedAt: minutes(20),
      }),
      expect.objectContaining({ id: "row-2", sessionId: null }),
    ]);
  });

  it("takes over a session without an id while it is stored working, however quiet", () => {
    const finished = apply(
      created(),
      start("row-1", { sessionId: null }),
      finish({ sessionId: null }),
      start("row-2", { at: LATEST }),
    );
    expect(
      finished.state.global.agents.map((row) => [row.id, row.sessionId]),
    ).toEqual([
      ["row-1", null],
      ["row-2", "session-1"],
    ]);
    // The reducer reads no liveness: a day without a report changes nothing.
    for (const at of [minutes(30), minutes(31), minutes(24 * 60)]) {
      const quiet = apply(
        created(),
        start("row-1", { sessionId: null }),
        start("row-2", { at }),
      );
      expect(
        quiet.state.global.agents.map((row) => [row.id, row.sessionId]),
      ).toEqual([["row-1", "session-1"]]);
    }
  });

  it(`keeps at most ${AGENT_SESSIONS_KEPT} sessions, dropping the oldest finished first`, () => {
    let document = created();
    for (let i = 0; i < AGENT_SESSIONS_KEPT; i++)
      document = apply(
        document,
        start(`row-${i}`, { sessionId: `s-${i}`, at: minutes(i) }),
      );
    // Finished in the order 2, 0, 1; row-1 finishes after it starts again.
    document = apply(
      document,
      finish({ sessionId: "s-2", at: minutes(30) }),
      finish({ sessionId: "s-0", at: minutes(31) }),
      finish({ sessionId: "s-1", at: minutes(32) }),
      start("again", { sessionId: "s-2", at: minutes(33) }),
      finish({ sessionId: "s-2", at: minutes(34) }),
      start("row-20", { sessionId: "s-20", at: minutes(35) }),
      start("row-21", { sessionId: "s-21", at: minutes(36) }),
    );
    const ids = document.state.global.agents.map((row) => row.id);
    expect(ids).toHaveLength(AGENT_SESSIONS_KEPT);
    expect(ids).not.toContain("row-0");
    expect(ids).not.toContain("row-1");
    expect(ids).toContain("row-2");
    expect(ids).toContain("row-21");
  });

  it("drops the working sessions updated longest ago when none has finished", () => {
    let document = created();
    for (let i = 0; i < AGENT_SESSIONS_KEPT; i++)
      document = apply(
        document,
        start(`row-${i}`, { sessionId: `s-${i}`, at: minutes(i) }),
      );
    document = apply(
      document,
      // row-0's update makes row-1 the one updated longest ago.
      start("x", { sessionId: "s-0", at: minutes(40) }),
      start("row-20", { sessionId: "s-20", at: minutes(41) }),
      // A session that reports an earlier time still stays.
      start("row-21", { sessionId: "s-21", at: minutes(1) }),
    );
    const ids = document.state.global.agents.map((row) => row.id);
    expect(ids).toHaveLength(AGENT_SESSIONS_KEPT);
    expect(ids.slice(0, 2)).toEqual(["row-0", "row-3"]);
    expect(ids).toContain("row-20");
    expect(ids).toContain("row-21");
  });
});
