import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { Action } from "document-model";
import { afterEach, describe, expect, it } from "vitest";
import { ticketPolicy } from "../../document-models/ticket/policy.js";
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
  type Documents,
  type IndexLookups,
} from "./service.js";
import { systemClock, type Clock } from "../shared/index.js";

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

function setup(
  lookups: Partial<IndexLookups> = {},
  hostKey = BOT_KEY,
  documents: Partial<Documents> = {},
  clock: Clock = systemClock,
) {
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
          ...documents,
        },
        clock,
      );
    },
  };
}

const memberTicket = (
  policy: { grants: unknown[]; creator?: unknown },
  id = "t1",
) =>
  fixture({
    documentId: id,
    documentType: "ticket-landia/ticket",
    type: "INIT_TICKET",
    signer: { address: ALICE, appKey: ALICE_KEY },
    state: { projectId: "p1" },
    scopes: { auth: policy, header: { revision: { auth: 0 } } },
  });

describe("automation", () => {
  // AC 04-17
  it("adopts a member's ticket born with the template once, before any other auth operation", async () => {
    const { sent, service } = setup();
    const instances = [await service(), await service(), await service()];
    const policy = ticketPolicy(ROSTERS, BOT_ADDRESS);
    const created = memberTicket(policy);
    for (const instance of instances) {
      await instance.onOperations([created]);
      await instance.onOperations([created]);
    }
    const grants = policy.grants.filter((grant) => "group" in grant.principal);
    expect(sent.map((s) => s.type)).toEqual(grants.map(() => "SET_GRANT"));
    expect(sent.map((s) => (s.input.grant as { id: string }).id)).toEqual(
      grants.map((g) => g.id),
    );
    expect(new Set(sent.map((s) => s.documentId))).toEqual(new Set(["t1"]));
  });

  it("leaves an off-template ticket and a workspace it doesn't own unadopted", async () => {
    const policy = ticketPolicy(ROSTERS, BOT_ADDRESS);
    const owner = setup();
    const automation = await owner.service();
    await automation.onOperations([
      memberTicket(
        { grants: policy.grants, creator: { address: ALICE } },
        "creator",
      ),
      memberTicket({ grants: policy.grants.slice(2) }, "fewer"),
    ]);
    expect(owner.sent).toEqual([]);
    const replica = setup({}, "did:key:replica");
    await (await replica.service()).onOperations([memberTicket(policy)]);
    expect(replica.sent).toEqual([]);
  });

  it("moves a deleted status's tickets to its replacement and removes a deleted label", async () => {
    const { sent, service } = setup({
      ticketsInStatus: () =>
        Promise.resolve([
          { id: "t1", sort_key: "a1" },
          { id: "t2", sort_key: "a2" },
        ]),
      ticketsWithLabel: () => Promise.resolve([{ id: "t3" }]),
    });
    const automation = await service();
    const deletion = fixture({
      documentId: "p1",
      documentType: "ticket-landia/project",
      type: "DELETE_STATUS",
      input: { id: "review", reassignTo: "progress" },
      signer: { address: ALICE, appKey: ALICE_KEY },
      state: { workspaceId: "w1" },
      scopes: { header: { revision: { auth: 3 } } },
    });
    const label = fixture({
      documentId: "p1",
      documentType: "ticket-landia/project",
      type: "DELETE_LABEL",
      input: { id: "bug" },
      signer: { address: ALICE, appKey: ALICE_KEY },
      state: { workspaceId: "w1" },
      scopes: { header: { revision: { auth: 3 } } },
    });
    await automation.onOperations([deletion, deletion, label]);
    expect(
      sent.map(({ documentId, type, input }) => [
        documentId,
        type,
        input.statusId ?? input.labelId,
        input.reason ?? null,
      ]),
    ).toEqual([
      ["t1", "SET_STATUS", "progress", "STATUS_DELETED"],
      ["t2", "SET_STATUS", "progress", "STATUS_DELETED"],
      ["t3", "REMOVE_LABEL", "bug", null],
    ]);
  });

  it("removes relations to a deleted ticket and clears its children's parent", async () => {
    const { sent, service } = setup({
      relationsTo: () =>
        Promise.resolve([{ ticket_id: "t2", id: "r1", project_id: "p1" }]),
      childrenOf: () => Promise.resolve([{ id: "t3", project_id: "p1" }]),
    });
    const deleted = fixture({
      documentId: "t1",
      documentType: "ticket-landia/ticket",
      type: "DELETE_DOCUMENT",
      scope: "document",
      input: { documentId: "t1" },
    });
    const automation = await service();
    await automation.onOperations([deleted, deleted]);
    expect(
      sent.map(({ documentId, type, input }) => [
        documentId,
        type,
        input.id ?? input.parentId,
      ]),
    ).toEqual([
      ["t2", "REMOVE_RELATION", "r1"],
      ["t3", "SET_PARENT", null],
    ]);
  });
});
