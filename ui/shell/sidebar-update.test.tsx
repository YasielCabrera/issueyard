// @vitest-environment happy-dom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { desktopUpdates, noteLines } from "../lib/desktop-update.js";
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

  it("says when the feed can't be reached", async () => {
    const { bridge } = fakeDesktopUpdates(IDLE, () =>
      Promise.reject(new Error("error sending request")),
    );
    render(<SidebarUpdateButton updates={bridge} />);
    fireEvent.click(
      await screen.findByRole("button", { name: t("update.button.check") }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      t("update.about.unreachable", { error: "error sending request" }),
    );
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
});

describe("release notes", () => {
  it("keeps one entry per bullet or line and drops headings and blanks", () => {
    expect(noteLines(null)).toEqual([]);
    expect(
      noteLines("## What's Changed\n* One\n\n- Two\n1. Three\nPlain line\n"),
    ).toEqual(["One", "Two", "Three", "Plain line"]);
  });
});
