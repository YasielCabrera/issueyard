import { describe, expect, it } from "vitest";
import { inboxLine } from "./lines.js";

describe("inboxLine", () => {
  it("writes the line of each type", () => {
    expect(inboxLine("assigned", {}, { actor: "Alice" })).toBe(
      "Alice assigned you",
    );
    expect(inboxLine("mentioned", { in: "comment" }, { actor: "Alice" })).toBe(
      "Alice mentioned you in a comment",
    );
    expect(
      inboxLine("commented", {}, { actor: "Alice", excerpt: "first line…" }),
    ).toBe("Alice commented: first line…");
    expect(
      inboxLine(
        "status_changed",
        {},
        { actor: "Alice", fromStatus: "Todo", toStatus: "In Progress" },
      ),
    ).toBe("Alice changed status: Todo → In Progress");
    expect(
      inboxLine(
        "plan_ready",
        {},
        { actor: "Claude Code", human: "Alice", plan: "IY-42/P1" },
      ),
    ).toBe("Claude Code (for Alice) marked IY-42/P1 ready for review");
    expect(
      inboxLine(
        "sync_error",
        { repository: "acme/api", error: "Bad credentials" },
        {},
      ),
    ).toBe("Sync with acme/api failed: Bad credentials");
    expect(inboxLine("forged_operation", {}, { ticket: "IY-42" })).toBe(
      "A forged system operation on IY-42 was ignored",
    );
  });
});
