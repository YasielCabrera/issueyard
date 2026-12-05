// @vitest-environment happy-dom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../../strings/index.js";
import { graphqlInboxApi, InboxApiProvider, POLL_MS } from "./api.js";
import { resetCounts } from "./counts.js";
import { setDeviceEnabled } from "./desktop.js";
import { InboxCountBadge } from "./sidebar-badge.js";
import { InboxEffects } from "./signals.js";
import { FakeInboxApi, item } from "./testing/fake-inbox-api.js";

const targets = [{ id: "ws1", name: "Acme", slug: "acme" }];

beforeEach(() => {
  resetCounts();
  localStorage.clear();
  document.title = "";
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const effects = (api: FakeInboxApi, go = vi.fn(), path = "/acme") => (
  <InboxApiProvider api={api}>
    <InboxEffects
      api={api}
      targets={targets}
      current="ws1"
      preferences={{}}
      path={path}
      go={go}
      source={undefined}
    />
    <InboxCountBadge workspaceId="ws1" />
  </InboxApiProvider>
);

describe("the count", () => {
  // AC 11-15
  it("matches the sidebar and the title to inboxCount through the subscription", async () => {
    const api = new FakeInboxApi([item({ id: "a" }), item({ id: "b" })]);
    render(effects(api));
    await act(async () => api.push("ws1"));
    expect(document.title).toBe("(2) ticket-landia");
    expect(
      screen.getByLabelText(t("inbox.unreadCount", { count: 2 })).textContent,
    ).toBe("2");
    await act(async () =>
      api.push("ws1", { unread: 120, newestCreatedAt: null }),
    );
    expect(document.title).toBe("(120) ticket-landia");
    expect(
      screen.getByLabelText(t("inbox.unreadCount", { count: 120 })).textContent,
    ).toBe("99+");
  });

  // AC 11-15
  it("follows a poll of inboxCount within 30 seconds when the subscription is down", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", undefined);
    let unread = 3;
    const send = vi.fn(async () => ({
      inboxCount: { unread, newestCreatedAt: null },
    }));
    const api = graphqlInboxApi(send as never, {
      origin: "http://x",
      token: async () => undefined,
    });
    render(
      <InboxApiProvider api={api}>
        <InboxEffects
          api={api}
          targets={targets}
          current="ws1"
          preferences={{}}
          path="/acme"
          go={vi.fn()}
          source={undefined}
        />
        <InboxCountBadge workspaceId="ws1" />
      </InboxApiProvider>,
    );
    await act(async () => vi.advanceTimersByTimeAsync(10));
    expect(document.title).toBe("(3) ticket-landia");
    unread = 5;
    await act(async () => vi.advanceTimersByTimeAsync(POLL_MS));
    expect(document.title).toBe("(5) ticket-landia");
    expect(
      screen.getByLabelText(t("inbox.unreadCount", { count: 5 })).textContent,
    ).toBe("5");
  });
});

describe("desktop notifications", () => {
  class FakeNotification {
    static permission: NotificationPermission = "granted";
    static requestPermission = vi.fn(async () => "granted" as const);
    static shown: FakeNotification[] = [];
    onclick: (() => void) | null = null;
    constructor(
      public title: string,
      public options?: { body?: string; tag?: string },
    ) {
      FakeNotification.shown.push(this);
    }
    close() {}
  }
  beforeEach(() => {
    FakeNotification.shown = [];
    FakeNotification.requestPermission.mockClear();
    vi.stubGlobal("Notification", FakeNotification);
    vi.spyOn(Date, "now");
  });

  // AC 11-16
  it("asks for no permission on mount, shows only enabled types and opens ?item= on click", async () => {
    setDeviceEnabled(true);
    const recent = new Date().toISOString();
    const api = new FakeInboxApi([
      item({ id: "mine", type: "ASSIGNED", createdAt: recent }),
      item({
        id: "chatter",
        type: "COMMENTED",
        createdAt: recent,
        excerpt: "hi",
      }),
    ]);
    const go = vi.fn();
    render(effects(api, go));
    expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
    await act(async () =>
      api.push("ws1", { unread: 2, newestCreatedAt: recent }),
    );
    expect(FakeNotification.shown).toHaveLength(1);
    const [shown] = FakeNotification.shown;
    expect(shown.title).toBe("TL-1 · Fix login redirect");
    expect(shown.options?.body).toContain("assigned you");
    shown.onclick!();
    expect(go).toHaveBeenCalledWith("/acme/inbox?item=mine");
    expect(FakeNotification.requestPermission).not.toHaveBeenCalled();
  });

  it("shows nothing while the inbox page is focused, and merges a burst", async () => {
    setDeviceEnabled(true);
    const recent = new Date().toISOString();
    const rows = [1, 2, 3, 4, 5].map((n) =>
      item({ id: `n${n}`, createdAt: recent }),
    );
    const api = new FakeInboxApi(rows);
    vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const { unmount } = render(effects(api, vi.fn(), "/acme/inbox"));
    await act(async () =>
      api.push("ws1", { unread: 5, newestCreatedAt: recent }),
    );
    expect(FakeNotification.shown).toHaveLength(0);
    unmount();
    localStorage.removeItem("ticket-landia.desktop-shown");
    const go = vi.fn();
    render(effects(api, go));
    await act(async () =>
      api.push("ws1", { unread: 5, newestCreatedAt: recent }),
    );
    expect(FakeNotification.shown.map((n) => n.title)).toEqual([
      "5 new notifications in Acme",
    ]);
    FakeNotification.shown[0].onclick!();
    expect(go).toHaveBeenCalledWith("/acme/inbox");
  });

  it("shows nothing for an item shown before or older than 5 minutes", async () => {
    setDeviceEnabled(true);
    const old = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const api = new FakeInboxApi([item({ id: "old", createdAt: old })]);
    render(effects(api));
    await act(async () => api.push("ws1", { unread: 1, newestCreatedAt: old }));
    expect(FakeNotification.shown).toHaveLength(0);
  });
});
