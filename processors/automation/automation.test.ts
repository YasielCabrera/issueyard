import { describe, expect, it } from "vitest";
import { issuePolicy } from "../../document-models/issue/policy.js";
import {
  automationService,
  type Sent,
} from "../../tests/harness/operations/automation-world.js";
import { ROSTERS } from "../../tests/harness/operations/documents.js";
import {
  ALICE,
  ALICE_KEY,
  BOT_ADDRESS,
  fixture,
} from "../../tests/harness/operations/fixtures.js";

const memberIssue = (
  policy: { grants: unknown[]; creator?: unknown },
  id = "t1",
) =>
  fixture({
    documentId: id,
    documentType: "issueyard/issue",
    type: "INIT_ISSUE",
    signer: { address: ALICE, appKey: ALICE_KEY },
    state: { projectId: "p1" },
    scopes: { auth: policy, header: { revision: { auth: 0 } } },
  });

describe("automation", () => {
  // AC 04-17
  it("adopts a member's issue born with the template once, before any other auth operation", async () => {
    const sent: Sent[] = [];
    const instances = [
      await automationService({ sent }),
      await automationService({ sent }),
      await automationService({ sent }),
    ];
    const policy = issuePolicy(ROSTERS, BOT_ADDRESS);
    const created = memberIssue(policy);
    for (const { service } of instances) {
      await service.onOperations([created]);
      await service.onOperations([created]);
    }
    const grants = policy.grants.filter((grant) => "group" in grant.principal);
    expect(sent.map((s) => s.type)).toEqual(grants.map(() => "SET_GRANT"));
    expect(sent.map((s) => (s.input.grant as { id: string }).id)).toEqual(
      grants.map((g) => g.id),
    );
    expect(new Set(sent.map((s) => s.documentId))).toEqual(new Set(["t1"]));
  });

  it("leaves an off-template issue and a workspace it doesn't own unadopted", async () => {
    const policy = issuePolicy(ROSTERS, BOT_ADDRESS);
    const owner = await automationService();
    await owner.service.onOperations([
      memberIssue(
        { grants: policy.grants, creator: { address: ALICE } },
        "creator",
      ),
      memberIssue({ grants: policy.grants.slice(2) }, "fewer"),
    ]);
    expect(owner.sent).toEqual([]);
    const replica = await automationService({ hostKey: "did:key:replica" });
    await replica.service.onOperations([memberIssue(policy)]);
    expect(replica.sent).toEqual([]);
  });

  it("moves a deleted status's issues to its replacement and removes a deleted label", async () => {
    const { sent, service } = await automationService({
      lookups: {
        issuesInStatus: () =>
          Promise.resolve([
            { id: "t1", sort_key: "a1" },
            { id: "t2", sort_key: "a2" },
          ]),
        issuesWithLabel: () => Promise.resolve([{ id: "t3" }]),
      },
    });
    const deletion = fixture({
      documentId: "p1",
      documentType: "issueyard/project",
      type: "DELETE_STATUS",
      input: { id: "review", reassignTo: "progress" },
      signer: { address: ALICE, appKey: ALICE_KEY },
      state: { workspaceId: "w1" },
      scopes: { header: { revision: { auth: 3 } } },
    });
    const label = fixture({
      documentId: "p1",
      documentType: "issueyard/project",
      type: "DELETE_LABEL",
      input: { id: "bug" },
      signer: { address: ALICE, appKey: ALICE_KEY },
      state: { workspaceId: "w1" },
      scopes: { header: { revision: { auth: 3 } } },
    });
    await service.onOperations([deletion, deletion, label]);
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

  it("removes relations to a deleted issue and clears its children's parent", async () => {
    const { sent, service } = await automationService({
      lookups: {
        relationsTo: () =>
          Promise.resolve([{ issue_id: "t2", id: "r1", project_id: "p1" }]),
        childrenOf: () => Promise.resolve([{ id: "t3", project_id: "p1" }]),
      },
    });
    const deleted = fixture({
      documentId: "t1",
      documentType: "issueyard/issue",
      type: "DELETE_DOCUMENT",
      scope: "document",
      input: { documentId: "t1" },
    });
    await service.onOperations([deleted, deleted]);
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
