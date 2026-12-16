// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  desktopUpdates,
  installFailure,
  noteLines,
} from "../lib/desktop-update.js";
import {
  AVAILABLE,
  IDLE,
  fakeDesktopUpdates,
} from "../screens/testing/fake-desktop-updates.js";
import { t } from "../strings/index.js";
import { SidebarUpdateButton } from "./sidebar-update.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const NOTES =
  "- Pair agents on your own Tailscale devices with one approval (YARD-27)\n- Preview HTML attachments live (YARD-28)";
const availableTitle = t("update.available.title", {
  product: "Issueyard",
  version: "1.0.3",
});
const updateLabel = t("update.button.available", {
  product: "Issueyard",
  version: "1.0.3",
});

function hover(element: Element) {
  fireEvent.pointerEnter(element, { pointerType: "mouse" });
  act(() => {
    vi.advanceTimersByTime(200);
  });
}

describe("the sidebar's update button", () => {
  it("is there only in the desktop app", async () => {
    expect(desktopUpdates({})).toBeUndefined();
    const { container } = render(<SidebarUpdateButton updates={undefined} />);
    await act(() => Promise.resolve());
    expect(container.innerHTML).toBe("");
  });

  it("checks for updates when clicked while up to date, and says so", async () => {
    const { bridge } = fakeDesktopUpdates(IDLE);
    render(<SidebarUpdateButton updates={bridge} />);
    fireEvent.click(
      await screen.findByRole("button", { name: t("update.button.check") }),
    );
    expect(bridge.check).toHaveBeenCalledOnce();
    expect(
      await screen.findByRole("button", { name: t("update.about.current") }),
    ).toBeTruthy();
    expect(screen.getByRole("status").textContent).toContain(
      t("update.about.current"),
    );
  });

  it("on hover, says the app is up to date only once a check found nothing newer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { bridge, push } = fakeDesktopUpdates(IDLE);
    render(<SidebarUpdateButton updates={bridge} />);
    hover(
      await screen.findByRole("button", { name: t("update.button.check") }),
    );
    expect(screen.getByRole("status").textContent).toContain(
      t("update.button.unknown"),
    );
    push({ ...IDLE, latest: true });
    expect(screen.getByRole("status").textContent).toContain(
      t("update.about.current"),
    );
    expect(bridge.check).not.toHaveBeenCalled();
  });

  it("says when the feed can't be reached", async () => {
    const { bridge } = fakeDesktopUpdates(IDLE, () =>
      Promise.reject(new Error("error sending request")),
    );
    render(<SidebarUpdateButton updates={bridge} />);
    fireEvent.click(
      await screen.findByRole("button", { name: t("update.button.check") }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      t("update.about.unreachable"),
    );
    fireEvent.click(
      screen.getByRole("button", { name: t("common.showDetails") }),
    );
    expect(screen.getByText("error sending request")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: t("update.tryAgain") }));
    expect(bridge.check).toHaveBeenCalledTimes(2);
  });

  it("shows the version and its release notes on hover, and updates on click", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { bridge } = fakeDesktopUpdates({
      ...IDLE,
      state: "available",
      version: "1.0.3",
      notes: NOTES,
    });
    render(<SidebarUpdateButton updates={bridge} />);
    const button = await screen.findByRole("button", { name: updateLabel });
    hover(button);
    expect(screen.getByText(availableTitle)).toBeTruthy();
    const notes = screen.getByRole("list", { name: t("update.button.notes") });
    expect(
      [...notes.querySelectorAll("li")].map((li) => li.textContent),
    ).toEqual([
      "Pair agents on your own Tailscale devices with one approval (YARD-27)",
      "Preview HTML attachments live (YARD-28)",
    ]);
    fireEvent.click(
      screen.getByRole("button", { name: t("update.about.install") }),
    );
    expect(bridge.install).toHaveBeenCalledOnce();
    fireEvent.click(button);
    expect(bridge.install).toHaveBeenCalledTimes(2);
  });

  it("lists no notes when the feed has none", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { bridge } = fakeDesktopUpdates(AVAILABLE);
    render(<SidebarUpdateButton updates={bridge} />);
    hover(await screen.findByRole("button", { name: updateLabel }));
    expect(screen.getByText(availableTitle)).toBeTruthy();
    expect(screen.queryByRole("list")).toBeNull();
  });

  it("shows the download's progress, then that the app restarts", async () => {
    const updates = fakeDesktopUpdates(AVAILABLE);
    render(<SidebarUpdateButton updates={updates.bridge} />);
    await screen.findByRole("button", { name: updateLabel });
    updates.push({
      ...IDLE,
      state: "downloading",
      version: "1.0.3",
      received: 21,
      total: 50,
    });
    const button = screen.getByRole("button", {
      name: t("update.downloading.percent", { percent: 42 }),
    });
    const ring = document.querySelector("[data-slot=sidebar-update-ring]")!;
    const length = 2 * Math.PI * 14;
    expect(Number(ring.getAttribute("stroke-dashoffset"))).toBeCloseTo(
      length * 0.58,
    );
    fireEvent.click(button);
    expect(updates.bridge.install).not.toHaveBeenCalled();
    expect(
      screen.getByText(t("update.downloading.percent", { percent: 42 }), {
        selector: "p",
      }),
    ).toBeTruthy();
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

  it("says when the update didn't go in, and tries again on click", async () => {
    const failed = {
      ...IDLE,
      state: "failed",
      version: "1.0.3",
      error: "The signature didn't match.",
    } as const;
    const { bridge } = fakeDesktopUpdates(failed);
    render(<SidebarUpdateButton updates={bridge} />);
    fireEvent.click(
      await screen.findByRole("button", {
        name: t("update.button.failed", { version: "1.0.3" }),
      }),
    );
    expect(bridge.install).toHaveBeenCalledOnce();
  });

  it("keeps the failure's details open when focus moves into them", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { bridge } = fakeDesktopUpdates({
      ...IDLE,
      state: "failed",
      version: "1.0.3",
      error: "failed to rename /Applications/Issueyard.app",
    });
    render(<SidebarUpdateButton updates={bridge} />);
    const button = await screen.findByRole("button", {
      name: t("update.button.failed", { version: "1.0.3" }),
    });
    hover(button);
    const alert = screen.getByRole("alert");
    expect(alert.textContent).toContain(
      t("update.failed.text", { current: IDLE.current }),
    );
    expect(alert.textContent).not.toContain("/Applications");
    const toggle = screen.getByRole("button", {
      name: t("common.showDetails"),
    });
    act(() => button.focus());
    act(() => toggle.focus());
    fireEvent.click(toggle);
    act(() => void vi.advanceTimersByTime(1000));
    expect(screen.getByText(/\/Applications\/Issueyard.app/)).toBeTruthy();
  });

  it("tells the person to install the app again when the old one wasn't put back", () => {
    const failed = {
      ...IDLE,
      state: "failed",
      version: "1.0.3",
      error:
        "failed to install the update and to restore the previous app, which was left at /tmp/x",
    } as const;
    expect(installFailure(failed).text).toBe(
      t("update.failed.moved", { product: IDLE.product }),
    );
  });
});

describe("release notes", () => {
  it("keeps one entry per bullet or line and drops headings and blanks", () => {
    expect(noteLines(null)).toEqual([]);
    expect(
      noteLines("## What's Changed\n* One\n\n- Two\n1. Three\nPlain line\n"),
    ).toEqual(["One", "Two", "Three", "Plain line"]);
  });
});
