// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TailnetSharing } from "../../lib/tailnet-sharing.js";
import { SyncDevice } from "./sync-device.js";

const page = vi.hoisted(() => ({ drivesUrl: undefined as string | undefined }));
const sharing = vi.hoisted(() =>
  vi.fn<
    (origin: string, options?: { share: boolean }) => Promise<TailnetSharing>
  >(),
);
vi.mock("@powerhousedao/reactor-browser", async (original) => ({
  ...(await original<object>()),
  useDefaultDrivesUrl: () => page.drivesUrl,
}));
vi.mock("../../lib/tailnet-sharing.js", () => ({ tailnetSharing: sharing }));

const target = { driveId: "drive-1", appKey: "key-1" };
const running: TailnetSharing = { state: "running", sync: { url: null } };

beforeEach(() => {
  page.drivesUrl = "http://localhost:7879/d/system";
  sharing.mockReset();
});
afterEach(cleanup);

describe("Sync on another device", () => {
  it("shows a hosted workspace's code and address without asking Tailscale", () => {
    render(<SyncDevice origin="https://issues.example.org" {...target} />);
    expect(screen.getByRole("img", { name: /QR code/ })).toBeTruthy();
    expect(
      screen.getByText("https://issues.example.org/d/drive-1"),
    ).toBeTruthy();
    expect(sharing).not.toHaveBeenCalled();
  });

  it("shares a desktop's workspace through Tailscale, then shows its code", async () => {
    sharing.mockResolvedValueOnce(running).mockResolvedValueOnce({
      state: "running",
      sync: { url: "https://desk.tail1234.ts.net" },
    });
    render(<SyncDevice origin={undefined} {...target} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Share through Tailscale" }),
    );
    expect(await screen.findByRole("img", { name: /QR code/ })).toBeTruthy();
    expect(
      screen.getByText("https://desk.tail1234.ts.net/d/drive-1"),
    ).toBeTruthy();
    expect(sharing.mock.calls).toEqual([
      ["http://127.0.0.1:7879"],
      ["http://127.0.0.1:7879", { share: true }],
    ]);
  });

  it.each([
    [{ enableUrl: "https://login.tailscale.com/f/serve" }, /over HTTPS yet/],
    [{ conflicts: ["/d"] }, /Another app already uses \/d/],
    [{}, /didn’t share Issueyard/],
  ])("says why sharing failed: %j", async (answer, text) => {
    sharing
      .mockResolvedValueOnce(running)
      .mockResolvedValueOnce({ ...running, ...answer });
    render(<SyncDevice origin={undefined} {...target} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Share through Tailscale" }),
    );
    expect((await screen.findByRole("alert")).textContent).toMatch(text);
  });

  it("asks for Tailscale when it isn't running", async () => {
    sharing.mockResolvedValue({ state: "stopped", sync: { url: null } });
    render(<SyncDevice origin={undefined} {...target} />);
    expect(await screen.findByText(/Tailscale is stopped/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
