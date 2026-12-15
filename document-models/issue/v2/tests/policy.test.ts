import { describe, expect, it } from "vitest";
import { IssueV1, IssueV2 } from "../../index.js";
import { issueOperations } from "../../policy.js";

const actionTypes = (model: typeof IssueV1 | typeof IssueV2) =>
  (
    model.documentModel as unknown as {
      global: {
        specifications: {
          version: number;
          modules: { operations: { name: string }[] }[];
        }[];
      };
    }
  ).global.specifications
    .find((spec) => spec.version === model.version)!
    .modules.flatMap((module) => module.operations.map((op) => op.name))
    .map((name) => name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toUpperCase());

describe("the issue policy and version 2 (04 Roles as rosters)", () => {
  // Issues carry the policy they were born with, so a v1 issue upgraded to
  // v2 must not need an operation its stored grants don't name.
  it("adds no operation to version 1's, so stored grants still cover v2", () => {
    expect(actionTypes(IssueV2).sort()).toEqual(actionTypes(IssueV1).sort());
  });

  it("lets members set and clear agent sessions", () => {
    expect(issueOperations.member).toContain("SET_AGENT");
    expect(issueOperations.member).toContain("CLEAR_AGENT");
  });
});
