import { describe, expect, it } from "vitest";
import type { OperationWithContext } from "document-model";
import { INDEX_LAG_MS, IndexLag, IndexWatch } from "./lag.js";

const heads = (known: Record<string, number>) => () =>
  Promise.resolve(new Map(Object.entries(known)));

describe("the index lag a list checks", () => {
  it("is behind once an operation noted more than 30 s ago isn't indexed", async () => {
    const lag = new IndexLag();
    lag.note("drive-1", "ticket-1", 3, 0);
    expect(await lag.behind(["drive-1"], INDEX_LAG_MS, heads({}))).toBe(false);
    expect(
      await lag.behind(["drive-1"], INDEX_LAG_MS + 1, heads({ "ticket-1": 2 })),
    ).toBe(true);
    expect(await lag.behind(["drive-2"], INDEX_LAG_MS + 1, heads({}))).toBe(
      false,
    );
  });

  it("forgets what the index covered, and keeps a later operation's own time", async () => {
    const lag = new IndexLag();
    lag.note("drive-1", "ticket-1", 3, 0);
    lag.note("drive-1", "ticket-1", 4, 40_000);
    expect(
      await lag.behind(["drive-1"], 50_000, heads({ "ticket-1": 3 })),
    ).toBe(false);
    expect(
      await lag.behind(["drive-1"], 80_000, heads({ "ticket-1": 3 })),
    ).toBe(true);
    expect(
      await lag.behind(["drive-1"], 80_000, heads({ "ticket-1": 4 })),
    ).toBe(false);
    expect(await lag.behind(["drive-1"], 90_000, heads({}))).toBe(false);
  });

  it("forgets a deleted ticket", async () => {
    const lag = new IndexLag();
    lag.note("drive-1", "ticket-1", 3, 0);
    lag.forget("drive-1", "ticket-1");
    expect(await lag.behind(["drive-1"], 60_000, heads({}))).toBe(false);
  });

  it("notes applied ticket operations and skips failed ones", async () => {
    const lag = new IndexLag();
    const watch = new IndexWatch("drive-1", lag, () => 0);
    const entry = (index: number, error?: string) =>
      ({
        operation: {
          index,
          error,
          action: { type: "SET_TITLE", input: {} },
        },
        context: {
          documentId: "ticket-1",
          documentType: "ticket-landia/ticket",
          scope: "global",
        },
      }) as unknown as OperationWithContext;
    watch.onOperations([entry(1), entry(2, "TitleInvalid")]);
    expect(
      await lag.behind(["drive-1"], INDEX_LAG_MS + 1, heads({ "ticket-1": 1 })),
    ).toBe(false);
    watch.onOperations([entry(3)]);
    expect(
      await lag.behind(["drive-1"], INDEX_LAG_MS + 1, heads({ "ticket-1": 1 })),
    ).toBe(true);
  });
});
