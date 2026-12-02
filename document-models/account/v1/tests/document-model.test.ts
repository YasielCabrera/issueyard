import { describe, expect, it } from "vitest";
import { AccountV1 } from "../../index.js";

describe("Account v1", () => {
  it("creates a document with the placeholder initial state", () => {
    const document = AccountV1.utils.createDocument();
    expect(document.header.documentType).toBe("ticket-landia/account");
    expect(document.state.global.preferences).toBe("{}");
  });
});
