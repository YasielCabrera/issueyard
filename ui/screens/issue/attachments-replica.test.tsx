// @vitest-environment happy-dom
// Attaching on a workspace the desktop replicates waits for the owner, which
// stores the bytes (02 "Attachments"; Q35).
import type * as ReactorBrowser from "@powerhousedao/reactor-browser";
import { renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AccountMembership } from "../../lib/account.js";
import { useAttachmentService } from "./attachments.js";

const OWNER = "https://home.example.com";
const LOCAL = "http://127.0.0.1:7879";
const state = vi.hoisted(() => ({
  memberships: [] as AccountMembership[],
  driveId: "drive-1",
}));

vi.mock("@powerhousedao/reactor-browser", async (original) => ({
  ...(await original<typeof ReactorBrowser>()),
  useAttachments: () => ({}),
  useDefaultDrivesUrl: () => `${LOCAL}/d/drive`,
}));
vi.mock("../../lib/account.js", () => ({
  useAccount: () => ({
    status: "ready",
    memberships: state.memberships,
  }),
}));
vi.mock("../../lib/workspace-context.js", () => ({
  useOptionalWorkspace: () => ({ driveId: state.driveId }),
}));

const membership = (ownerUrl: string): AccountMembership => ({
  id: "m1",
  workspaceId: "w1",
  driveId: "drive-1",
  ownerUrl,
  slug: "team",
  name: "Team",
  joinedAt: "2026-12-01T00:00:00.000Z",
});

let answers: boolean;
beforeEach(() => {
  answers = true;
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      if (!answers) throw new TypeError("network down");
      return new Response(null);
    }),
  );
});
afterEach(() => vi.unstubAllGlobals());

describe("attaching on a replicated workspace", () => {
  it("is available while the owner answers, and disabled once it does not", async () => {
    state.memberships = [membership(OWNER)];
    const { result } = renderHook(() => useAttachmentService());
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        `${OWNER}/health`,
        expect.objectContaining({ mode: "no-cors" }),
      ),
    );
    expect(result.current.available).toBe(true);

    answers = false;
    window.dispatchEvent(new Event("offline"));
    await waitFor(() => expect(result.current.available).toBe(false));

    answers = true;
    window.dispatchEvent(new Event("online"));
    await waitFor(() => expect(result.current.available).toBe(true));
  });

  it("asks nobody for a workspace this Switchboard owns", async () => {
    state.memberships = [membership(LOCAL)];
    answers = false;
    const { result } = renderHook(() => useAttachmentService());
    expect(result.current.available).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
});
