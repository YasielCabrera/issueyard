import { describe, expect, it } from "vitest";
import {
  activityFor,
  agentLine,
  familyOfType,
  ruleText,
  type IssueFields,
} from "./index.js";

const issue = (parentId: string | null): IssueFields => ({
  projectId: "p1",
  number: 1,
  title: "A",
  statusId: "todo",
  priority: "NONE",
  estimate: null,
  startDate: null,
  dueDate: null,
  cycleId: null,
  initiativeId: null,
  parentId,
});

const cleared = (reason: string | null) =>
  activityFor(
    {
      type: "SET_PARENT",
      input: { parentId: null, reason, at: "2026-01-01T00:00:00Z" },
      signerAddress: "0xbot",
      reason,
    },
    issue("t2"),
    issue(null),
  );

describe("the activity of a parent the bot cleared", () => {
  it("says why for a loop and for a chain deeper than 8 levels", () => {
    const loop = cleared("LOOP");
    expect(loop?.summary).toEqual({
      changes: [{ field: "parentId", from: "t2", to: null }],
      reason: "LOOP",
    });
    expect(ruleText(loop!)).toBe("Parent removed: it would have made a loop");
    expect(ruleText(cleared("DEPTH")!)).toBe(
      "Parent removed: more than 8 levels",
    );
  });

  it("words nothing for a member's change or another rule", () => {
    expect(ruleText(cleared(null)!)).toBeNull();
    expect(ruleText(cleared("PARENT_DELETED")!)).toBeNull();
  });
});

describe("the activity of an issue the bot archived", () => {
  const archived = (reason: string | null) =>
    activityFor(
      {
        type: "ARCHIVE",
        input: { reason, at: "2026-01-01T00:00:00Z" },
        signerAddress: "0xbot",
        reason,
      },
      issue(null),
      issue(null),
    )!;

  it("says it was automatic, with the days and the status when they are known", () => {
    const entry = archived("AUTO_ARCHIVE");
    expect(ruleText(entry)).toBe("Archived automatically");
    expect(
      ruleText({
        ...entry,
        summary: { ...entry.summary, days: 28, status: "Done" },
      }),
    ).toBe("Archived automatically after 28 days in Done");
    expect(
      ruleText({
        ...entry,
        summary: { ...entry.summary, days: 1, status: "Canceled" },
      }),
    ).toBe("Archived automatically after 1 day in Canceled");
  });

  it("words nothing for a member's archive or a status the bot reassigned", () => {
    expect(ruleText(archived(null))).toBeNull();
    expect(
      ruleText({
        type: "set_status",
        family: "STATUS",
        summary: { from: "a", to: "b", reason: "STATUS_DELETED" },
      }),
    ).toBeNull();
  });
});

describe("the excerpt of a comment", () => {
  const comment = (type: string, input: Record<string, unknown>) =>
    activityFor(
      { type, input, signerAddress: "0xalice", reason: null },
      issue(null),
      issue(null),
    )!;

  it("keeps the first line of an added comment, cut at 140 characters", () => {
    const entry = comment("ADD_COMMENT", {
      id: "c1",
      body: `\nfirst ${"x".repeat(200)}\nsecond`,
      internal: false,
      at: "2026-01-01T00:00:00Z",
    });
    expect(entry.family).toBe("COMMENT");
    expect(entry.summary).toEqual({
      id: "c1",
      internal: false,
      excerpt: `first ${"x".repeat(134)}`,
    });
  });

  it("gives an imported comment an entry with its excerpt and no GitHub user", () => {
    const entry = comment("IMPORT_REMOTE_COMMENT", {
      id: "g1",
      body: "thanks @bob\nmore",
      internal: false,
      github: { commentId: 7, authorLogin: "octo" },
      at: "2026-01-01T00:00:00Z",
    });
    expect(entry.family).toBe("COMMENT");
    expect(entry.summary).toEqual({
      id: "g1",
      internal: false,
      excerpt: "thanks @bob",
    });
  });
});

describe("the activity of agent sessions (05 Agent sessions)", () => {
  const entry = (type: string, input: Record<string, unknown>) =>
    activityFor(
      {
        type,
        input: { ...input, at: "2026-12-14T10:00:00Z" },
        signerAddress: "0xa",
      },
      issue(null),
      issue(null),
    )!;
  const label = "Claude Code (for Alice)";

  it("says who started, with the short session id and the note", () => {
    const started = entry("SET_AGENT", {
      id: "row-1",
      agentId: "agent-1",
      sessionId: "0123456789abcdef",
      note: "on it",
      tool: "claude-code",
      host: "alice-mac",
      cwd: "/Users/alice",
    });
    expect(started).toEqual({
      type: "set_agent",
      family: "PEOPLE",
      summary: {
        agentId: "agent-1",
        sessionId: "01234567",
        note: "on it",
        tool: "claude-code",
      },
    });
    expect(agentLine(started, label)).toBe(
      "Claude Code (for Alice) started working on this · 01234567: on it",
    );
  });

  it("says who finished, and an Issue v1 start reads as a start", () => {
    const finished = entry("SET_AGENT", {
      id: "x",
      agentId: "agent-1",
      state: "FINISHED",
    });
    expect(finished.type).toBe("agent_finished");
    expect(familyOfType("agent_finished")).toBe("PEOPLE");
    expect(agentLine(finished, label)).toBe(
      "Claude Code (for Alice) finished working on this",
    );
    expect(entry("SET_AGENT", { agentId: "agent-1" }).type).toBe("set_agent");
  });

  it("says an agent is working on this when a session that worked gets an update", () => {
    const AT = "2026-12-14T10:00:00Z";
    const input = {
      id: "x",
      agentId: "agent-1",
      sessionId: "0123456789abcdef",
      note: "writing tests",
      at: AT,
    };
    const after = (startedAt: string): IssueFields => ({
      ...issue(null),
      agents: [
        {
          agentId: "agent-1",
          sessionId: "0123456789abcdef",
          state: "WORKING",
          startedAt,
        },
      ],
    });
    const of = (fields: IssueFields) =>
      activityFor(
        { type: "SET_AGENT", input, signerAddress: "0xa" },
        issue(null),
        fields,
      )!;
    const update = of(after("2026-12-14T09:00:00Z"));
    expect(update.type).toBe("agent_working");
    expect(familyOfType("agent_working")).toBe("PEOPLE");
    expect(agentLine(update, label)).toBe(
      "Claude Code (for Alice) is working on this · 01234567: writing tests",
    );
    // A session that starts, or starts again, works since the operation's time.
    expect(of(after(AT)).type).toBe("set_agent");
    expect(of(issue(null)).type).toBe("set_agent");
  });

  // AC 10-76
  it("adds no entry for a report that changes nothing, such as the bridge's keepalive", () => {
    const AT = "2026-12-14T10:00:00Z";
    const session = {
      agentId: "agent-1",
      sessionId: "s-1",
      state: "WORKING" as const,
      startedAt: "2026-12-14T09:00:00Z",
      note: "writing tests",
      tool: "claude-code",
      host: "alice-mac",
      cwd: "/w",
      url: null,
    };
    const of = (
      before: IssueFields["agents"],
      after: IssueFields["agents"],
      input: Record<string, unknown> = {},
    ) =>
      activityFor(
        {
          type: "SET_AGENT",
          input: {
            id: "x",
            agentId: "agent-1",
            sessionId: "s-1",
            at: AT,
            ...input,
          },
          signerAddress: "0xa",
        },
        { ...issue(null), agents: before },
        { ...issue(null), agents: after },
      );
    expect(of([session], [session])).toBeNull();
    // A new note, or a session that resumes in another folder, shows.
    expect(of([session], [{ ...session, note: "fixing" }])?.type).toBe(
      "agent_working",
    );
    expect(of([session], [{ ...session, cwd: "/x" }])?.type).toBe(
      "agent_working",
    );
    // A finish of no working session finished nothing.
    const finished = { ...session, state: "FINISHED" as const };
    expect(of([finished], [finished], { state: "FINISHED" })).toBeNull();
    expect(of([], [], { state: "FINISHED" })).toBeNull();
    expect(of([session], [finished], { state: "FINISHED" })?.type).toBe(
      "agent_finished",
    );
    // Issue v1: the same agent with the same note.
    const v1 = { ...session, sessionId: null };
    const v1Input = { sessionId: undefined };
    expect(of([v1], [{ ...v1, startedAt: AT }], v1Input)).toBeNull();
    expect(
      of([v1], [{ ...v1, startedAt: AT, note: "next" }], v1Input)?.type,
    ).toBe("set_agent");
  });

  it("says who cleared a session, and words no other entry", () => {
    const cleared = entry("CLEAR_AGENT", { id: "row-1" });
    expect(cleared).toMatchObject({ type: "clear_agent", family: "PEOPLE" });
    expect(agentLine(cleared, "Alice")).toBe("Alice cleared an agent session");
    expect(agentLine(entry("ADD_LABEL", { labelId: "l" }), label)).toBeNull();
  });
});
