import { describe, expect, it } from "vitest";
import { InitiativeV1 } from "../../index.js";

describe("Initiative v1", () => {
  it("creates a document with the placeholder initial state", () => {
    const document = InitiativeV1.utils.createDocument();
    expect(document.header.documentType).toBe("ticket-landia/initiative");
    expect(document.state.global.title).toBe("");
    expect(document.state.global.status).toBe("PLANNED");
    expect(document.state.global.priority).toBe("NONE");
  });
});
