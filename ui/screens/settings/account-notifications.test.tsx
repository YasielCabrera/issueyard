// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import { t } from "../../strings/index.js";
import { workspace, workspaceData } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import { AccountNotifications } from "./account-notifications.js";

vi.mock("../../lib/account.js", async (orig) => ({
  ...(await orig<object>()),
  useAccountPreferences: () => ({
    preferences: {},
    set: () => Promise.resolve(),
    ready: true,
  }),
}));

describe("Account → Notifications", () => {
  // AC 12-15
  it("keeps this computer's switch apart from what follows the account, and sends auto-watch to Your profile", async () => {
    renderInRouter(
      <WorkspaceProvider
        data={workspaceData(workspace({ name: "Acme", slug: "acme" }))}
      >
        <AccountNotifications />
      </WorkspaceProvider>,
      "/acme/settings/notifications",
    );
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: t("settings.notifications"),
      }),
    ).toBeTruthy();
    expect(screen.getByText(t("settings.scope.account"))).toBeTruthy();
    const device = screen.getByRole("heading", {
      level: 2,
      name: t("settings.desktop.device.title"),
    });
    expect(device.parentElement?.textContent).toContain(
      t("settings.scope.device"),
    );
    expect(screen.getByLabelText(t("settings.desktop.device"))).toBeTruthy();
    expect(
      screen.queryByLabelText(t("settings.notifications.autoWatch")),
    ).toBeNull();
    expect(
      screen
        .getByRole("link", {
          name: t("settings.notifications.autoWatch.link", { name: "Acme" }),
        })
        .getAttribute("href"),
    ).toBe("/acme/settings/profile");
  });
});

describe("Desktop notifications per host", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("in a browser that denied them, says to allow the site", () => {
    vi.stubGlobal("Notification", { permission: "denied" });
    render(<AccountNotifications />);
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
    render(<AccountNotifications />);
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
