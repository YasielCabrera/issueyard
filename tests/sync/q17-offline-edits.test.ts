// AC 16-5
// The Q17 fixtures on a Switchboard and two client peers, asserting the sync
// behavior observed on 6.3.0-dev.17 (spikes/q17/README.md): operations are
// reordered by timestamp and reducers re-run, a losing operation is stored
// with its error, and nothing is dead-lettered. If an upgrade changes that,
// this suite fails and Q17 is run again. q17-suite.ts holds the setup.
import { describe, expect, it } from "vitest";
import { twoOfflineEdits } from "./q17-fixtures.js";
import { SEED, expectCleanMerge, useQ17Run } from "./q17-suite.js";

describe("Q17 fixtures on two reactors", () => {
  const run = useQ17Run();

  it("two offline edits of one document: the later one fails after the merge", async () => {
    const result = await twoOfflineEdits(run(), SEED);
    expectCleanMerge(result);
    const owner = result.peers.switchboard;
    expect(owner?.state?.textRevision).toBe("alice");
    expect(owner?.errors).toEqual([
      expect.objectContaining({
        type: "SET_TEXT",
        error: "Text is at alice, not base.",
      }),
    ]);
    expect(owner?.errors[0]?.input).toMatchObject({ revision: "bob" });
    expect(owner?.skipped.length).toBeGreaterThan(0);
  }, 300_000);
});
