// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { desktopUpdates } from "../lib/desktop-update.js";
import {
  AVAILABLE,
  IDLE,
  fakeDesktopUpdates,
} from "../screens/testing/fake-desktop-updates.js";
import { t } from "../strings/index.js";
import { UpdateNotice } from "./update-notice.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const availableTitle = t("update.available.title", {
  product: "Issueyard",
  version: "1.0.3",
});

describe("the update notice", () => {
  it("is there only in the desktop app", () => {
    expect(desktopUpdates({})).toBeUndefined();
    expect(desktopUpdates({ phDesktop: {} })).toBeUndefined();
    const { bridge } = fakeDesktopUpdates();
    expect(desktopUpdates({ phDesktop: { update: bridge } })).toBe(bridge);
  });

  it("takes over the shell's notice and shows nothing while up to date", async () => {
    const { bridge } = fakeDesktopUpdates(IDLE);
    const { container } = render(<UpdateNotice updates={bridge} />);
    await act(() => Promise.resolve());
    expect(bridge.takeOver).toHaveBeenCalledOnce();
    expect(container.innerHTML).toBe("");
  });

  it("drops a card for a newer version, and Update now installs it", async () => {
    const { bridge } = fakeDesktopUpdates(AVAILABLE);
    render(<UpdateNotice updates={bridge} />);
    expect(await screen.findByText(availableTitle)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: t("update.now") }));
    expect(bridge.install).toHaveBeenCalledOnce();
  });

  it("folds the card into a pill after a few seconds, unless the pointer holds it", async () => {
    vi.useFakeTimers();
    const { bridge } = fakeDesktopUpdates(AVAILABLE);
    render(<UpdateNotice updates={bridge} />);
    await act(() => Promise.resolve());
    const card = screen.getByText(availableTitle).parentElement!;
    fireEvent.pointerEnter(card);
    act(() => {
      vi.advanceTimersByTime(10_000);
    });
    expect(screen.getByText(availableTitle)).toBeTruthy();
    fireEvent.pointerLeave(card);
    act(() => {
      vi.advanceTimersByTime(4_000);
    });
    expect(screen.queryByText(availableTitle)).toBeNull();
    const pill = screen.getByRole("button", {
      name: t("update.pill", { version: "1.0.3" }),
    });
    fireEvent.click(pill);
    expect(bridge.install).toHaveBeenCalledOnce();
  });

  it("shows the download's progress, then that the app restarts", async () => {
    const updates = fakeDesktopUpdates(AVAILABLE);
    render(<UpdateNotice updates={updates.bridge} />);
    await screen.findByText(availableTitle);
    updates.push({
      ...IDLE,
      state: "downloading",
      version: "1.0.3",
      received: 21,
      total: 50,
    });
    const pill = screen.getByRole("button", {
      name: t("update.downloading.percent", { percent: 42 }),
    });
    expect((pill as HTMLButtonElement).disabled).toBe(true);
    updates.push({ ...IDLE, state: "installing", version: "1.0.3" });
    expect(
      screen.getByText(
        t("update.installing.title", {
          product: "Issueyard",
          version: "1.0.3",
        }),
      ),
    ).toBeTruthy();
  });

  it("says when the update didn't go in, and shows a second failure after Try again", async () => {
    const failed = {
      ...IDLE,
      state: "failed",
      version: "1.0.3",
      error: "The signature didn't match.",
    } as const;
    const updates = fakeDesktopUpdates(failed);
    render(<UpdateNotice updates={updates.bridge} />);
    expect((await screen.findByRole("alert")).textContent).toContain(
      failed.error,
    );
    fireEvent.click(screen.getByRole("button", { name: t("update.later") }));
    expect(screen.queryByRole("alert")).toBeNull();
    // Later on a failure leaves nothing to click; the next check brings the
    // version back as available, and its failure shows again.
    updates.push(AVAILABLE);
    fireEvent.click(screen.getByRole("button", { name: t("update.now") }));
    updates.push({
      ...IDLE,
      state: "downloading",
      version: "1.0.3",
      received: 0,
      total: null,
    });
    updates.push(failed);
    expect(screen.getByRole("alert")).toBeTruthy();
  });
});
