import { describe, expect, it } from "vitest";
import { ALICE, AT } from "../../../shared/testing.js";
import { AccountV1, accountUpgradeManifest } from "../../index.js";

describe("Account v1 to v2", () => {
  it("upgrades a stored v1 document and keeps its state", () => {
    const v1 = AccountV1.reducer(
      AccountV1.utils.createDocument(),
      AccountV1.actions.initAccount({
        address: ALICE,
        homeUrl: "http://127.0.0.1:4001",
        at: AT,
      }),
    );
    const upgraded = accountUpgradeManifest.upgrades.v2.upgradeReducer(
      v1 as never,
      {} as never,
    ) as typeof v1;
    expect(upgraded.state.global).toStrictEqual(v1.state.global);
    expect(upgraded.initialState.global).toStrictEqual(v1.initialState.global);
  });
});
