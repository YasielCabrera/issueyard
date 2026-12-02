import { describe, expect, it } from "vitest";
import { TicketV1 } from "../../index.js";

describe("Ticket v1", () => {
  it("creates a document with the placeholder initial state", () => {
    const document = TicketV1.utils.createDocument();
    expect(document.header.documentType).toBe("ticket-landia/ticket");
    expect(document.state.global.title).toBe("");
  });
});
