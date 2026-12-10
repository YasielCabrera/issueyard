// AC 16-5
// The Q17 fixtures on a Switchboard and two client peers, asserting the sync
// behavior observed on 6.3.0-dev.17 (docs/spikes/q17/README.md): operations are
// reordered by timestamp and reducers re-run, a losing operation is stored
// with its error, and nothing is dead-lettered. If an upgrade changes that,
// this suite fails and Q17 is run again.
//
// Fixture 4 is a document whose state grows with every operation, the shape
// the issue-number registry had on the project document before README D9
// moved it off (2026-12-02). No issueyard document grows that way now, so
// the fixture tracks the platform limit: it merges at 1,000 operations (the
// default run) and is dead-lettered at 10,000 (ISSUEYARD_SYNC_FULL=1, about 8 more
// minutes).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  FULL_SIZES,
  autosaveSession,
  commentImport,
  registryDocument,
  startQ17,
  twoOfflineEdits,
  type FixtureResult,
  type Q17Run,
} from "./q17-fixtures.js";

const sizes =
  process.env.ISSUEYARD_SYNC_FULL === "1"
    ? FULL_SIZES
    : { ...FULL_SIZES, registry: 1_000 };
const SEED = 17;

function expectCleanMerge(result: FixtureResult) {
  expect(result.stuck).toEqual([]);
  expect(result.converged).toBe(true);
  expect(result.anyDeadLetter).toBe(false);
  expect(result.anyPeerInErrorStatus).toBe(false);
  for (const peer of Object.values(result.peers))
    expect(peer.syncStatus).toBe("SYNCED");
}

describe("Q17 fixtures on two reactors", () => {
  let run: Q17Run;

  beforeAll(async () => {
    run = await startQ17(SEED);
  }, 120_000);

  afterAll(async () => {
    await run?.stop();
  });

  it("two offline edits of one document: the later one fails after the merge", async () => {
    const result = await twoOfflineEdits(run, SEED);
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

  it(`a ${sizes.autosaves}-autosave session merges around a concurrent edit`, async () => {
    const result = await autosaveSession(run, SEED, sizes.autosaves);
    expectCleanMerge(result);
    expect(result.anyError).toBe(false);
    expect(result.peers.switchboard?.state).toMatchObject({
      textRevision: `s${sizes.autosaves}`,
      counter: 1,
    });
  }, 600_000);

  it(
    `a ${sizes.comments}-comment import goes after an earlier offline edit`,
    { tags: ["slow"], timeout: 900_000 },
    async () => {
      const result = await commentImport(run, SEED, sizes.comments);
      expectCleanMerge(result);
      expect(result.anyError).toBe(false);
      expect(result.peers.switchboard?.state).toMatchObject({
        text: "alice offline",
        items: sizes.comments,
      });
    },
  );

  it(
    `an offline edit of a document whose state grows with each of ${sizes.registry} operations`,
    { tags: ["slow"], timeout: 1_800_000 },
    async () => {
      const result = await registryDocument(run, SEED, sizes.registry);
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
      // merge, record it in 13 and docs/spikes/q17/README.md.
      expect(result.converged).toBe(false);
      for (const name of ["peer", "bob"]) {
        expect(result.peers[name]?.syncStatus).toBe("ERROR");
        expect(result.peers[name]?.deadLetters[0]?.errorMessage).toContain(
          "aborted due to timeout",
        );
      }
    },
  );
});
