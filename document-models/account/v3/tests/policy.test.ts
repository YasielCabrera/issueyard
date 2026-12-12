import { describe, expect, it } from "vitest";
import { ALICE, BOT } from "../../../shared/testing.js";
import { accountPolicy } from "../../policy.js";

describe("the account policy (04 The account document)", () => {
  it("lets the account set preferences and the home's bot run everything", () => {
    const { grants } = accountPolicy(ALICE, BOT);
    expect(grants.map((g) => [g.id, g.principal, g.capability])).toStrictEqual([
      ["iy1-account-read", { address: ALICE }, { can: "read" }],
      ["iy1-home-read", { address: BOT }, { can: "read" }],
      [
        "iy1-account-preferences",
        { address: ALICE },
        { can: "execute", scope: "global", operation: ["SET_PREFERENCE"] },
      ],
      ["iy1-home-everything", { address: BOT }, { can: "execute" }],
      [
        "iy1-auth-administrator",
        { address: BOT },
        { can: "execute", scope: "auth" },
      ],
    ]);
  });
});
