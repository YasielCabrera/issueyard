// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { GitHubApi, HostedGitHubApi } from "../../lib/github-api.js";
import { t } from "../../strings/index.js";
import { GitHubHosted } from "./github-hosted.js";

afterEach(cleanup);

const never = () => new Promise<never>(() => undefined);

function apis(overrides: Partial<HostedGitHubApi> = {}) {
  const grantInstallation = vi.fn(
    (_workspaceId: string, _installationId: number) =>
      Promise.resolve({ grantId: "grant-1", accountLogin: "acme" }),
  );
  const addConnection = vi.fn(
    (input: { id: string; workspaceId: string; grantId: string }) =>
      Promise.resolve({
        id: input.id,
        host: "github.com",
        kind: "APP_INSTALLATION",
        accountLogin: "acme",
        ownerAddress: "0xa",
      }),
  );
  const hosted: HostedGitHubApi = {
    file: never,
    appInstallations: () =>
      Promise.resolve([
        { installationId: 11, accountLogin: "acme", repositoryCount: 2 },
        { installationId: 12, accountLogin: "globex", repositoryCount: null },
      ]),
    grantInstallation,
    webhooks: () =>
      Promise.resolve([
        {
          key: "app",
          url: "https://home.test/webhooks/abc",
          lastDeliveryAt: "2026-03-02T09:57:00Z",
        },
      ]),
    rotateWebhook: vi.fn(() =>
      Promise.resolve({
        key: "app",
        url: "https://home.test/webhooks/def",
        lastDeliveryAt: null,
      }),
    ),
    ...overrides,
  };
  return {
    hosted,
    grantInstallation,
    addConnection,
    api: { addConnection } as unknown as GitHubApi,
  };
}

const show = (hosted: HostedGitHubApi, api: GitHubApi, logins: string[] = []) =>
  render(
    <GitHubHosted
      workspaceId="workspace-1"
      api={api}
      hosted={hosted}
      connectedLogins={logins}
      onChanged={() => undefined}
      now={new Date("2026-03-02T10:00:00Z")}
    />,
  );

describe("Settings → GitHub on a hosted Switchboard", () => {
  it("lists the app's installations and adds one as a connection through a grant", async () => {
    const { hosted, api, grantInstallation, addConnection } = apis();
    show(hosted, api, ["globex"]);
    expect(await screen.findByText("acme")).toBeTruthy();
    expect(
      screen.getByText(t("github.installations.repositories", { count: 2 })),
    ).toBeTruthy();
    expect(
      screen
        .getByRole<HTMLButtonElement>("button", {
          name: t("github.installations.added"),
        })
        .hasAttribute("disabled"),
    ).toBe(true);
    await userEvent.click(
      screen.getByRole("button", { name: t("github.installations.add") }),
    );
    await waitFor(() => expect(addConnection).toHaveBeenCalled());
    expect(addConnection.mock.calls[0][0]).toMatchObject({
      workspaceId: "workspace-1",
      grantId: "grant-1",
    });
    expect(grantInstallation).toHaveBeenCalledWith("workspace-1", 11);
  });

  it("shows the webhook URL with its last delivery, and rotating replaces it", async () => {
    const { hosted, api } = apis();
    show(hosted, api);
    const url = await screen.findByLabelText<HTMLInputElement>(
      t("github.webhook.url"),
    );
    expect(url.value).toBe("https://home.test/webhooks/abc");
    expect(
      screen.getByText(t("github.webhook.lastDelivery", { time: "3m ago" })),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: t("github.webhook.rotate") }),
    );
    await waitFor(() =>
      expect(url.value).toBe("https://home.test/webhooks/def"),
    );
    expect(screen.getByText(t("github.webhook.rotated"))).toBeTruthy();
  });

  it("shows nothing where the Switchboard has no app", async () => {
    const { hosted, api } = apis({
      appInstallations: () => Promise.reject(new Error("404")),
    });
    const { container } = show(hosted, api);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(container.textContent).toBe("");
  });
});
