import { describe, expect, it } from "vitest";
import { WorkspaceV1 } from "../../index.js";

describe("Workspace v1", () => {
  it("creates a document with the placeholder initial state", () => {
    const document = WorkspaceV1.utils.createDocument();
    expect(document.header.documentType).toBe("ticket-landia/workspace");
    expect(document.state.global.name).toBe("");
  });
});
