// @vitest-environment happy-dom
// The "Sign in again" banner (12 §4.4) against the SDK's own Renown instance
// and the Renown double, signing in as the desktop does: the page stays open
// while the person finishes in their browser (04 "Expiry").
import {
  bindPHStoreToWindow,
  createPHStore,
  setRenown,
  setRenownUrl,
} from "@powerhousedao/reactor-browser";
import {
  BaseRenownBuilder,
  RenownMemoryStorage,
  type Renown,
} from "@renown/sdk/node";
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TestClock } from "../../tests/harness/clock/index.js";
import {
  RenownDouble,
  type TestIdentity,
} from "../../tests/harness/renown/index.js";
import { RENEW_LEAD_MS, RETRY_MS } from "../lib/credential-renewal.js";
import { useCredentialRenewal } from "../lib/use-credential-renewal.js";
import { t } from "../strings/index.js";
import { CredentialBanner } from "./credential-banner.js";

const HALF_A_DAY = 0.5;

let double: RenownDouble;
let alice: TestIdentity;
let renown: Renown;

/** Signs alice in with a credential that is due for renewal already. */
beforeEach(async () => {
  double = await RenownDouble.start({ lifetimeDays: 7 });
  double.account("alice");
  alice = await double.identity("alice", "user", { lifetimeDays: HALF_A_DAY });
  renown = await new BaseRenownBuilder("issueyard")
    .withBaseUrl(double.url)
    .withCrypto(alice.crypto)
    .withStorage(new RenownMemoryStorage())
    .build();
  await renown.login(alice.did);
  bindPHStoreToWindow(createPHStore());
  setRenownUrl(double.url);
  setRenown(renown);
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  await double.stop();
});

const expiry = () => Date.parse(renown.user?.credential?.expirationDate ?? "");
const banner = () => screen.queryByText(t("banner.renewalFailed"));

describe("the expiring sign-in banner", () => {
  it("stays until the person has signed in again, then goes away without a reload", async () => {
    const openExternal = vi.fn((_url: string) => Promise.resolve());
    vi.stubGlobal("phDesktop", { openExternal });
    render(<CredentialBanner />);
    const before = expiry();
    await userEvent.click(
      await screen.findByRole("button", { name: t("banner.signInAgain") }),
    );
    expect(openExternal).toHaveBeenCalledOnce();
    expect(banner()).not.toBeNull();

    await double.approveConsole(openExternal.mock.calls[0][0], "alice");
    // The SDK polls the sign-in session every 500 ms.
    await waitFor(() => expect(expiry()).toBeGreaterThan(before), {
      timeout: 5_000,
    });
    await waitFor(() => expect(banner()).toBeNull());
  });

  it("stays when the new credential is due for renewal too", async () => {
    render(<CredentialBanner />);
    await waitFor(() => expect(banner()).not.toBeNull());
    const before = expiry();
    await double.issue(alice.wallet, alice.appKey, alice.appName, {
      lifetimeDays: 2 * HALF_A_DAY,
    });
    const lookups = double.lookups.length;
    await act(() => renown.login(alice.did));
    expect(expiry()).toBeGreaterThan(before);
    // The sign-in's own lookup, then the renewal's for the new credential.
    await waitFor(() =>
      expect(double.lookups.length).toBeGreaterThanOrEqual(lookups + 2),
    );
    await waitFor(() => expect(banner()).not.toBeNull());
  });

  it("comes back when the new credential nears its own expiry", async () => {
    const clock = new TestClock(Date.now());
    const { result } = renderHook(() => useCredentialRenewal(clock));
    await waitFor(() => expect(result.current).toBe("failed"));

    await double.issue(alice.wallet, alice.appKey, alice.appName);
    await act(() => renown.login(alice.did));
    await waitFor(() => expect(result.current).toBe("current"));

    while (clock.nowMs() < expiry() - RENEW_LEAD_MS) {
      expect(result.current).toBe("current");
      await act(() => {
        clock.advance(RETRY_MS);
        return Promise.resolve();
      });
    }
    await waitFor(() => expect(result.current).toBe("failed"));
  });
});
