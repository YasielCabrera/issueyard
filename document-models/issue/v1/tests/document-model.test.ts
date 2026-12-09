import { describe, expect, it } from "vitest";
import { IssueV1 } from "../../index.js";

describe("Issue v1", () => {
  it("creates a document with the placeholder initial state", () => {
    const document = IssueV1.utils.createDocument();
    expect(document.header.documentType).toBe("issueyard/issue");
    expect(document.state.global.title).toBe("");
  });
});
