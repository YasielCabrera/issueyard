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
import {
  AutomationService,
  type AutomationDB,
  type IndexLookups,
} from "./service.js";

let db: IRelationalDb | undefined;

afterEach(async () => {
  await db?.destroy();
  db = undefined;
});

const workspace = {
  bot: { current: BOT_KEY, former: [] },
  botAddresses: [BOT_ADDRESS.toLowerCase()],
  rosters: ROSTERS,
  agentKeys: [],
};

function setup(lookups: Partial<IndexLookups>, hostKey = BOT_KEY) {
  const sent: {
    documentId: string;
    type: string;
    input: Record<string, unknown>;
  }[] = [];
  return {
    sent,
    service: async () => {
      db ??= createTestRelationalDb();
      const store = await db.createNamespace<AutomationDB>("Automation");
      await up(store);
      return new AutomationService(
        store,
        {
          execute: (documentId: string, _branch: string, actions: Action[]) => {
            for (const action of actions)
              sent.push({
                documentId,
                type: action.type,
                input: action.input as Record<string, unknown>,
              });
            return Promise.resolve();
          },
        },
        {
          hostKey,
          workspaceOfProject: () => Promise.resolve("w1"),
          info: () => Promise.resolve(workspace),
        },
        {
          ticketsInStatus: () => Promise.resolve([]),
          ticketsWithLabel: () => Promise.resolve([]),
          relationsTo: () => Promise.resolve([]),
          childrenOf: () => Promise.resolve([]),
          archiveCandidates: () => Promise.resolve([]),
          ticketsInCycle: () => Promise.resolve([]),
          ticketsInInitiative: () => Promise.resolve([]),
          ...lookups,
        },
        {
          project: () => Promise.resolve(undefined),
          parentOf: () => Promise.resolve(undefined),
          lastParentChange: () => Promise.resolve(undefined),
          agentWasSet: () => Promise.resolve(false),
        },
      );
    },
  };
}

const signer = { address: ALICE, appKey: ALICE_KEY };
const deleteCycle = (error?: string) =>
  fixture({
    documentId: "p1",
    documentType: "ticket-landia/project",
    type: "DELETE_CYCLE",
    input: { id: "c1" },
    signer,
    error,
    state: { workspaceId: "w1" },
    scopes: { header: { revision: { auth: 3 } } },
  });
const deleteInitiative = () =>
  fixture({
    documentId: "i1",
    documentType: "ticket-landia/initiative",
    type: "DELETE_DOCUMENT",
    scope: "document",
    input: { documentId: "i1" },
    signer,
  });

const members = (ids: string[]) => ids.map((id) => ({ id, project_id: "p1" }));

describe("planning cleanup", () => {
  // AC 09-8
  it("clears the cycle of every ticket in it in one run, once per deleting operation", async () => {
    const { sent, service } = setup({
      ticketsInCycle: (projectId, cycleId) =>
        Promise.resolve(
          projectId === "p1" && cycleId === "c1"
            ? members(["t1", "t2", "t3"])
            : [],
        ),
    });
    const automation = await service();
    const deletion = deleteCycle();
    await automation.onOperations([deletion, deletion]);
    expect(
      sent.map(({ documentId, type, input }) => [
        documentId,
        type,
        input.cycleId,
      ]),
    ).toEqual([
      ["t1", "SET_CYCLE", null],
      ["t2", "SET_CYCLE", null],
      ["t3", "SET_CYCLE", null],
    ]);
  });

  // AC 09-8
  it("clears the initiative of every ticket when the initiative document is deleted", async () => {
    const { sent, service } = setup({
      ticketsInInitiative: (id) =>
        Promise.resolve(id === "i1" ? members(["t1", "t2"]) : []),
    });
    const automation = await service();
    const deletion = deleteInitiative();
    await automation.onOperations([deletion, deletion]);
    expect(
      sent.map(({ documentId, type, input }) => [
        documentId,
        type,
        input.initiativeId,
      ]),
    ).toEqual([
      ["t1", "SET_INITIATIVE", null],
      ["t2", "SET_INITIATIVE", null],
    ]);
  });

  it("does nothing on a Switchboard that doesn't own the workspace, or for a failed delete", async () => {
    const lookups: Partial<IndexLookups> = {
      ticketsInCycle: () => Promise.resolve(members(["t1"])),
      ticketsInInitiative: () => Promise.resolve(members(["t1"])),
    };
    const replica = setup(lookups, "did:key:replica");
    await (
      await replica.service()
    ).onOperations([deleteCycle(), deleteInitiative()]);
    expect(replica.sent).toEqual([]);
    const owner = setup(lookups);
    await (await owner.service()).onOperations([deleteCycle("CycleNotFound")]);
    expect(owner.sent).toEqual([]);
  });
});
