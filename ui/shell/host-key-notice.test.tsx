// @vitest-environment happy-dom
// The prompt for the desktop Switchboard's own expired key (12 §4.4), against
// the host-key route's answers.
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { t } from "../strings/index.js";

const browser = vi.hoisted(() => ({ user: "credential-1", drives: "" }));
vi.mock("@powerhousedao/reactor-browser", async (load) => ({
  ...(await load<object>()),
  useDefaultDrivesUrl: () => browser.drives,
  useUser: () => ({ credential: { id: browser.user } }),
  ambientRenownTokenProvider: () => Promise.resolve("token"),
}));
const { HostKeyNotice } = await import("./host-key-notice.js");

const APPROVE_URL = "https://renown.example/console?session=1";
const NONE = { state: "none" };
const delegated = (ms = 7 * 24 * 60 * 60 * 1000) => ({
  state: "delegated",
  expiresAt: new Date(Date.now() + ms).toISOString(),
});

let answer: object;
let status: number;
let opened: string[];
const fetched = vi.fn<typeof fetch>((_url, init) => {
  if (init?.method === "POST" && answer === NONE)
    answer = { state: "pending", approveUrl: APPROVE_URL };
  return Promise.resolve(Response.json(answer, { status }));
});

beforeEach(() => {
  answer = NONE;
  status = 200;
  opened = [];
  browser.user = "credential-1";
  browser.drives = "http://localhost:7879/d/system";
  fetched.mockClear();
  vi.stubGlobal("fetch", fetched);
  vi.spyOn(window, "open").mockImplementation((url) => {
    opened.push(String(url));
    return null;
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const tree = () => (
  <HostKeyNotice>
    <p>Other banner</p>
  </HostKeyNotice>
);
const button = (name: string) => screen.getByRole("button", { name });
const prompt = () => screen.queryByRole("dialog", { name: t("hostKey.title") });
const banner = () => screen.queryByText(t("hostKey.banner"));
const settled = () => waitFor(() => expect(fetched).toHaveBeenCalled());

it("asks at the start, approves in Renown and goes away", async () => {
  render(tree());
  await screen.findByText(t("hostKey.body"));
  await userEvent.click(button(t("onboarding.hostKey.approve")));
  await screen.findByText(t("hostKey.inRenown"));
  expect(opened).toEqual([APPROVE_URL]);
  await userEvent.click(button(t("settings.agents.openRenown")));
  expect(opened).toEqual([APPROVE_URL, APPROVE_URL]);
  answer = delegated();
  await waitFor(() => expect(prompt()).toBeNull(), { timeout: 3000 });
  expect(banner()).toBeNull();
  expect(screen.getByText("Other banner")).toBeTruthy();
});

it("leaves a banner after Later, which asks again", async () => {
  render(tree());
  await screen.findByText(t("hostKey.body"));
  await userEvent.click(button(t("hostKey.later")));
  expect(prompt()).toBeNull();
  expect(banner()).toBeTruthy();
  expect(screen.queryByText("Other banner")).toBeNull();
  await userEvent.click(button(t("hostKey.bannerAction")));
  expect(prompt()).toBeTruthy();
});

it("says what went wrong when another wallet approved the key", async () => {
  render(tree());
  await screen.findByText(t("hostKey.body"));
  await userEvent.click(button(t("onboarding.hostKey.approve")));
  await screen.findByText(t("hostKey.inRenown"));
  answer = { state: "unfinished", reason: "wrong-address", address: "0x1" };
  expect(
    await screen.findByText(
      t("settings.agents.otherWallet"),
      {},
      { timeout: 3000 },
    ),
  ).toBeTruthy();
  expect(button(t("settings.agents.tryAgain"))).toBeTruthy();
});

it("shows only the banner when the key runs out at work, and asks after the next sign-in", async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  answer = delegated(30 * 60 * 1000);
  const view = render(tree());
  await settled();
  expect(prompt()).toBeNull();
  answer = NONE;
  await act(() => vi.advanceTimersByTimeAsync(31 * 60 * 1000));
  expect(banner()).toBeTruthy();
  expect(prompt()).toBeNull();
  browser.user = "credential-2";
  view.rerender(tree());
  expect(await screen.findByText(t("hostKey.body"))).toBeTruthy();
});

it("stays away from an account that doesn't own the install, and off the desktop", async () => {
  status = 403;
  answer = { error: { code: "NOT_OWNER" } };
  const view = render(tree());
  await settled();
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(prompt()).toBeNull();
  expect(banner()).toBeNull();
  view.unmount();
  fetched.mockClear();
  browser.drives = "https://issueyard.example/d/system";
  render(tree());
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
  expect(fetched).not.toHaveBeenCalled();
});
