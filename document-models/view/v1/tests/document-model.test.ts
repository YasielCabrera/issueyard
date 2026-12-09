import { describe, expect, it } from "vitest";
import { ViewV1 } from "../../index.js";

describe("View v1", () => {
  it("creates a document with the placeholder initial state", () => {
    const document = ViewV1.utils.createDocument();
    expect(document.header.documentType).toBe("issueyard/view");
    expect(document.state.global.name).toBe("");
  });
});
