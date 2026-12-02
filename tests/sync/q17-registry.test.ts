// AC 16-5
// The Q17 fixtures on a Switchboard and two client peers, asserting the sync
// behavior observed on 6.3.0-dev.17 (spikes/q17/README.md): operations are
// reordered by timestamp and reducers re-run, a losing operation is stored
// with its error, and nothing is dead-lettered. If an upgrade changes that,
// this suite fails and Q17 is run again. q17-suite.ts holds the setup.
import { describe, expect, it } from "vitest";
import { registryDocument } from "./q17-fixtures.js";
import { SEED, expectCleanMerge, sizes, useQ17Run } from "./q17-suite.js";

describe("Q17 fixtures on two reactors", () => {
  const run = useQ17Run();

  it(`an offline edit of a document whose state grows with each of ${sizes.registry} operations`, async () => {
    const result = await registryDocument(run(), SEED, sizes.registry);
    if (sizes.registry < 10_000) {
      expectCleanMerge(result);
      expect(result.anyError).toBe(false);
      expect(result.peers.switchboard?.state).toMatchObject({
        text: "alice offline",
        items: sizes.registry + 1,
      });
      return;
    }
    // Observed on 6.3.0-dev.17: the first sync page passes the 30 s job
    // timeout on each client peer and is dead-lettered. If this starts to
    // merge, record it in 13 and spikes/q17/README.md.
    expect(result.converged).toBe(false);
    for (const name of ["peer", "bob"]) {
      expect(result.peers[name]?.syncStatus).toBe("ERROR");
      expect(result.peers[name]?.deadLetters[0]?.errorMessage).toContain(
        "aborted due to timeout",
      );
    }
  }, 1_800_000);
});
