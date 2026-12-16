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
import { SignInNoticeProvider } from "../lib/sign-in-notice.js";
import { useCredentialRenewal } from "../lib/use-credential-renewal.js";
import { t } from "../strings/index.js";
import { AccountMenu } from "./account-menu.js";
import { CredentialBanner } from "./credential-banner.js";

const HALF_A_DAY = 0.5;
const DAY_MS = 24 * 60 * 60 * 1000;
/** The SDK polls the sign-in session every 500 ms. */
const POLLED = { timeout: 5_000 };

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
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  await double.stop();
});

const expiry = () => renown.user?.credential?.expirationDate ?? "";
const lifetimeMs = () => Date.parse(expiry()) - Date.now();
const expiring = () => screen.queryByText(/^Your sign-in expires /);
const button = (key: "banner.signInAgain" | "banner.dismiss") =>
  screen.findByRole("button", { name: t(key) });

function show() {
  return render(
    <SignInNoticeProvider>
      <CredentialBanner />
      <AccountMenu trigger={<button>{t("account.menu")}</button>} />
    </SignInNoticeProvider>,
  );
}

/** Puts a desktop shell around the page; `opened()` is Renown's page it opened last. */
function desktop() {
  const openExternal = vi.fn((_url: string) => Promise.resolve());
  vi.stubGlobal("phDesktop", { openExternal });
  return { openExternal, opened: () => openExternal.mock.lastCall?.[0] ?? "" };
}

/** Leaves alice with a credential that runs out in `ms`. */
async function signedInFor(ms: number) {
  double.revoke(alice.address, alice.appKey);
  await double.issue(alice.wallet, alice.appKey, alice.appName, {
    lifetimeDays: ms / DAY_MS,
  });
  await renown.login(alice.did);
}

describe("the sign-in banner", () => {
  it("says when the sign-in runs out, and why signing in again changed nothing", async () => {
    const { opened } = desktop();
    show();
    const before = expiry();
    await userEvent.click(await button("banner.signInAgain"));
    await double.approveConsole(opened(), "alice");
    expect(
      await screen.findByText(
        /^Renown can't extend your sign-in yet/,
        undefined,
        POLLED,
      ),
    ).toBeTruthy();
    expect(expiry()).toBe(before);
    expect(
      screen.queryByRole("button", { name: t("banner.signInAgain") }),
    ).toBeNull();
  });

  it("goes away without a reload once an expired sign-in is renewed", async () => {
    const { opened } = desktop();
    await signedInFor(1_500);
    show();
    await waitFor(() => expect(expiring()).not.toBeNull());
    expect(
      await screen.findByText(t("banner.signInExpired"), undefined, POLLED),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: t("banner.dismiss") }),
    ).toBeNull();

    await userEvent.click(await button("banner.signInAgain"));
    await double.approveConsole(opened(), "alice");
    await waitFor(
      () => expect(screen.queryByRole("status")).toBeNull(),
      POLLED,
    );
    expect(lifetimeMs()).toBeGreaterThan(6 * DAY_MS);
  });

  it("moves to the account menu when dismissed, and stays there after a restart", async () => {
    const { openExternal } = desktop();
    show();
    await userEvent.click(await button("banner.dismiss"));
    expect(screen.queryByRole("status")).toBeNull();

    cleanup();
    show();
    await waitFor(() =>
      expect(double.lookups.length).toBeGreaterThanOrEqual(3),
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("account.menu") }),
    );
    expect(await screen.findByText(/^Sign-in expires /)).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    await userEvent.click(
      screen.getByRole("menuitem", { name: t("banner.signInAgain") }),
    );
    expect(openExternal).toHaveBeenCalledOnce();
  });

  it("comes back for a new credential that nears its own expiry", async () => {
    show();
    await userEvent.click(await button("banner.dismiss"));
    expect(screen.queryByRole("status")).toBeNull();
    await act(() => signedInFor(DAY_MS / 4));
    await waitFor(() => expect(expiring()).not.toBeNull());
  });

  it("notices an expiry that passed while the computer slept, once the window is back", async () => {
    const clock = new TestClock(Date.now());
    const { result } = renderHook(() => useCredentialRenewal(clock));
    await waitFor(() => expect(result.current).toBe("failed"));
    vi.spyOn(clock, "nowMs").mockReturnValue(Date.parse(expiry()) + 1);
    expect(result.current).toBe("failed");
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(result.current).toBe("expired"));
  });
});
