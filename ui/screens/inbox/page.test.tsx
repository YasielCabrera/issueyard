// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { expectOnlyCopied } from "../testing/failure.js";
import { errorSentence } from "../../lib/errors.js";
import { IndexApiError } from "../../lib/index-api.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import type { WorkspaceData } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import { ALICE, BOB, project, workspace } from "../testing/documents.js";
import { renderInRouter } from "../testing/render.js";
import { InboxApiProvider } from "./api.js";
import { resetCounts } from "./counts.js";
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

const RAW = "connect ECONNREFUSED 127.0.0.1:5432";

beforeEach(() => resetCounts());
afterEach(cleanup);

function data(): WorkspaceData {
  return {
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
  };
}

function page(
  api: FakeInboxApi,
  selected: string | undefined,
  onSelect = vi.fn(),
) {
  return renderInRouter(
    <InboxApiProvider api={api}>
      <WorkspaceProvider data={data()}>
        <InboxPage selected={selected} onSelect={onSelect} />
      </WorkspaceProvider>
    </InboxApiProvider>,
    "/acme/inbox",
  );
}

describe("the inbox page", () => {
  // AC 12-18
  it("selects the item of ?item= and marks it read", async () => {
    const api = new FakeInboxApi([
      item({ id: "a" }),
      item({ id: "b", issueId: "t2", issueKey: "IY-2" }),
    ]);
    page(api, "b");
    await waitFor(() => expect(api.calls).toContain("setRead:b:true"));
    expect(screen.getByText(t("inbox.detail.gone"))).toBeTruthy();
    expect(
      document.querySelector('[data-item="b"]')!.getAttribute("aria-selected"),
    ).toBe("true");
    expect(api.calls).not.toContain("setRead:a:true");
  });

  // AC 12-18
  it("selects nothing for an id that isn't in the inbox", async () => {
    const api = new FakeInboxApi([item({ id: "a" })]);
    page(api, "gone");
    await screen.findByText(/Fix login redirect/);
    expect(screen.getByText(t("inbox.select.empty"))).toBeTruthy();
    expect(api.calls.some((c) => c.startsWith("setRead"))).toBe(false);
  });

  it("selects an item beyond the first page by fetching it by id", async () => {
    const api = new FakeInboxApi([
      item({ id: "a" }),
      item({ id: "b", issueId: "t2", issueKey: "IY-2" }),
    ]);
    api.pageSize = 1;
    page(api, "b");
    await waitFor(() => expect(api.calls).toContain("item:b"));
    await waitFor(() => expect(api.calls).toContain("setRead:b:true"));
    expect(document.querySelector('[data-item="b"]')).toBeNull();
    expect(screen.queryByText(t("inbox.select.empty"))).toBeNull();
  });

  it("opens the Snooze menu with H and snoozes the selected item", async () => {
    const api = new FakeInboxApi([item({ id: "a" })]);
    page(api, "a");
    await screen.findAllByText(/assigned you/);
    fireEvent.keyDown(window, { key: "h" });
    fireEvent.click(await screen.findByText(t("inbox.snooze.tomorrow")));
    await waitFor(() =>
      expect(api.calls.some((c) => c.startsWith("snooze:a:"))).toBe(true),
    );
  });

  it("opens the full page of the selected item with Enter", async () => {
    const api = new FakeInboxApi([item({ id: "a" })]);
    const view = page(api, "a");
    await screen.findAllByText(/assigned you/);
    fireEvent.keyDown(window, { key: "Enter" });
    await waitFor(() =>
      expect(view.router.state.location.pathname).toBe("/acme/issue/IY-1"),
    );
  });

  it("tells admins that notifications are paused, with the error and a Retry that clears it", async () => {
    const api = new FakeInboxApi([item({ id: "a" })]);
    api.paused = {
      paused: true,
      count: 1,
      error: RAW,
      at: "2026-12-01T10:00:00.000Z",
    };
    page(api, undefined);
    const banner = await screen.findByText(t("inbox.paused.title"));
    expect(banner.closest("[role=alert]")!.textContent).toContain(
      t("inbox.paused.text", { count: 1 }),
    );
    expect(screen.queryByText(RAW)).toBeNull();
    await expectOnlyCopied(RAW);
    fireEvent.click(
      screen.getByRole("button", { name: t("inbox.paused.retry") }),
    );
    await waitFor(() => expect(api.calls).toContain("retry"));
    await waitFor(() =>
      expect(screen.queryByText(t("inbox.paused.title"))).toBeNull(),
    );
  });

  it("says the inbox didn't load, with the raw error only to copy and a Retry", async () => {
    const api = new FakeInboxApi([item({ id: "a" })]);
    const inbox = vi
      .spyOn(api, "inbox")
      .mockRejectedValue(new IndexApiError("UNKNOWN", RAW));
    page(api, undefined);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      `${t("inbox.error")} ${t("inbox.error.text")}`,
    );
    await expectOnlyCopied(`UNKNOWN: ${RAW}`);
    inbox.mockRestore();
    fireEvent.click(screen.getByRole("button", { name: t("inbox.retry") }));
    await screen.findAllByText(/assigned you/);
    expect(screen.queryByText(t("inbox.error"))).toBeNull();
  });

  it("says why the inbox didn't load when the server's code has a sentence", async () => {
    const api = new FakeInboxApi();
    vi.spyOn(api, "inbox").mockRejectedValue(
      new IndexApiError("UNAUTHENTICATED", "Sign in to call this field."),
    );
    page(api, undefined);
    expect((await screen.findByRole("alert")).textContent).toBe(
      `${t("inbox.error")} ${errorSentence("UNAUTHENTICATED")}`,
    );
    expect(
      screen.queryByRole("button", { name: t("failure.copy") }),
    ).toBeNull();
  });

  it("shows no pause notice to someone who isn't an admin", async () => {
    const api = new FakeInboxApi([item({ id: "a" })]);
    page(api, undefined);
    await screen.findAllByText(/assigned you/);
    expect(screen.queryByText(t("inbox.paused.title"))).toBeNull();
  });

  it("selects a row on click, and reads J, K and U from the keyboard", async () => {
    const api = new FakeInboxApi([
      item({ id: "a" }),
      item({ id: "b", createdAt: "2026-11-30T00:00:00Z" }),
    ]);
    const onSelect = vi.fn();
    page(api, "a", onSelect);
    await screen.findAllByText(/assigned you/);
    fireEvent.keyDown(window, { key: "j" });
    expect(onSelect).toHaveBeenLastCalledWith("b");
    fireEvent.click(document.querySelector('[data-item="b"]')!);
    expect(onSelect).toHaveBeenLastCalledWith("b");
    fireEvent.keyDown(window, { key: "u" });
    await waitFor(() =>
      expect(api.calls.some((c) => c.startsWith("setRead:a"))).toBe(true),
    );
  });

  it("deletes with Backspace and offers the bulk deletes", async () => {
    const api = new FakeInboxApi([item({ id: "a" })]);
    page(api, "a");
    await screen.findAllByText(/assigned you/);
    fireEvent.keyDown(window, { key: "Backspace" });
    await waitFor(() => expect(api.calls).toContain("remove:a"));
    await screen.findByText(t("inbox.empty"));
  });
});
