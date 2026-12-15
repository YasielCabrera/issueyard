import { describe, expect, it } from "vitest";
import { IssueV2 } from "../../index.js";

describe("Issue v2", () => {
  it("creates a document with the placeholder initial state", () => {
    const document = IssueV2.utils.createDocument();
    expect(document.header.documentType).toBe("issueyard/issue");
    expect(document.state.global.title).toBe("");
  });
});
