// @vitest-environment happy-dom
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GitHubApiError, type HostedGitHubApi } from "../../lib/github-api.js";
import { t } from "../../strings/index.js";
import { renderInRouter } from "../testing/render.js";
import { OpenFile } from "./open-file.js";

afterEach(cleanup);

const hosted = (file: HostedGitHubApi["file"]): HostedGitHubApi => ({
  file,
  appInstallations: () => Promise.resolve([]),
  grantInstallation: () =>
    Promise.resolve({ grantId: "grant-1", accountLogin: "acme" }),
  webhooks: () => Promise.resolve([]),
  rotateWebhook: () =>
    Promise.resolve({ key: "app", url: "", lastDeliveryAt: null }),
});

describe("the Connect /file/<opaque id> page", () => {
  // AC 08-47
  it("opens the ticket the Switchboard names for a reader", async () => {
    const file = vi.fn(() =>
      Promise.resolve({
        workspaceSlug: "acme",
        ticketKey: "WEB-7",
        ticketId: "ticket-7",
        attachmentId: "attachment-1",
      }),
    );
    const { router } = renderInRouter(
      <OpenFile fileId="abc123" api={hosted(file)} />,
      "/file/abc123",
    );
    expect(await screen.findByText(t("file.opening"))).toBeTruthy();
    await waitFor(() =>
      expect(router.state.location.pathname).toBe("/acme/ticket/WEB-7"),
    );
    expect(file).toHaveBeenCalledWith("abc123");
  });

  // AC 08-47
  it("shows the same not-found page for an unknown id and a ticket the caller can't read", async () => {
    for (const code of ["NOT_FOUND", "UNAUTHENTICATED"]) {
      const { router, unmount } = renderInRouter(
        <OpenFile
          fileId="gone"
          api={hosted(() =>
            Promise.reject(new GitHubApiError(code, "Not found.")),
          )}
        />,
        "/file/gone",
      );
      expect(await screen.findByText(t("file.notFound.title"))).toBeTruthy();
      expect(router.state.location.pathname).toBe("/file/gone");
      unmount();
    }
  });

  it("says the Switchboard can't be reached when the call fails for another reason", async () => {
    renderInRouter(
      <OpenFile
        fileId="abc123"
        api={hosted(() => Promise.reject(new GitHubApiError("NETWORK", "x")))}
      />,
      "/file/abc123",
    );
    expect(await screen.findByText(t("file.unreachable.title"))).toBeTruthy();
  });
});
