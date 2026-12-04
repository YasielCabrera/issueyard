/** @module-tag slow */
// 16 "Shared harnesses": the seed generator writes the same document ids
// and operation history for the same seed on two machines. Two runs into two
// fresh Switchboards, each with its own stores, stand in for the machines.
// Every document of the owner's home drive and of the workspace drive is
// compared, operation by operation, in every scope: ids, types, inputs,
// times, hashes and signer. The one field left out is each action's
// signature (`context.signer.signatures`): Renown signs with ECDSA P-256
// through WebCrypto, which draws a random nonce per signature, so two runs
// sign the same action differently, and criterion 16-4 leaves it out.
// AC 16-4
import type { IReactorClient } from "@powerhousedao/reactor";
import { describe, expect, it } from "vitest";
import {
  startSeededTracker,
  type SeededTracker,
} from "../../tests/harness/seed/index.js";
import { until } from "../../tests/harness/tracker/index.js";
import { seedTracker } from "./tracker.js";

const SCOPES = ["document", "auth", "global", "local"] as const;
const OPTIONS = { seed: 11, tickets: 4, projects: 2, members: 1 };

async function operationsOf(client: IReactorClient, id: string) {
  const all: Record<string, unknown>[] = [];
  for (const scope of SCOPES) {
    let cursor = "";
    for (;;) {
      const page = await client.read.getOperations(
        id,
        { scopes: [scope] },
        undefined,
        { cursor, limit: 500 },
      );
      for (const operation of page.results)
        all.push({
          scope,
          index: operation.index,
          skip: operation.skip,
          id: operation.id,
          hash: operation.hash,
          timestampUtcMs: operation.timestampUtcMs,
          error: operation.error ?? null,
          actionId: operation.action.id,
          type: operation.action.type,
          actionTimestampUtcMs: operation.action.timestampUtcMs,
          input: operation.action.input,
          signer: {
            address: operation.action.context?.signer?.user.address ?? null,
            appKey: operation.action.context?.signer?.app.key ?? null,
          },
        });
      if (!page.nextCursor || page.results.length === 0) break;
      cursor = page.nextCursor;
    }
  }
  return all;
}

/** Every document of the drives, with its header and its whole history. */
async function history(client: IReactorClient, driveIds: string[]) {
  const ids = new Set<string>();
  for (const driveId of driveIds) {
    ids.add(driveId);
    const edges = (await client.read.getOutgoingRelationshipEdges(driveId)) as {
      results: { targetId: string }[];
    };
    for (const edge of edges.results) ids.add(edge.targetId);
  }
  const documents = [];
  for (const id of [...ids].sort()) {
    const document = await client.read.get(id);
    documents.push({
      id,
      documentType: document.header.documentType,
      createdAtUtcIso: document.header.createdAtUtcIso,
      slug: document.header.slug,
      operations: await operationsOf(client, id),
    });
  }
  return documents;
}

type History = Awaited<ReturnType<typeof history>>;

async function seededRun() {
  const tracker: SeededTracker = await startSeededTracker(OPTIONS.seed);
  try {
    const owner = await tracker.identity("alice");
    const result = await seedTracker(
      {
        url: tracker.switchboard.url,
        owner,
        renown: tracker.renown,
        inProcess: {
          client: tracker.switchboard.client,
          timeline: tracker.timeline,
        },
      },
      OPTIONS,
    );
    expect(result.numbered).toBe(OPTIONS.tickets);
    const client = tracker.switchboard.client;
    const home = await client.read.get(
      `account-${owner.address.toLowerCase().slice(2, 10)}`,
    );
    const drives = [home.header.id, result.driveId];
    // The processors answer after the seed returns: wait until every ticket
    // is numbered and adopted and the history stops changing.
    let previous = "";
    const settled = await until(
      () => history(client, drives),
      (documents: History) => {
        const tickets = documents.filter(
          (d) => d.documentType === "ticket-landia/ticket",
        );
        const done =
          tickets.length === OPTIONS.tickets &&
          tickets.every(
            (t) =>
              t.operations.some((o) => o.type === "ASSIGN_NUMBER") &&
              t.operations.some((o) => o.scope === "auth"),
          );
        const text = JSON.stringify(documents);
        const stable = done && text === previous;
        previous = text;
        return stable;
      },
      60_000,
    );
    return { result, history: settled };
  } finally {
    await tracker.stop();
  }
}

describe("the seed generator", () => {
  it("writes the same document ids and operation history for the same seed in two fresh stores", async () => {
    const first = await seededRun();
    const second = await seededRun();

    const documents = first.history;
    // The whole dataset is there: home drive and account, workspace drive,
    // five rosters, the workspace, the projects and the tickets.
    expect(documents).toHaveLength(
      2 + 1 + 5 + 1 + OPTIONS.projects + OPTIONS.tickets,
    );
    expect(second.result.workspaceId).toBe(first.result.workspaceId);
    expect(second.result.projectIds).toEqual(first.result.projectIds);
    expect(second.history.map((d) => d.id)).toEqual(documents.map((d) => d.id));
    for (const [index, document] of documents.entries())
      expect(second.history[index], document.id).toEqual(document);

    // The history is seeded, not the clock's: every time is on the timeline.
    const times = documents.flatMap((d) =>
      d.operations.map((o) => Date.parse(String(o.timestampUtcMs))),
    );
    expect(Math.max(...times)).toBeLessThan(Date.parse("2026-02-01T00:00:00Z"));
  }, 300_000);
});
