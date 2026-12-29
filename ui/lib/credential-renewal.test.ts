// AC 04-1: the credential renews before it expires, on the clock seam. The
// Renown instance is the SDK's own, signed in against the Renown double as
// Connect's redirect sign-in leaves it.
import {
  BaseRenownBuilder,
  RenownMemoryStorage,
  type Renown,
} from "@renown/sdk/node";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { TestClock } from "../../tests/harness/clock/index.js";
import {
  RenownDouble,
  type TestIdentity,
} from "../../tests/harness/renown/index.js";
import {
  RENEW_LEAD_MS,
  RETRY_MS,
  scheduleRenewal,
  type RenewalStatus,
} from "./credential-renewal.js";
import { fetchLatestExpiry } from "./use-credential-renewal.js";

const DAY = 24 * 60 * 60 * 1000;

describe("credential renewal", () => {
  let double: RenownDouble;
  let alice: TestIdentity;
  let renown: Renown;
  let clock: TestClock;
  let statuses: RenewalStatus[];
  let cancel: () => void;

  beforeEach(async () => {
    double = await RenownDouble.start({ lifetimeDays: 7 });
    alice = await double.identity("alice", "user");
    renown = await new BaseRenownBuilder("issueyard")
      .withBaseUrl(double.url)
      .withCrypto(alice.crypto)
      .withStorage(new RenownMemoryStorage())
      .build();
    await renown.login(alice.did);
    clock = new TestClock(Date.now());
    statuses = [];
    cancel = scheduleRenewal({
      clock,
      expiresAt: () => renown.user?.credential?.expirationDate,
      fetchLatest: () =>
        fetchLatestExpiry(
          double.url,
          { address: alice.address, chainId: 1 },
          alice.appKey,
        ),
      adopt: async () => {
        await renown.login(alice.did);
      },
      onStatus: (status) => statuses.push(status),
    });
  });

  afterEach(async () => {
    cancel();
    await double.stop();
  });

  const expiry = () =>
    Date.parse(renown.user?.credential?.expirationDate ?? "");
  /** Moves the clock by whole hours, letting each renewal's requests finish. */
  async function advance(ms: number) {
    for (let moved = 0; moved < ms; moved += RETRY_MS) {
      clock.advance(Math.min(RETRY_MS, ms - moved));
      if (!clock.pendingCount())
        await expect
          .poll(() => clock.pendingCount(), { interval: 5, timeout: 5000 })
          .toBeGreaterThan(0);
    }
  }

  it("asks Renown nothing until the day before expiry, then adopts the newer credential", async () => {
    const first = expiry();
    const lookups = double.lookups.length;
    await advance(7 * DAY - RENEW_LEAD_MS - RETRY_MS);
    expect(double.lookups.length).toBe(lookups);

    // The person signed in at Renown again, which issued a new credential.
    await double.issue(alice.wallet, alice.appKey, alice.appName, {
      lifetimeDays: 14,
    });
    await advance(2 * RETRY_MS);
    expect(expiry()).toBeGreaterThan(first);
    expect(expiry() - clock.nowMs()).toBeGreaterThan(7 * DAY);
    expect(statuses).toEqual(["current"]);
    expect(renown.user?.address.toLowerCase()).toBe(alice.address);
  });

  it("reports a failed renewal when Renown has nothing newer, and keeps the user signed in", async () => {
    await advance(7 * DAY - RENEW_LEAD_MS + RETRY_MS);
    expect(new Set(statuses)).toEqual(new Set(["failed"]));
    expect(renown.user?.address.toLowerCase()).toBe(alice.address);
  });

  it("goes on asking after a failed renewal, and adopts a credential issued since", async () => {
    await advance(7 * DAY - RENEW_LEAD_MS + RETRY_MS);
    expect(statuses.at(-1)).toBe("failed");
    const first = expiry();
    await double.issue(alice.wallet, alice.appKey, alice.appName, {
      lifetimeDays: 14,
    });
    await advance(2 * RETRY_MS);
    expect(expiry()).toBeGreaterThan(first);
    expect(statuses.at(-1)).toBe("current");
  });

  it("reports the expiry when the credential runs out, also while Renown can't be reached", async () => {
    await double.goOffline();
    await advance(7 * DAY - RETRY_MS);
    expect(statuses).toEqual([]);
    await advance(2 * RETRY_MS);
    expect(new Set(statuses)).toEqual(new Set(["expired"]));
  });

  it("retries hourly while Renown can't be reached, and renews once it can", async () => {
    const first = expiry();
    await double.goOffline();
    await advance(7 * DAY - RENEW_LEAD_MS + 3 * RETRY_MS);
    expect(statuses).toEqual([]);
    expect(renown.user?.address.toLowerCase()).toBe(alice.address);

    await double.goOnline();
    await double.issue(alice.wallet, alice.appKey, alice.appName, {
      lifetimeDays: 14,
    });
    await advance(RETRY_MS);
    expect(statuses).toEqual(["current"]);
    expect(expiry()).toBeGreaterThan(first);
  });

  it("reports a credential that runs out while it asks Renown", async () => {
    cancel();
    const seen: RenewalStatus[] = [];
    clock.advance(expiry() - clock.nowMs() - 1);
    cancel = scheduleRenewal({
      clock,
      expiresAt: () => renown.user?.credential?.expirationDate,
      fetchLatest: () => {
        clock.advance(1);
        return Promise.resolve({ reachable: false });
      },
      adopt: () => Promise.resolve(),
      onStatus: (status) => seen.push(status),
    });
    if (!clock.pendingCount())
      await expect
        .poll(() => clock.pendingCount(), { interval: 5, timeout: 5000 })
        .toBeGreaterThan(0);
    clock.advance(1);
    expect(seen).toContain("expired");
  });
});
