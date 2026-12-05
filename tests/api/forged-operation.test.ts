import type { IRelationalDb } from "@powerhousedao/shared/processors";
import { createTestRelationalDb } from "@powerhousedao/shared/processors/testing";
import type { Action } from "document-model";
import { afterEach, describe, expect, it, vi } from "vitest";
import { up as allocatorUp } from "../../processors/allocator/migrations.js";
import type { AllocatorDB } from "../../processors/allocator/schema.js";
import { AllocatorService } from "../../processors/allocator/service.js";
import { up as automationUp } from "../../processors/automation/processor.js";
import {
  AutomationService,
  type AutomationDB,
} from "../../processors/automation/service.js";
import { TicketIndex } from "../../processors/ticket-index/processor.js";
import type { DB as IndexDB } from "../../processors/ticket-index/schema.js";
import { inboxWorld } from "../harness/inbox/index.js";
import { ROSTERS, documents } from "../harness/operations/documents.js";
import {
  ALICE,
  ALICE_KEY,
  BOT_ADDRESS,
  BOT_KEY,
} from "../harness/operations/fixtures.js";

// Each test builds several processors over a fresh database.
vi.setConfig({ testTimeout: 60_000 });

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

describe("forged operations", () => {
  // AC 02-5
  it("ignores a bot-only operation a member signs in every processor, and the index marks the document", async () => {
    db = createTestRelationalDb();
    const docs = documents();
    const indexStore = await db.createNamespace<IndexDB>("TicketIndex");
    const index = new TicketIndex(
      "TicketIndex",
      {},
      indexStore,
      "d",
      docs.resolver,
    );
    await index.initAndUpgrade();
    const allocatorStore = await db.createNamespace<AllocatorDB>("Allocator");
    await allocatorUp(allocatorStore);
    const dispatched: string[] = [];
    const allocator = new AllocatorService(
      allocatorStore,
      {
        execute: (_id, _b, actions) => (
          dispatched.push(...actions.map((a) => a.type)),
          Promise.resolve()
        ),
      },
      {
        hostKey: BOT_KEY,
        botKeysOfProject: () => Promise.resolve(workspace.bot),
      },
    );
    const sent: string[] = [];
    const automationStore =
      await db.createNamespace<AutomationDB>("Automation");
    await automationUp(automationStore);
    const none = () => Promise.resolve([]);
    const automation = new AutomationService(
      automationStore,
      {
        execute: (_id: string, _b: string, actions: Action[]) => {
          sent.push(...actions.map((a) => a.type));
          return Promise.resolve();
        },
      },
      {
        hostKey: BOT_KEY,
        workspaceOfProject: () => Promise.resolve("w1"),
        info: () => Promise.resolve(workspace),
      },
      {
        ticketsInStatus: none,
        ticketsWithLabel: none,
        relationsTo: none,
        childrenOf: none,
        archiveCandidates: none,
        ticketsInCycle: none,
        ticketsInInitiative: none,
      },
      {
        project: () => Promise.resolve(undefined),
        parentOf: () => Promise.resolve(undefined),
        lastParentChange: () => Promise.resolve(undefined),
        agentWasSet: () => Promise.resolve(false),
      },
    );
    await index.onOperations([
      docs.initWorkspace(),
      docs.initProject("p1", "TL"),
    ]);
    const created = docs.initTicket("t1", "p1");
    await index.onOperations([created]);
    // The member's ticket is adopted once; the forged operations add nothing.
    await automation.onOperations([created]);
    sent.length = 0;
    const forged = [
      docs.ticketOp("t1", "ASSIGN_NUMBER", (s) => (s.number = 9), {
        input: { number: 9, projectId: "p1" },
        signer: { address: ALICE, appKey: ALICE_KEY },
      }),
      docs.ticketOp("t1", "RENUMBER", (s) => (s.number = 10), {
        input: { number: 10, projectId: "p1", replaces: 9 },
        signer: { address: BOT_ADDRESS, appKey: "did:key:another-app" },
      }),
    ];
    for (const processor of [index, allocator, automation])
      await processor.onOperations(forged);
    expect(dispatched).toEqual([]);
    expect(sent).toEqual([]);
    const counters = await allocatorStore
      .selectFrom("ticket_numbers")
      .selectAll()
      .execute();
    expect(counters).toEqual([]);
    const flags = await indexStore
      .selectFrom("document_flags")
      .select(["document_id", "reason"])
      .execute();
    expect(flags).toEqual([{ document_id: "t1", reason: "FORGED_OPERATION" }]);
  });

  // AC 14-7
  it("changes no index row for a member's RAISE_NUMBER_FLOOR, marks the project and tells admins only", async () => {
    const docs = documents();
    const world = await inboxWorld({ docs });
    try {
      const { indexStore: store } = world;
      await world.deliver(
        docs.initWorkspace(),
        docs.initProject("p1", "TL"),
        docs.initTicket("t1", "p1"),
        docs.assignNumber("t1", 1),
      );
      const before = await store.selectFrom("projects").selectAll().execute();
      const raise = () =>
        docs.projectOp(
          "p1",
          "RAISE_NUMBER_FLOOR",
          (s) => (s.numberFloor = 50),
          {
            number: 50,
          },
        );
      const member = raise();
      (
        member.operation.action as {
          context: {
            signer: { app: { key: string }; user: { address: string } };
          };
        }
      ).context.signer = {
        user: { address: ALICE },
        app: { key: ALICE_KEY },
      };
      const otherKey = raise();
      (
        otherKey.operation.action as { context: { signer: unknown } }
      ).context.signer = {
        user: { address: BOT_ADDRESS, chainId: 1, networkId: "eip155" },
        app: { name: "x", key: "did:key:other" },
      };
      const importedComment = docs.ticketOp(
        "t1",
        "IMPORT_REMOTE_COMMENT",
        (s) =>
          (s.comments as unknown[]).push({
            id: "g1",
            body: "hello @bob",
            deletedAt: null,
            internal: false,
            author: { address: ALICE, appKey: ALICE_KEY, githubLogin: "x" },
          }),
        { input: { id: "g1" }, signer: { address: ALICE, appKey: ALICE_KEY } },
      );
      await world.deliver(member, otherKey, importedComment);
      const projects = await store.selectFrom("projects").selectAll().execute();
      expect(projects).toEqual(before);
      expect(
        await store
          .selectFrom("document_flags")
          .select(["document_id", "reason"])
          .orderBy("document_id")
          .execute(),
      ).toEqual([
        { document_id: "p1", reason: "FORGED_OPERATION" },
        { document_id: "t1", reason: "FORGED_OPERATION" },
      ]);
      const notified = await world.rows();
      expect(notified.map((row) => [row.address, row.type])).toEqual([
        [ALICE, "forged_operation"],
        [ALICE, "forged_operation"],
        [ALICE, "forged_operation"],
      ]);
    } finally {
      await world.close();
    }
  });
});
