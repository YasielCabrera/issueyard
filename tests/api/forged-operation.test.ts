import { describe, expect, it, vi } from "vitest";
import { up as allocatorUp } from "../../processors/allocator/migrations.js";
import type { AllocatorDB } from "../../processors/allocator/schema.js";
import { AllocatorService } from "../../processors/allocator/service.js";
import { IssueIndex } from "../../processors/issue-index/processor.js";
import type { DB as IndexDB } from "../../processors/issue-index/schema.js";
import { inboxWorld } from "../harness/inbox/index.js";
import {
  automationService,
  testDb,
} from "../harness/operations/automation-world.js";
import { documents } from "../harness/operations/documents.js";
import {
  ALICE,
  ALICE_KEY,
  BOT_ADDRESS,
  BOT_KEY,
} from "../harness/operations/fixtures.js";

// Each test builds several processors over a fresh database.
vi.setConfig({ testTimeout: 60_000 });

describe("forged operations", () => {
  // AC 02-5
  it("ignores a bot-only operation a member signs in every processor, and the index marks the document", async () => {
    const db = testDb();
    const docs = documents();
    const indexStore = await db.createNamespace<IndexDB>("IssueIndex");
    const index = new IssueIndex(
      "IssueIndex",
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
        botKeysOfProject: () =>
          Promise.resolve({ current: BOT_KEY, former: [] }),
      },
    );
    const { sent, service: automation } = await automationService();
    await index.onOperations([
      docs.initWorkspace(),
      docs.initProject("p1", "IY"),
    ]);
    const created = docs.initIssue("t1", "p1");
    await index.onOperations([created]);
    // The member's issue is adopted once; the forged operations add nothing.
    await automation.onOperations([created]);
    sent.length = 0;
    const forged = [
      docs.issueOp("t1", "ASSIGN_NUMBER", (s) => (s.number = 9), {
        input: { number: 9, projectId: "p1" },
        signer: { address: ALICE, appKey: ALICE_KEY },
      }),
      docs.issueOp("t1", "RENUMBER", (s) => (s.number = 10), {
        input: { number: 10, projectId: "p1", replaces: 9 },
        signer: { address: BOT_ADDRESS, appKey: "did:key:another-app" },
      }),
    ];
    for (const processor of [index, allocator, automation])
      await processor.onOperations(forged);
    expect(dispatched).toEqual([]);
    expect(sent).toEqual([]);
    const counters = await allocatorStore
      .selectFrom("issue_numbers")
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
        docs.initProject("p1", "IY"),
        docs.initIssue("t1", "p1"),
        docs.assignNumber("t1", 1),
      );
      const before = await store.selectFrom("projects").selectAll().execute();
      const raise = (signer: { address: string; appKey: string }) =>
        docs.projectOp(
          "p1",
          "RAISE_NUMBER_FLOOR",
          (s) => (s.numberFloor = 50),
          { number: 50 },
          signer,
        );
      const member = raise({ address: ALICE, appKey: ALICE_KEY });
      const otherKey = raise({ address: BOT_ADDRESS, appKey: "did:key:other" });
      const importedComment = docs.issueOp(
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
