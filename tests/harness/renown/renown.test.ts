import { createRenownTrustPolicy } from "@renown/sdk/trust";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { RenownDouble } from "./index.js";

describe("Renown double", () => {
  let renown: RenownDouble;
  beforeAll(async () => {
    renown = await RenownDouble.start();
  });
  afterAll(async () => {
    await renown.stop();
  });

  it("answers the SDK's own trust policy: issued keys pass, others don't", async () => {
    const alice = await renown.identity("alice", "user");
    const stranger = await renown.identity("stranger", "agent", {
      issue: false,
    });
    const policy = createRenownTrustPolicy({ renownUrl: renown.url });
    const user = { address: alice.address, networkId: "eip155", chainId: 1 };
    expect(
      await policy.authorizeSigner(
        { user, app: { name: "x", key: alice.appKey } } as never,
        alice.appKey,
        "doc",
      ),
    ).toBe(true);
    expect(
      await policy.authorizeSigner(
        { user, app: { name: "x", key: stranger.appKey } } as never,
        stranger.appKey,
        "doc",
      ),
    ).toBe(false);
    expect(renown.lookups.map((lookup) => lookup.found)).toEqual([true, false]);
  });

  it("gives the same address to the same name", async () => {
    const first = await renown.identity("same", "bot");
    const second = await renown.identity("same", "bot");
    expect(first.address).toBe(second.address);
    expect(first.appKey).not.toBe(second.appKey);
  });
});
