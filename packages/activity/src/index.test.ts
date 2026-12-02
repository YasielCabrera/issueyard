import { describe, expect, it } from "vitest";
import { activityFor, ruleText, type TicketFields } from "./index.js";

const ticket = (parentId: string | null): TicketFields => ({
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
    ticket("t2"),
    ticket(null),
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
