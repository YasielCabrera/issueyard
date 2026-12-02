// AC 16-5
// The Q17 fixtures on a Switchboard and two client peers, asserting the sync
// behavior observed on 6.3.0-dev.17 (spikes/q17/README.md): operations are
// reordered by timestamp and reducers re-run, a losing operation is stored
// with its error, and nothing is dead-lettered. If an upgrade changes that,
// this suite fails and Q17 is run again. q17-suite.ts holds the setup.
import { describe, expect, it } from "vitest";
import { commentImport } from "./q17-fixtures.js";
import { SEED, expectCleanMerge, sizes, useQ17Run } from "./q17-suite.js";

describe("Q17 fixtures on two reactors", () => {
  const run = useQ17Run();

  it(`a ${sizes.comments}-comment import goes after an earlier offline edit`, async () => {
    const result = await commentImport(run(), SEED, sizes.comments);
    expectCleanMerge(result);
    expect(result.anyError).toBe(false);
    expect(result.peers.switchboard?.state).toMatchObject({
      text: "alice offline",
      items: sizes.comments,
    });
  }, 900_000);
});
