import { describe, expect, it } from "vitest";
import { activityFor, ruleText, type IssueFields } from "./index.js";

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
