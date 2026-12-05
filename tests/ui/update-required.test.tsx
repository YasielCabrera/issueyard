// @vitest-environment happy-dom
// "Update required" (15 "Upgrades and version skew"): a Connect below the
// server's `minimumClientVersion` says so and writes nothing, through the
// document dispatch and through the index client alike.
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setMinimumClientVersion } from "../../ui/lib/client-gate.js";
import { dispatchAsync, type Dispatch } from "../../ui/lib/dispatch.js";
import { graphqlIndexApi } from "../../ui/lib/index-api.js";
import { IndexApiProvider } from "../../ui/lib/use-index-api.js";
import { FakeIndexApi } from "../../ui/screens/testing/fake-index-api.js";
import { UpdateRequired } from "../../ui/shell/update-required.js";
import { t } from "../../ui/strings/index.js";

afterEach(() => {
  cleanup();
  setMinimumClientVersion(undefined);
});

function renderBanner(minimumClientVersion: string) {
  const api = new FakeIndexApi();
  api.minimumClientVersion = minimumClientVersion;
  render(
    <IndexApiProvider api={api}>
      <UpdateRequired />
    </IndexApiProvider>,
  );
}

const index = (fetch: typeof globalThis.fetch) =>
  graphqlIndexApi({
    origin: "http://127.0.0.1:1",
    token: async () => "token",
    fetch,
  });

describe("Update required", () => {
  // AC 15-9
  it("shows the banner and refuses every write locally when the server's minimum is above this build", async () => {
    renderBanner("99.0.0");
    expect(await screen.findByText(t("update.required"))).toBeTruthy();

    const dispatch = vi.fn();
    await expect(
      dispatchAsync(dispatch, { type: "CREATE_TICKET" }),
    ).rejects.toMatchObject({ code: "CLIENT_TOO_OLD" });
    expect(dispatch).not.toHaveBeenCalled();

    const fetch = vi.fn<typeof globalThis.fetch>();
    await expect(
      index(fetch).setHandle({ workspaceId: "w", handle: "alice" }),
    ).rejects.toMatchObject({ code: "CLIENT_TOO_OLD" });
    expect(fetch).not.toHaveBeenCalled();
  });

  // AC 15-9
  it("shows nothing and lets writes through when this build meets the minimum", async () => {
    renderBanner("1.0.0");
    await waitFor(() => expect(screen.queryByRole("alert")).toBeNull());

    const dispatch = vi.fn<Dispatch<unknown>>((_actions, _onErrors, done) =>
      done?.({}, { rejected: [] }),
    );
    await dispatchAsync(dispatch, { type: "CREATE_TICKET" });
    expect(dispatch).toHaveBeenCalledOnce();
  });

  // AC 15-9
  it("keeps reads working while writes are refused", async () => {
    renderBanner("99.0.0");
    await screen.findByText(t("update.required"));
    const fetch = vi.fn<typeof globalThis.fetch>(
      async () =>
        new Response(JSON.stringify({ data: { resolveRef: null } }), {
          headers: { "content-type": "application/json" },
        }),
    );
    await index(fetch).resolveRef({ workspaceId: "w", ref: "TL-1" });
    expect(fetch).toHaveBeenCalledOnce();
  });
});
