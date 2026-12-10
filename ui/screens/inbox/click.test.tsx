// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "../../components/ui/tooltip.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import type { WorkspaceData } from "../../lib/workspace.js";
import { ALICE, BOB, project, workspace } from "../testing/documents.js";
import { InboxApiProvider } from "./api.js";
import { InboxRoute, validateInboxSearch } from "./route.js";
import { resetCounts } from "./counts.js";
import { setDeviceEnabled } from "./desktop.js";
import { InboxEffects } from "./signals.js";
import { FakeInboxApi, item } from "./testing/fake-inbox-api.js";

vi.mock("../../lib/account.js", async (orig) => ({
  ...(await orig<object>()),
  useAccountPreferences: () => ({
    preferences: { "notifications.desktopPrompt": "dismissed" },
    set: async () => undefined,
    ready: true,
  }),
}));

class FakeNotification {
  static permission = "granted";
  static requestPermission = vi.fn();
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
  resetCounts();
  localStorage.clear();
  FakeNotification.shown = [];
  vi.stubGlobal("Notification", FakeNotification);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const data = (): WorkspaceData => ({
  driveId: "drive",
  slug: "acme",
  workspace: workspace({
    members: [{ address: BOB, handle: "bob", displayName: "Bob" }],
  }),
  projects: [project({ key: "IY" })],
  issues: [],
  plans: [],
  me: ALICE,
  role: "owner",
  roleFor: () => "member",
  folders: new Map(),
});

/** The inbox at /acme/inbox with one recent unread item, `mine`, and the
 * effects that show its desktop notification. */
function renderInbox() {
  setDeviceEnabled(true);
  const recent = new Date().toISOString();
  const api = new FakeInboxApi([
    item({ id: "mine", type: "ASSIGNED", createdAt: recent }),
  ]);
  const root = createRootRoute();
  const inbox = createRoute({
    getParentRoute: () => root,
    path: "/acme/inbox",
    validateSearch: validateInboxSearch,
    component: InboxRoute,
  });
  const router = createRouter({
    routeTree: root.addChildren([inbox]),
    history: createMemoryHistory({ initialEntries: ["/acme/inbox"] }),
  });
  render(
    <TooltipProvider>
      <InboxApiProvider api={api}>
        <WorkspaceProvider data={data()}>
          <InboxEffects
            api={api}
            targets={[{ id: "ws1", name: "Acme", slug: "acme" }]}
            current="ws1"
            preferences={{}}
            path="/acme"
            go={(href) => router.history.push(href)}
            source={undefined}
          />
          <RouterProvider router={router} />
        </WorkspaceProvider>
      </InboxApiProvider>
    </TooltipProvider>,
  );
  return { api, router, recent };
}

async function expectOpened(
  api: FakeInboxApi,
  router: { state: { location: { search: unknown } } },
) {
  await waitFor(() => expect(api.calls).toContain("setRead:mine:true"));
  expect(router.state.location.search).toEqual({ item: "mine" });
  expect(
    document.querySelector('[data-item="mine"]')!.getAttribute("aria-selected"),
  ).toBe("true");
}

describe("the route of the inbox", () => {
  // AC 12-18
  it("keeps the id of ?item= and nothing else", () => {
    expect(validateInboxSearch({ item: "n1" })).toEqual({ item: "n1" });
    expect(validateInboxSearch({ item: "" })).toEqual({ item: undefined });
    expect(validateInboxSearch({ item: 7 })).toEqual({ item: undefined });
    expect(validateInboxSearch({})).toEqual({ item: undefined });
  });

  // AC 11-16
  it("opens the item of a clicked desktop notification, selected and marked read", async () => {
    const { api, router, recent } = renderInbox();
    await screen.findAllByText(/assigned you/);
    expect(api.calls.some((c) => c.startsWith("setRead"))).toBe(false);
    await act(async () =>
      api.push("ws1", { unread: 1, newestCreatedAt: recent }),
    );
    expect(FakeNotification.shown).toHaveLength(1);
    act(() => FakeNotification.shown[0].onclick!());
    await expectOpened(api, router);
  });

  // AC 11-16
  it("in the desktop app, shows it through the shell and opens the item on a click", async () => {
    vi.stubGlobal("Notification", undefined);
    const shown: { title: string; body: string; onClick: () => void }[] = [];
    vi.stubGlobal("phDesktop", {
      notify: (title: string, body: string, onClick: () => void) => {
        shown.push({ title, body, onClick });
        return Promise.resolve();
      },
    });
    const { api, router, recent } = renderInbox();
    await screen.findAllByText(/assigned you/);
    await act(async () =>
      api.push("ws1", { unread: 1, newestCreatedAt: recent }),
    );
    expect(shown).toHaveLength(1);
    expect(shown[0].body).toMatch(/assigned you/);
    act(() => shown[0].onClick());
    await expectOpened(api, router);
  });
});
