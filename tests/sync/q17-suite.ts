// The shared setup of the Q17 suite (AC 16-5): one file per fixture, so each
// runs in a shard of its own (AGENTS.md, "CI under two minutes"). Each file
// starts its own Switchboard and two client peers.
//
// Fixture 4 is a document whose state grows with every operation, the shape
// the ticket-number registry had on the project document before README D9
// moved it off (2026-12-02). No ticket-landia document grows that way now, so
// the fixture tracks the platform limit: it merges at 1,000 operations (the
// default run) and is dead-lettered at 10,000 (TL_SYNC_FULL=1, about 8 more
// minutes).
import { afterAll, beforeAll, expect } from "vitest";
import {
  FULL_SIZES,
  startQ17,
  type FixtureResult,
  type Q17Run,
} from "./q17-fixtures.js";

export const sizes =
  process.env.TL_SYNC_FULL === "1"
    ? FULL_SIZES
    : { ...FULL_SIZES, registry: 1000 };
export const SEED = 17;

export function expectCleanMerge(result: FixtureResult) {
  expect(result.stuck).toEqual([]);
  expect(result.converged).toBe(true);
  expect(result.anyDeadLetter).toBe(false);
  expect(result.anyPeerInErrorStatus).toBe(false);
  for (const peer of Object.values(result.peers)) {
    expect(peer.syncStatus).toBe("SYNCED");
  }
}

/** Starts the reactors before the file's tests and stops them after. */
export function useQ17Run(): () => Q17Run {
  let run: Q17Run | undefined;
  beforeAll(async () => {
    run = await startQ17(SEED);
  }, 120_000);

  afterAll(async () => {
    await run?.stop();
  });
  return () => {
    if (!run) {
      throw new Error("the Q17 reactors did not start");
    }
    return run;
  };
}
