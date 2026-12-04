import { describe, expect, it } from "vitest";
import { PlanV1 } from "../../index.js";

describe("Plan v1", () => {
  it("creates a document with the placeholder initial state", () => {
    const document = PlanV1.utils.createDocument();
    expect(document.header.documentType).toBe("ticket-landia/plan");
    expect(document.state.global.ticketId).toBe("");
    expect(document.state.global.revision).toBe(0);
    expect(document.state.global.number).toBeNull();
  });
});
