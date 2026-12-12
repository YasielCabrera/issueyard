import { describe, expect, it } from "vitest";
import { ALICE, AT } from "../../../shared/testing.js";
import { AccountV2, AccountV3, accountUpgradeManifest } from "../../index.js";

describe("Account v3", () => {
  it("creates a document with no display name", () => {
    const document = AccountV3.utils.createDocument();
    expect(document.header.documentType).toBe("issueyard/account");
    expect(document.state.global.displayName).toBeNull();
  });
});

describe("Account v2 to v3", () => {
  it("upgrades a stored v2 document to a null display name and keeps the rest", () => {
    const v2 = AccountV2.reducer(
      AccountV2.utils.createDocument(),
      AccountV2.actions.initAccount({
        address: ALICE,
        homeUrl: "http://127.0.0.1:4001",
        at: AT,
      }),
    );
    const upgraded = accountUpgradeManifest.upgrades.v3.upgradeReducer(
      v2 as never,
      {} as never,
    ) as unknown as ReturnType<typeof AccountV3.utils.createDocument>;
    expect(upgraded.state.global).toStrictEqual({
      ...v2.state.global,
      displayName: null,
    });
    expect(upgraded.initialState.global).toStrictEqual({
      ...v2.initialState.global,
      displayName: null,
    });
  });

  it("accepts SET_DISPLAY_NAME on the upgraded document", () => {
    const v2 = AccountV2.utils.createDocument();
    const upgraded = accountUpgradeManifest.upgrades.v3.upgradeReducer(
      v2 as never,
      {} as never,
    ) as unknown as ReturnType<typeof AccountV3.utils.createDocument>;
    const named = AccountV3.reducer(
      upgraded,
      AccountV3.actions.setDisplayName({ displayName: "Maya", at: AT }),
    );
    expect(named.state.global.displayName).toBe("Maya");
  });
});
