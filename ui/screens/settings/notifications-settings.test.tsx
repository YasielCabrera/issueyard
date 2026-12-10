// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { Workspace } from "document-models/workspace";
import { afterEach, describe, expect, it, vi } from "vitest";
import { t } from "../../strings/index.js";
import { FakeInboxApi } from "../inbox/testing/fake-inbox-api.js";
import { ALICE, BOB, documentStore, workspace } from "../testing/documents.js";
import { DesktopNotifications } from "./desktop-notifications.js";
import { WorkspaceNotifications } from "./workspace-notifications.js";
import type {
  WorkspaceAction,
  WorkspaceDocument,
} from "../../lib/workspace.js";

vi.mock("../../lib/account.js", async (orig) => ({
  ...(await orig<object>()),
  useAccountPreferences: () => ({
    preferences: {},
    set: async () => undefined,
    ready: true,
  }),
}));

afterEach(cleanup);

const store = () =>
  documentStore<WorkspaceDocument, WorkspaceAction>(
    Workspace,
    workspace({
      members: [
        { address: ALICE, handle: "alice" },
        { address: BOB, handle: "bob" },
      ],
    }),
  );

describe("Auto-watch", () => {
  // AC 12-15
  it("is on Workspace → Notifications, not on Account → Desktop notifications", () => {
    const s = store();
    const view = render(
      <WorkspaceNotifications
        workspace={s.document}
        role="member"
        me={BOB}
        dispatch={s.dispatch}
        api={new FakeInboxApi()}
      />,
    );
    expect(
      screen.getByLabelText(t("settings.notifications.autoWatch")),
    ).toBeTruthy();
    expect(
      screen.queryByLabelText(t("settings.notifications.workspaceDefault")),
    ).toBeNull();
    view.unmount();
    render(<DesktopNotifications />);
    expect(
      screen.queryByText(t("settings.notifications.autoWatch")),
    ).toBeNull();
    expect(screen.getByLabelText(t("settings.desktop.device"))).toBeTruthy();
  });

  // AC 12-15
  it("is disabled once a call to the workspace's owner fails, and again when it answers", async () => {
    const s = store();
    const api = new FakeInboxApi();
    const answer = api.count.bind(api);
    api.count = () => Promise.reject(new Error("NETWORK"));
    render(
      <WorkspaceNotifications
        workspace={s.document}
        role="member"
        me={BOB}
        dispatch={s.dispatch}
        api={api}
      />,
    );
    const disabled = () => {
      const trigger = screen.getByLabelText(
        t("settings.notifications.autoWatch"),
      );
      return (
        trigger.hasAttribute("disabled") ||
        trigger.getAttribute("data-disabled") !== null
      );
    };
    await waitFor(() => expect(disabled()).toBe(true));
    expect(
      screen.getByText(t("settings.notifications.autoWatch.offline")),
    ).toBeTruthy();
    api.count = answer;
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(disabled()).toBe(false));
  });

  it("is disabled with no Switchboard to call", () => {
    const s = store();
    render(
      <WorkspaceNotifications
        workspace={s.document}
        role="member"
        me={BOB}
        dispatch={s.dispatch}
        api={undefined}
      />,
    );
    expect(
      screen.getByText(t("settings.notifications.autoWatch.offline")),
    ).toBeTruthy();
  });

  it("lets an admin set the workspace default through SET_WORKSPACE_SETTINGS", async () => {
    const s = store();
    render(
      <WorkspaceNotifications
        workspace={s.document}
        role="admin"
        me={ALICE}
        dispatch={s.dispatch}
        api={new FakeInboxApi()}
      />,
    );
    screen.getByLabelText(t("settings.notifications.workspaceDefault")).click();
    await vi.waitFor(() =>
      expect(s.dispatched.map((a) => a.type)).toEqual([
        "SET_WORKSPACE_SETTINGS",
      ]),
    );
    expect(s.document.state.global.settings.autoWatch).toBe(true);
  });
});

describe("Desktop notifications per host", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("in a browser that denied them, says to allow the site", () => {
    vi.stubGlobal("Notification", { permission: "denied" });
    render(<DesktopNotifications />);
    expect(screen.getByText(t("settings.desktop.blocked"))).toBeTruthy();
    expect(
      screen
        .getByLabelText(t("settings.desktop.device"))
        .hasAttribute("disabled"),
    ).toBe(true);
  });

  it("in the desktop app, turns on through the shell although the webview denies them", async () => {
    vi.stubGlobal("Notification", { permission: "denied" });
    vi.stubGlobal("phDesktop", { notify: () => Promise.resolve() });
    render(<DesktopNotifications />);
    expect(screen.queryByText(t("settings.desktop.blocked"))).toBeNull();
    expect(
      screen.getByText(t("settings.desktop.device.descriptionApp")),
    ).toBeTruthy();
    const device = screen.getByLabelText(t("settings.desktop.device"));
    act(() => device.click());
    await waitFor(() =>
      expect(device.getAttribute("aria-checked")).toBe("true"),
    );
  });
});
