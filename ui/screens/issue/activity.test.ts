import { Issue } from "document-models/issue";
import { describe, expect, it } from "vitest";
import type { IssueDocument } from "../../lib/workspace.js";
import { ALICE, BOB, signed, issue } from "../testing/documents.js";
import {
  activityEntries,
  foldRows,
  groupEntries,
  type Names,
  type Operation,
} from "./activity.js";

const names: Names = {
  status: (id) => id,
  label: (id) => id,
  person: (a) => a.address ?? "",
  issue: (id) => id,
  project: (id) => id,
  priority: (p) => p,
  date: (d) => d,
};

/** Applies actions to an issue at the given minutes after 10:00, signed by each address. */
function history(
  steps: [
    number,
    string,
    (
      | ReturnType<typeof Issue.actions.addLabel>
      | ReturnType<typeof Issue.actions.addComment>
    ),
  ][],
) {
  let doc: IssueDocument = issue();
  for (const [minute, address, action] of steps) {
    const timed = {
      ...action,
      timestampUtcMs: new Date(Date.UTC(2026, 11, 1, 10, minute)).toISOString(),
    };
    doc = Issue.reducer(doc, signed(timed, address));
  }
  return doc.operations.global as unknown as Operation[];
}

const at = "2026-12-01T10:00:00.000Z";
const label = (id: string) => Issue.actions.addLabel({ labelId: id, at });

describe("activity grouping", () => {
  // AC 05-15
  it("merges ten label changes by one person within three minutes into one row, and a comment between them splits it", () => {
    const ten = Array.from(
      { length: 10 },
      (_, i) =>
        [i * 0.3, ALICE, label(`l${i}`)] as [
          number,
          string,
          ReturnType<typeof label>,
        ],
    );
    const rows = groupEntries(activityEntries(history(ten), names));
    expect(rows.map((r) => r.kind)).toEqual(["single", "group"]);
    expect(rows[1].kind === "group" && rows[1].entries).toHaveLength(10);

    const split = history([
      ...ten.slice(0, 5),
      [
        1.6,
        ALICE,
        Issue.actions.addComment({
          id: "c1",
          body: "Wait",
          internal: false,
          at,
        }),
      ],
      ...ten.slice(5),
    ]);
    const splitRows = groupEntries(activityEntries(split, names));
    expect(
      splitRows.map((r) =>
        r.kind === "group" ? `group:${r.entries.length}` : r.entry.family,
      ),
    ).toEqual(["created", "group:5", "comment", "group:5"]);
  });

  it("doesn't merge across people or past a 5 minute gap", () => {
    const rows = groupEntries(
      activityEntries(
        history([
          [1, ALICE, label("a")],
          [2, BOB, label("b")],
          [3, BOB, label("c")],
          [9, BOB, label("d")],
        ]),
        names,
      ),
    );
    expect(
      rows.map((r) => (r.kind === "group" ? r.entries.length : 1)),
    ).toEqual([1, 1, 2, 1]);
  });

  it("folds the rows between the first and the 8 newest when at least 4 would hide", () => {
    const many = Array.from(
      { length: 13 },
      (_, i) =>
        [i * 6, i % 2 ? ALICE : BOB, label(`x${i}`)] as [
          number,
          string,
          ReturnType<typeof label>,
        ],
    );
    const folded = foldRows(
      groupEntries(activityEntries(history(many), names)),
    );
    expect(folded.shown).toHaveLength(9);
    expect(folded.hidden).toHaveLength(5);
  });
});

describe("GitHub entries", () => {
  // AC 08-9
  it("words an APPLY_REMOTE by the fields it changed and names no GitHub user", () => {
    const operations: Operation[] = [
      {
        index: 0,
        timestampUtcMs: "2026-12-01T10:00:00.000Z",
        action: {
          type: "INIT_ISSUE",
          input: { title: "Issue 2", statusId: "todo" },
        },
      },
      {
        index: 1,
        timestampUtcMs: "2026-12-01T10:05:00.000Z",
        action: {
          type: "APPLY_REMOTE",
          input: {
            title: { value: "Renamed on GitHub", ifLocal: "Issue 2" },
            addLabelIds: ["bug"],
            removeLabelIds: [],
            addAssignees: [],
            removeAssignees: [],
          },
          context: {
            signer: { user: { address: BOB }, app: { key: "did:key:bot" } },
          },
        },
      },
    ];
    const entry = activityEntries(operations, {
      ...names,
      list: (fields) => fields.join(" and "),
    }).at(-1)!;
    expect(entry.family).toBe("github");
    expect(entry.verb).toBe("githubChanged");
    expect(entry.values).toEqual({ fields: "title and labels" });
  });

  it("leaves out a field whose guard failed", () => {
    const entries = activityEntries(
      [
        {
          index: 0,
          timestampUtcMs: "2026-12-01T10:00:00.000Z",
          action: { type: "INIT_ISSUE", input: { title: "Mine" } },
        },
        {
          index: 1,
          timestampUtcMs: "2026-12-01T10:05:00.000Z",
          action: {
            type: "APPLY_REMOTE",
            input: { title: { value: "Theirs", ifLocal: "Older" } },
          },
        },
      ],
      names,
    );
    expect(entries.filter((entry) => entry.family === "github")).toEqual([]);
  });
});

describe("agent session entries (05 Agent sessions)", () => {
  const AGENT_AT = Date.parse("2026-12-14T10:00:00.000Z");
  const time = (minute: number) =>
    new Date(AGENT_AT + minute * 60_000).toISOString();
  let index = 0;
  const op = (type: string, input: Record<string, unknown>): Operation => ({
    index: index++,
    timestampUtcMs: input.at as string,
    action: { id: `op-${index}`, type, input },
  });
  const set = (minute: number, input: Record<string, unknown>) =>
    op("SET_AGENT", { agentId: "agent-1", at: time(minute), ...input });
  const agentLines = (operations: Operation[]) =>
    activityEntries(operations, names)
      .filter((entry) => entry.family === "agents")
      .map((entry) => [
        entry.verb,
        entry.values.agentId,
        entry.values.sessionId,
      ]);

  it("reads an update of a working session as working, not a second start", () => {
    expect(
      agentLines([
        set(0, { id: "r1", sessionId: "s-1" }),
        set(5, { id: "x", sessionId: "s-1", note: "tests" }),
        set(6, { id: "x", sessionId: "s-1", state: "FINISHED" }),
        set(7, { id: "x", sessionId: "s-1" }),
        // Quiet for a day: the session read finished, and its next report
        // resumes it rather than starting it again.
        set(7 + 24 * 60 + 1, { id: "x", sessionId: "s-1", note: "back" }),
      ]).map(([verb]) => verb),
    ).toEqual([
      "agentStarted",
      "agentWorking",
      "agentFinished",
      "agentStarted",
      "agentWorking",
    ]);
  });

  it("adds no entry for a report that changes nothing, or a finish that finishes nothing", () => {
    expect(
      agentLines([
        set(0, { id: "r1", sessionId: "s-1", note: "tests" }),
        // The bridge's keepalive repeats the session as it stands.
        set(10, { id: "x", sessionId: "s-1", note: "tests" }),
        set(11, { id: "x", sessionId: "s-1", state: "FINISHED" }),
        set(12, { id: "x", sessionId: "s-1", state: "FINISHED" }),
        set(13, { id: "x", sessionId: "s-2", state: "FINISHED" }),
      ]).map(([verb]) => verb),
    ).toEqual(["agentStarted", "agentFinished"]);
  });

  it("names the agent when an Issue v1 agent is cleared as agent-v1, or with no id", () => {
    expect(
      agentLines([
        set(0, { note: "v1, no id" }),
        set(1, { id: "x", agentId: "agent-2" }),
        op("CLEAR_AGENT", { id: "agent-v1", at: time(2) }),
        set(3, { agentId: "agent-3" }),
        op("CLEAR_AGENT", { at: time(4) }),
      ]),
    ).toEqual([
      ["agentStarted", "agent-1", ""],
      ["agentStarted", "agent-2", ""],
      ["agentStopped", "agent-2", ""],
      ["agentStarted", "agent-3", ""],
      ["agentStopped", "agent-3", ""],
    ]);
  });

  it("names the session the upgraded agent took over when agent-v1 is cleared", () => {
    expect(
      agentLines([
        set(0, { id: "x" }),
        set(1, { id: "y", sessionId: "s-1" }),
        op("CLEAR_AGENT", { id: "agent-v1", at: time(2) }),
      ]),
    ).toEqual([
      ["agentStarted", "agent-1", ""],
      ["agentWorking", "agent-1", "s-1"],
      ["agentStopped", "agent-1", "s-1"],
    ]);
  });

  it("names a session cleared after the cap dropped its earlier row", () => {
    const operations = Array.from({ length: 21 }, (_, i) =>
      set(i, { id: `r${i}`, sessionId: `s-${i}` }),
    );
    // r0 went over the cap; s-0's next report gets a new row.
    operations.push(
      set(30, { id: "again", sessionId: "s-0" }),
      op("CLEAR_AGENT", { id: "again", at: time(31) }),
    );
    expect(agentLines(operations).slice(-2)).toEqual([
      ["agentStarted", "agent-1", "s-0"],
      ["agentStopped", "agent-1", "s-0"],
    ]);
  });
});
