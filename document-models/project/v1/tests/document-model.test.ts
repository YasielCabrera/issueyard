import { describe, expect, it } from "vitest";
import { ProjectV1 } from "../../index.js";

describe("Project v1", () => {
  it("creates a document with the placeholder initial state", () => {
    const document = ProjectV1.utils.createDocument();
    expect(document.header.documentType).toBe("ticket-landia/project");
    expect(document.state.global.key).toBe("");
  });
});
