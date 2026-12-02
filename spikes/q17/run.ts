// Spike Q17: which sync model holds when two peers edit one document offline?
// Run: pnpm spike:q17   (Q17_SIZES=small for a quick run; see README.md)
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { REPO_ROOT } from "../../tests/harness/switchboard/index.js";
import {
  FULL_SIZES,
  autosaveSession,
  commentImport,
  registryDocument,
  startQ17,
  twoOfflineEdits,
  type FixtureResult,
} from "../../tests/sync/q17-fixtures.js";

process.on("unhandledRejection", (reason) => {
  console.error(
    "unhandled rejection:",
    reason instanceof Error ? reason.stack : reason,
  );
});

const sizes =
  process.env.Q17_SIZES === "small"
    ? { autosaves: 50, comments: 100, registry: 1000 }
    : FULL_SIZES;
const version = (
  JSON.parse(
    readFileSync(
      join(REPO_ROOT, "node_modules/@powerhousedao/reactor/package.json"),
      "utf8",
    ),
  ) as { version: string }
).version;
const seed = 17;
// Q17_ONLY=4 runs one fixture, e.g. to repeat the 10,000-operation one alone.
const only = process.env.Q17_ONLY ? Number(process.env.Q17_ONLY) : undefined;
const wanted = (n: number) => only === undefined || only === n;

const run = await startQ17(seed);
const results: FixtureResult[] = [];
try {
  if (wanted(1)) {
    results.push(await twoOfflineEdits(run, seed));
  }
  if (wanted(2)) {
    results.push(await autosaveSession(run, seed, sizes.autosaves));
  }
  if (wanted(3)) {
    results.push(await commentImport(run, seed, sizes.comments));
  }
  if (wanted(4)) {
    results.push(await registryDocument(run, seed, sizes.registry));
  }
} catch (error) {
  console.error(
    "fixture failed:",
    error instanceof Error ? error.stack : error,
  );
} finally {
  const report = JSON.stringify(
    {
      question: "Q17",
      powerhouse: version,
      flags:
        "documentDecisions, authEnforcement, authGroups, authConditions all on, every peer",
      sizes,
      verdict: results.map((result) => ({
        fixture: result.name,
        converged: result.converged,
        anyError: result.anyError,
        anyDeadLetter: result.anyDeadLetter,
        anyPeerInErrorStatus: result.anyPeerInErrorStatus,
        elapsedMs: result.elapsedMs,
      })),
      results,
    },
    null,
    2,
  );
  const file =
    only === undefined ? "last-run.json" : `last-run-fixture-${only}.json`;
  writeFileSync(join(REPO_ROOT, "spikes/q17", file), `${report}\n`);
  console.log(report);
  await run.stop();
}
process.exit(0);
