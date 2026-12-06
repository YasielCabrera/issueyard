// @vitest-environment happy-dom
import "fake-indexeddb/auto";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import type { WorkspaceData } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { ALICE, project, workspace } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import { InboxApiProvider } from "./api.js";
import { resetCounts } from "./counts.js";
import { forgetInbox, loadInbox } from "./offline-cache.js";
import { InboxPage } from "./page.js";
import { FakeInboxApi, item } from "./testing/fake-inbox-api.js";

vi.mock("../../lib/account.js", async (orig) => ({
  ...(await orig<object>()),
  useAccountPreferences: () => ({
    preferences: { "notifications.desktopPrompt": "dismissed" },
    set: async () => undefined,
    ready: true,
  }),
}));

beforeEach(() => resetCounts());
afterEach(cleanup);

const shared: WorkspaceData = {
  driveId: "drive",
  slug: "acme",
  workspace: workspace({ members: [] }),
  projects: [project({ key: "TL" })],
  tickets: [],
  plans: [],
  me: ALICE,
  role: "owner",
  roleFor: () => "member",
  folders: new Map(),
};
const data = () => shared;

const workspaceId = shared.workspace.header.id;

function page(api: FakeInboxApi, selected?: string) {
  return renderInRouter(
    <InboxApiProvider api={api}>
      <WorkspaceProvider data={data()}>
        <InboxPage selected={selected} onSelect={vi.fn()} />
      </WorkspaceProvider>
    </InboxApiProvider>,
    "/acme/inbox",
  );
}

describe("the inbox when the owner can't be reached", () => {
  // AC 11-17
  it("shows the list it loaded last, read-only under a banner, also after a reload, and works again once reconnected", async () => {
    const api = new FakeInboxApi([
      item({ id: "a" }),
      item({ id: "b", ticketId: "t2", ticketKey: "TL-2", ticketTitle: "Two" }),
    ]);
    const first = page(api);
    await screen.findByText(/TL-2 Two/);
    await waitFor(async () =>
      expect(await loadInbox(ALICE, workspaceId)).toBeDefined(),
    );
    expect(screen.queryByText(t("inbox.offline"))).toBeNull();
    first.unmount();

    api.unreachable = true;
    api.calls.length = 0;
    page(api, "a");
    expect(await screen.findByText(t("inbox.offline"))).toBeTruthy();
    expect(screen.getByText(/TL-2 Two/)).toBeTruthy();
    expect(document.querySelector('[data-item="a"]')).toBeTruthy();
    for (const button of screen.getAllByRole("button", {
      name: t("inbox.action.markRead"),
    }))
      expect((button as HTMLButtonElement).disabled).toBe(true);
    for (const button of screen.getAllByRole("button", {
      name: t("inbox.action.delete"),
    }))
      expect((button as HTMLButtonElement).disabled).toBe(true);
    fireEvent.keyDown(window, { key: "u" });
    fireEvent.keyDown(window, { key: "Backspace" });
    fireEvent.keyDown(window, { key: "h" });
    expect(screen.queryByText(t("inbox.snooze.tomorrow"))).toBeNull();
    expect(
      api.calls.filter((call) => /^(setRead|remove|snooze)/.test(call)),
    ).toEqual([]);

    api.unreachable = false;
    fireEvent(window, new Event("online"));
    await waitFor(() =>
      expect(screen.queryByText(t("inbox.offline"))).toBeNull(),
    );
    await waitFor(() =>
      expect(api.calls.some((call) => call.startsWith("setRead:a"))).toBe(true),
    );
    fireEvent.keyDown(window, { key: "Backspace" });
    await waitFor(() => expect(api.calls).toContain("remove:a"));
  });

  it("says so when nothing was loaded on this device yet", async () => {
    await forgetInbox(ALICE, [workspaceId]);
    const api = new FakeInboxApi([item({ id: "z" })]);
    api.unreachable = true;
    page(api);
    expect(await screen.findByText(t("inbox.offline"))).toBeTruthy();
    expect(screen.getByText(t("inbox.offline.none"))).toBeTruthy();
    expect(document.querySelector('[data-item="z"]')).toBeNull();
  });
});

describe("the inbox's offline copy", () => {
  // AC 11-17
  it("survives a reload of the page and is deleted on sign-out", async () => {
    const copy = {
      rows: [item({ id: "kept" })],
      endCursor: null,
      hasMore: false,
    };
    const before = await import("./offline-cache.js");
    await before.saveInbox("0xme", "ws-1", copy, new Date());

    vi.resetModules();
    const reloaded = await import("./offline-cache.js");
    expect((await reloaded.loadInbox("0xme", "ws-1"))?.rows[0].id).toBe("kept");
    expect(await reloaded.loadInbox("0xother", "ws-1")).toBeUndefined();

    await reloaded.forgetInbox("0xme", ["ws-1"]);
    vi.resetModules();
    const after = await import("./offline-cache.js");
    expect(await after.loadInbox("0xme", "ws-1")).toBeUndefined();
  });
});
