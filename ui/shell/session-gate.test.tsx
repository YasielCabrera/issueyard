// @vitest-environment happy-dom
// The login page in place of the app (12 §5.12), against the SDK's own Renown
// instance and the Renown double, signing in as the desktop and a browser do.
import {
  bindPHStoreToWindow,
  createPHStore,
  login as connectLogin,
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
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { useState } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  RenownDouble,
  type TestIdentity,
} from "../../tests/harness/renown/index.js";
import { Toaster } from "../components/ui/sonner.js";
import { markSignedOut, rememberAccount } from "../lib/last-account.js";
import { rememberWorkspace } from "../lib/links.js";
import { startedSignIn } from "../lib/session.js";
import { SignInNoticeProvider } from "../lib/sign-in-notice.js";
import { signOut } from "../lib/sign-in.js";
import { renderInRouter } from "../screens/testing/render.js";
import { t } from "../strings/index.js";
import { RememberAccount, SessionGate } from "./session-gate.js";

const DAY_MS = 24 * 60 * 60 * 1000;
/** Long enough to open the app and type on a slow runner. */
const SHORT_MS = 2_500;
/** The SDK polls the sign-in session every 500 ms. */
const POLLED = { timeout: 5_000 };

let double: RenownDouble;
let alice: TestIdentity;
let renown: Renown;
let storage: RenownMemoryStorage;

beforeEach(async () => {
  double = await RenownDouble.start();
  double.account("alice");
  double.account("bob");
  alice = await double.identity("alice", "user", { issue: false });
  storage = new RenownMemoryStorage();
  renown = await tab();
  bindPHStoreToWindow(createPHStore());
  setRenownUrl(double.url);
});

afterEach(async () => {
  toast.dismiss();
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.unstubAllGlobals();
  await double.stop();
});

/** Renown's client in one tab. The tabs of a browser share what it stores. */
const tab = () =>
  new BaseRenownBuilder("issueyard")
    .withBaseUrl(double.url)
    .withCrypto(alice.crypto)
    .withStorage(storage)
    .build();

/** What a browser tells the other tabs after one changed the storage. */
const tellOtherTabs = () =>
  act(() => void window.dispatchEvent(new StorageEvent("storage")));

async function signIn(forMs = 7 * DAY_MS) {
  await double.issue(alice.wallet, alice.appKey, alice.appName, {
    lifetimeDays: forMs / DAY_MS,
  });
  await renown.login(alice.did);
  setRenown(renown);
}

/** Leaves the record of a session that ran out an hour ago. */
const ranOut = () =>
  rememberAccount({
    address: alice.address,
    name: "Alice Archer",
    workspace: "Harbor Tools",
    expiresAt: new Date(Date.now() - DAY_MS / 24).toISOString(),
  });

const rendered = vi.fn();
function App() {
  rendered();
  const [text, setText] = useState("");
  return (
    <div data-testid="app">
      <RememberAccount />
      <textarea
        aria-label="Draft"
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <Toaster />
    </div>
  );
}

function open(path = "/acme/issue/IY-3") {
  rendered.mockClear();
  return renderInRouter(
    <SignInNoticeProvider>
      <SessionGate>
        <App />
      </SessionGate>
    </SignInNoticeProvider>,
    path,
  );
}

/** Puts a desktop shell around the page; `opened()` is Renown's page it opened last. */
function desktop() {
  const openExternal = vi.fn((_url: string) => Promise.resolve());
  vi.stubGlobal("phDesktop", { openExternal });
  return { openExternal, opened: () => openExternal.mock.lastCall?.[0] ?? "" };
}

const heading = (title: string) =>
  screen.findByRole("heading", { name: title }, POLLED);
const button = (name: string) => screen.findByRole("button", { name });

describe("the session gate", () => {
  it("covers the app once the sign-in runs out, and brings it back as it was", async () => {
    const { opened } = desktop();
    await signIn(SHORT_MS);
    const { router } = open();
    const draft = await screen.findByRole("textbox", { name: "Draft" });
    await userEvent.type(draft, "Half a thought");

    const title = await heading(t("login.expired.title"));
    expect(document.activeElement).toBe(title);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(router.state.location.pathname).toBe("/acme/issue/IY-3");

    await userEvent.click(await button(t("onboarding.signIn")));
    await heading(t("login.waiting.title"));
    await double.approveConsole(opened(), "alice");
    const back = await screen.findByRole("textbox", { name: "Draft" }, POLLED);
    expect((back as HTMLTextAreaElement).value).toBe("Half a thought");
    expect(await screen.findByText(t("login.backAgain"))).toBeTruthy();
    expect(screen.queryByRole("heading")).toBeNull();
    expect(router.state.location.pathname).toBe("/acme/issue/IY-3");
  });

  it("opens on the login page after an expiry, before Renown has loaded", async () => {
    ranOut();
    open();
    await heading(t("login.expired.title"));
    expect(screen.getByText("Alice Archer")).toBeTruthy();
    expect(screen.getByText("Harbor Tools")).toBeTruthy();
    expect(rendered).not.toHaveBeenCalled();
    expect(
      (await button(t("onboarding.signIn"))).hasAttribute("disabled"),
    ).toBe(true);
    act(() => setRenown(renown));
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: t("onboarding.signIn") })
          .hasAttribute("disabled"),
      ).toBe(false),
    );
    expect(rendered).not.toHaveBeenCalled();
  });

  it("says that the person signed out, and starts the app afresh after the next sign-in", async () => {
    const { opened } = desktop();
    await signIn();
    open();
    await userEvent.type(
      await screen.findByRole("textbox", { name: "Draft" }),
      "Private",
    );
    await act(() => signOut());
    await heading(t("login.signedOut.title"));
    expect(document.querySelector("textarea")).toBeNull();

    await userEvent.click(await button(t("onboarding.signIn")));
    await double.approveConsole(opened(), "alice");
    const fresh = await screen.findByRole("textbox", { name: "Draft" }, POLLED);
    expect((fresh as HTMLTextAreaElement).value).toBe("");
    expect(await screen.findByText(t("login.signedIn"))).toBeTruthy();
  });

  it("leaves the first run to a device nobody has used", async () => {
    setRenown(renown);
    open();
    expect(await screen.findByTestId("app")).toBeTruthy();
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("asks for a sign-in on a device used before the account was recorded", async () => {
    rememberWorkspace("acme");
    setRenown(renown);
    open();
    await heading(t("login.signedOut.title"));
  });

  it("offers only Retry while Renown can't be reached", async () => {
    ranOut();
    setRenown(renown);
    await double.goOffline();
    open();
    await heading(t("login.offline.title"));
    expect(screen.getByText(t("login.offline.expired"))).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: t("onboarding.signIn") }),
    ).toBeNull();
    await double.goOnline();
    await userEvent.click(await button(t("onboarding.retry")));
    await heading(t("login.expired.title"));
  });

  it("opens Renown's page again, and goes back without a warning on Cancel", async () => {
    const { openExternal } = desktop();
    ranOut();
    setRenown(renown);
    open();
    await userEvent.click(await button(t("onboarding.signIn")));
    await userEvent.click(await button(t("login.waiting.reopen")));
    expect(openExternal).toHaveBeenCalledTimes(2);
    expect(openExternal.mock.calls[1]).toEqual(openExternal.mock.calls[0]);
    await userEvent.click(await button(t("login.waiting.cancel")));
    await heading(t("login.expired.title"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(startedSignIn()).toBeUndefined();
  });

  it("leaves a browser for Renown with this page to return to, and says when the sign-in there wasn't finished", async () => {
    const leave = vi.spyOn(window, "open").mockReturnValue(null);
    ranOut();
    setRenown(renown);
    open();
    await userEvent.click(await button(t("onboarding.signIn")));
    await heading(t("login.leaving.title"));
    const url = new URL(String(leave.mock.lastCall?.[0]));
    expect(url.searchParams.get("returnUrl")).toBe(window.location.href);

    cleanup();
    open();
    expect((await screen.findByRole("alert")).textContent).toContain(
      t("login.unfinished"),
    );
    leave.mockRestore();
  });

  it("hands another account to the first run", async () => {
    const { opened } = desktop();
    ranOut();
    setRenown(renown);
    const { router } = open();
    await userEvent.click(await button(t("onboarding.signIn")));
    await double.approveConsole(opened(), "bob");
    await waitFor(
      () => expect(router.state.location.pathname).toBe("/onboarding"),
      POLLED,
    );
    expect(localStorage.getItem("issueyard:last-account") ?? "").not.toContain(
      "Alice Archer",
    );
  });

  it("lets a browser sign in to another account on its home", async () => {
    const leave = vi.spyOn(window, "open").mockReturnValue(null);
    ranOut();
    setRenown(renown);
    const { router } = open();
    await userEvent.click(await button(t("login.other")));
    await heading(t("login.other.title"));
    const submit = await button(t("onboarding.signIn"));
    expect(submit.hasAttribute("disabled")).toBe(true);
    await userEvent.type(
      screen.getByLabelText(t("login.other.url")),
      "https://home.example.com/x",
    );
    await userEvent.click(submit);
    await waitFor(() => expect(leave).toHaveBeenCalledOnce());
    expect(router.state.location.pathname).toBe("/onboarding");
    expect(localStorage.getItem("issueyard:home")).toBe(
      "https://home.example.com",
    );
    leave.mockRestore();
  });

  it("takes the new sign-in when Renown returns to a tab that stored the expired one", async () => {
    const leave = vi.spyOn(window, "open").mockReturnValue(null);
    await signIn(SHORT_MS);
    open();
    await screen.findByRole("textbox", { name: "Draft" });
    await heading(t("login.expired.title"));
    await userEvent.click(await button(t("onboarding.signIn")));
    await waitFor(() => expect(leave).toHaveBeenCalledOnce());
    await double.issue(alice.wallet, alice.appKey, alice.appName, {
      lifetimeDays: 7,
    });

    cleanup();
    const next = await tab();
    // As Connect does at its start with the user in the URL.
    await connectLogin(alice.did, next);
    setRenown(next);
    open();
    expect(await screen.findByRole("textbox", { name: "Draft" })).toBeTruthy();
    expect(await screen.findByText(t("login.backAgain"))).toBeTruthy();
    leave.mockRestore();
  });

  it("follows a sign-in and a sign-out in another tab", async () => {
    await signIn(SHORT_MS);
    open();
    const draft = await screen.findByRole("textbox", { name: "Draft" });
    await userEvent.type(draft, "Half a thought");
    await heading(t("login.expired.title"));

    const other = await tab();
    await double.issue(alice.wallet, alice.appKey, alice.appName, {
      lifetimeDays: 7,
    });
    await other.login(alice.did);
    tellOtherTabs();
    const back = await screen.findByRole("textbox", { name: "Draft" });
    expect((back as HTMLTextAreaElement).value).toBe("Half a thought");

    markSignedOut();
    await other.logout();
    tellOtherTabs();
    await heading(t("login.signedOut.title"));
    expect(document.querySelector("textarea")).toBeNull();
  });

  it("opens the app again when the clock that reported the expiry is put right", async () => {
    await signIn();
    open();
    await screen.findByRole("textbox", { name: "Draft" });
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now() + 8 * DAY_MS);
    act(() => void window.dispatchEvent(new Event("focus")));
    await heading(t("login.expired.title"));
    now.mockRestore();
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(await screen.findByRole("textbox", { name: "Draft" })).toBeTruthy();
  });

  it("keeps the login page while Renown finishes the sign-in of a device without a record", async () => {
    const { opened } = desktop();
    rememberWorkspace("acme");
    setRenown(renown);
    open();
    await userEvent.click(await button(t("onboarding.signIn")));
    const seen: boolean[] = [];
    renown.on("status", (status) => {
      if (status === "checking")
        setTimeout(() => seen.push(rendered.mock.calls.length > 0));
    });
    rendered.mockClear();
    await double.approveConsole(opened(), "alice");
    expect(await screen.findByTestId("app", {}, POLLED)).toBeTruthy();
    expect(seen).toEqual([false]);
  });

  it("brings the sign-in button back when the browser never left for Renown", async () => {
    const leave = vi.spyOn(window, "open").mockReturnValue(null);
    ranOut();
    setRenown(renown);
    open();
    const signInButton = await button(t("onboarding.signIn"));
    vi.useFakeTimers();
    try {
      fireEvent.click(signInButton);
      await act(() => vi.advanceTimersByTimeAsync(1_000));
      expect(screen.getByText(t("login.leaving.title"))).toBeTruthy();
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(
        screen.getByRole("button", { name: t("onboarding.signIn") }),
      ).toBeTruthy();
    } finally {
      vi.useRealTimers();
      leave.mockRestore();
    }
  });
});
