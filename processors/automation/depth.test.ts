// 05 "Sub-tickets": the parent cleanup. The depth half runs in both orders
// the two offline SET_PARENT operations can reach the owner. The chains are
// R1 > R2 > R3 > R4 and S1 > S2 > S3 > S4; one device sets S1 under R4, the
// other, later, sets X under S4: 9 levels together. The index knows no
// children here, so the check that arrives second finds X through the
// parents the bot recorded itself.
import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { Action } from "document-model";
import { afterEach, describe, expect, it } from "vitest";
import { ROSTERS } from "../../tests/harness/operations/documents.js";
import {
  ALICE,
  ALICE_KEY,
  BOT_ADDRESS,
  BOT_KEY,
  fixture,
} from "../../tests/harness/operations/fixtures.js";
import { up } from "./processor.js";
import { AutomationService, type AutomationDB } from "./service.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

async function setup() {
  const parents = new Map<string, string | null>([
    ["r1", null],
    ["r2", "r1"],
    ["r3", "r2"],
    ["r4", "r3"],
    ["s1", null],
    ["s2", "s1"],
    ["s3", "s2"],
    ["s4", "s3"],
    ["x", null],
  ]);
  // Every chain was built at 09:00; the offline edits come at 10:00 and 10:05.
  // Each ticket's latest SET_PARENT in its operations.
  const changes = new Map<
    string,
    { id: string; timestampUtcMs: string; parentId: string | null }
  >(
    [...parents].map(([id, parentId]) => [
      id,
      {
        id: `${id}@09:00`,
        timestampUtcMs: "2026-03-01T09:00:00.000Z",
        parentId,
      },
    ]),
  );
  const sent: { documentId: string; type: string; input: unknown }[] = [];
  db ??= createTestRelationalDb();
  const store = await db.createNamespace<AutomationDB>("Automation");
  await up(store);
  const service = new AutomationService(
    store,
    {
      execute: (documentId: string, _branch: string, actions: Action[]) => {
        for (const action of actions)
          sent.push({ documentId, type: action.type, input: action.input });
        return Promise.resolve();
      },
    },
    {
      hostKey: BOT_KEY,
      workspaceOfProject: () => Promise.resolve("w1"),
      info: () =>
        Promise.resolve({
          bot: { current: BOT_KEY, former: [] },
          botAddresses: [BOT_ADDRESS.toLowerCase()],
          rosters: ROSTERS,
          agentKeys: [],
        }),
    },
    {
      ticketsInStatus: () => Promise.resolve([]),
      ticketsWithLabel: () => Promise.resolve([]),
      relationsTo: () => Promise.resolve([]),
      childrenOf: () => Promise.resolve([]),
      archiveCandidates: () => Promise.resolve([]),
      ticketsInCycle: () => Promise.resolve([]),
      ticketsInInitiative: () => Promise.resolve([]),
    },
    {
      project: () => Promise.resolve(undefined),
      parentOf: (id) => Promise.resolve(parents.get(id)),
      lastParentChange: (id) => Promise.resolve(changes.get(id)),
      agentWasSet: () => Promise.resolve(false),
    },
  );
  /** A SET_PARENT as the owner stores it: the documents show it at once. */
  const setParent = (id: string, parentId: string, at: string) => {
    parents.set(id, parentId);
    changes.set(id, { id: `${id}@${at}`, timestampUtcMs: at, parentId });
    return fixture({
      documentId: id,
      documentType: "ticket-landia/ticket",
      type: "SET_PARENT",
      input: { parentId },
      at,
      signer: { address: ALICE, appKey: ALICE_KEY },
      state: { projectId: "p1", parentId },
      scopes: { header: { revision: { auth: 10 } } },
    });
  };
  // The bot saw the chains being built.
  for (const [id, parentId] of parents)
    if (parentId)
      await service.onOperations([
        setParent(id, parentId, "2026-03-01T09:00:00.000Z"),
      ]);
  /** A SET_PARENT that reached the operations before the documents show it. */
  const logOnly = (id: string, parentId: string | null, at: string) =>
    changes.set(id, { id: `${id}@${at}`, timestampUtcMs: at, parentId });
  return { service, sent, setParent, logOnly };
}

const cleared = (
  sent: { documentId: string; type: string; input: unknown }[],
) =>
  sent.map(({ documentId, type, input }) => {
    const { parentId, reason } = input as {
      parentId?: string | null;
      reason?: string;
    };
    return [documentId, type, parentId, reason];
  });

describe("a chain deeper than 8 levels", () => {
  it("clears the later SET_PARENT's parent when the deeper edit arrives second", async () => {
    const { service, sent, setParent } = await setup();
    const laptop = setParent("s1", "r4", "2026-03-01T10:00:00.000Z");
    const desktop = setParent("x", "s4", "2026-03-01T10:05:00.000Z");
    await service.onOperations([laptop, desktop, desktop]);
    expect(cleared(sent)).toEqual([["x", "SET_PARENT", null, "DEPTH"]]);
  });

  it("clears the later SET_PARENT's parent when the upper edit arrives second", async () => {
    const { service, sent, setParent } = await setup();
    const desktop = setParent("x", "s4", "2026-03-01T10:05:00.000Z");
    // The laptop's edit is not in the documents yet when X's check runs.
    await service.onOperations([desktop]);
    expect(sent).toEqual([]);
    const laptop = setParent("s1", "r4", "2026-03-01T10:00:00.000Z");
    await service.onOperations([laptop, laptop]);
    expect(cleared(sent)).toEqual([["x", "SET_PARENT", null, "DEPTH"]]);
  });

  it("leaves a chain of exactly 8 levels alone", async () => {
    const { service, sent, setParent } = await setup();
    await service.onOperations([
      setParent("s1", "r4", "2026-03-01T10:00:00.000Z"),
    ]);
    expect(sent).toEqual([]);
  });
});

describe("a parent loop made offline", () => {
  it("clears the later SET_PARENT's parent once, though the documents still show the loop after the bot's clear", async () => {
    const { service, sent, setParent, logOnly } = await setup();
    const laptop = setParent("x", "r1", "2026-03-01T10:00:00.000Z");
    const desktop = setParent("r1", "x", "2026-03-01T10:05:00.000Z");
    await service.onOperations([laptop, desktop]);
    expect(cleared(sent)).toEqual([["r1", "SET_PARENT", null, "LOOP"]]);
    // The bot's clear is in R1's operations; R1's document still names X.
    logOnly("r1", null, "2026-03-01T10:06:00.000Z");
    await service.onOperations([laptop]);
    expect(cleared(sent)).toEqual([["r1", "SET_PARENT", null, "LOOP"]]);
  });
});
