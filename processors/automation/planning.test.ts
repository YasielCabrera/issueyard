import { describe, expect, it } from "vitest";
import { automationService } from "../../tests/harness/operations/automation-world.js";
import {
  ALICE,
  ALICE_KEY,
  fixture,
} from "../../tests/harness/operations/fixtures.js";
import type { IndexLookups } from "./service.js";

const signer = { address: ALICE, appKey: ALICE_KEY };
const deleteCycle = (error?: string) =>
  fixture({
    documentId: "p1",
    documentType: "issueyard/project",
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
    documentType: "issueyard/initiative",
    type: "DELETE_DOCUMENT",
    scope: "document",
    input: { documentId: "i1" },
    signer,
  });

const members = (ids: string[]) => ids.map((id) => ({ id, project_id: "p1" }));

describe("planning cleanup", () => {
  // AC 09-8
  it("clears the cycle of every issue in it in one run, once per deleting operation", async () => {
    const { sent, service } = await automationService({
      lookups: {
        issuesInCycle: (projectId, cycleId) =>
          Promise.resolve(
            projectId === "p1" && cycleId === "c1"
              ? members(["t1", "t2", "t3"])
              : [],
          ),
      },
    });
    const deletion = deleteCycle();
    await service.onOperations([deletion, deletion]);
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
  it("clears the initiative of every issue when the initiative document is deleted", async () => {
    const { sent, service } = await automationService({
      lookups: {
        issuesInInitiative: (id) =>
          Promise.resolve(id === "i1" ? members(["t1", "t2"]) : []),
      },
    });
    const deletion = deleteInitiative();
    await service.onOperations([deletion, deletion]);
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
      issuesInCycle: () => Promise.resolve(members(["t1"])),
      issuesInInitiative: () => Promise.resolve(members(["t1"])),
    };
    const replica = await automationService({
      lookups,
      hostKey: "did:key:replica",
    });
    await replica.service.onOperations([deleteCycle(), deleteInitiative()]);
    expect(replica.sent).toEqual([]);
    const owner = await automationService({ lookups });
    await owner.service.onOperations([deleteCycle("CycleNotFound")]);
    expect(owner.sent).toEqual([]);
  });
});
