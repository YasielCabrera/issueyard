import { describe, expect, it } from "vitest";
import { DashboardV1 } from "../../index.js";

describe("Dashboard v1", () => {
  it("creates a document with the placeholder initial state", () => {
    const document = DashboardV1.utils.createDocument();
    expect(document.header.documentType).toBe("ticket-landia/dashboard");
    expect(document.state.global.name).toBe("");
    expect(document.state.global.layoutRevision).toBe(0);
    expect(document.state.global.widgets).toEqual([]);
  });
});
