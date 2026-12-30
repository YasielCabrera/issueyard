// @vitest-environment happy-dom
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Workspace } from "document-models/workspace";
import { afterEach, describe, expect, it, vi } from "vitest";
import { errorSentence } from "../../lib/errors.js";
import { WorkspaceProvider } from "../../lib/workspace-context.js";
import type {
  Role,
  WorkspaceAction,
  WorkspaceDocument,
} from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import type { InboxApi } from "../inbox/api.js";
import { FakeInboxApi } from "../inbox/testing/fake-inbox-api.js";
import {
  ALICE,
  BOB,
  documentStore,
  workspace,
  workspaceData,
} from "../testing/documents.js";
import { FakeIndexApi } from "../testing/fake-index-api.js";
import { WorkspaceProfile } from "./workspace-profile.js";

function profile(
  options: {
    role?: Role;
    me?: string;
    lastOwner?: boolean;
    index?: FakeIndexApi;
    inbox?: InboxApi | undefined;
    onGone?: () => void;
  } = {},
) {
  const store = documentStore<WorkspaceDocument, WorkspaceAction>(
    Workspace,
    workspace({
      name: "Acme",
      slug: "acme",
      members: [
        { address: ALICE, handle: "alice" },
        { address: BOB, handle: "bob" },
      ],
    }),
  );
  const role = options.role ?? "member";
  render(
    <WorkspaceProvider data={workspaceData(store.document, role)}>
      <WorkspaceProfile
        workspace={store.document}
        role={role}
        me={options.me ?? BOB}
        lastOwner={options.lastOwner}
        index={options.index ?? new FakeIndexApi()}
        inbox={"inbox" in options ? options.inbox : new FakeInboxApi()}
        onGone={options.onGone}
      />
    </WorkspaceProvider>,
  );
  return store.document.header.id;
}

describe("Your profile in a workspace", () => {
  it("says its settings are only yours, in this workspace", () => {
    profile();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: t("settings.profile.title", { name: "Acme" }),
      }),
    ).toBeTruthy();
    expect(
      screen.getByText(t("settings.scope.member", { name: "Acme" })),
    ).toBeTruthy();
  });

  it("changes the handle through setHandle on the owner", async () => {
    const index = new FakeIndexApi();
    const id = profile({ index });
    const handle = screen.getByLabelText(t("settings.profile.handle"));
    expect(handle).toHaveProperty("value", "bob");
    await userEvent.clear(handle);
    await userEvent.type(handle, "bobby{Enter}");
    await waitFor(() =>
      expect(index.calls.find((c) => c.method === "setHandle")?.input).toEqual({
        workspaceId: id,
        handle: "bobby",
      }),
    );
  });
});

describe("Auto-watch", () => {
  // AC 12-15
  it("is the member's own choice here, and the workspace default isn't", async () => {
    const inbox = new FakeInboxApi();
    profile({ inbox });
    const select = screen.getByLabelText(t("settings.notifications.autoWatch"));
    expect(
      screen.queryByLabelText(t("settings.notifications.workspaceDefault")),
    ).toBeNull();
    await userEvent.click(select);
    await userEvent.click(
      await screen.findByRole("option", {
        name: t("settings.notifications.autoWatch.never"),
      }),
    );
    await waitFor(() => expect(inbox.calls).toContain("setAutoWatch:false"));
  });

  // AC 12-15
  it("is disabled once a call to the workspace's owner fails, and again when it answers", async () => {
    const inbox = new FakeInboxApi();
    const answer = inbox.count.bind(inbox);
    inbox.count = () => Promise.reject(new Error("NETWORK"));
    profile({ inbox });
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
    inbox.count = answer;
    act(() => {
      window.dispatchEvent(new Event("online"));
    });
    await waitFor(() => expect(disabled()).toBe(false));
  });

  it("is disabled with no Switchboard to call", () => {
    profile({ inbox: undefined });
    expect(
      screen.getByText(t("settings.notifications.autoWatch.offline")),
    ).toBeTruthy();
  });
});

describe("Leave workspace", () => {
  // AC 04-13
  it("leaves after confirmation, tells the home, and names the last owner's refusal", async () => {
    const index = new FakeIndexApi();
    const onGone = vi.fn();
    const id = profile({ index, onGone });
    expect(
      screen.queryByRole("button", { name: t("workspace.delete.open") }),
    ).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: t("workspace.leave.open") }),
    );
    index.failNext("leaveWorkspace", "LAST_OWNER");
    await userEvent.click(
      screen.getByRole("button", { name: t("workspace.leave.confirm") }),
    );
    expect((await screen.findByRole("alert")).textContent).toContain(
      errorSentence("LAST_OWNER"),
    );
    expect(onGone).not.toHaveBeenCalled();
    await userEvent.click(
      screen.getByRole("button", { name: t("workspace.leave.confirm") }),
    );
    await waitFor(() => expect(onGone).toHaveBeenCalled());
    expect(
      index.calls
        .map((call) => call.method)
        .filter((m) => /Workspace|Membership/.test(m)),
    ).toEqual(["leaveWorkspace", "leaveWorkspace", "removeMembership"]);
    expect(index.calls.at(-1)).toEqual({
      method: "removeMembership",
      input: { workspaceId: id },
    });
  });

  it("is disabled for the only owner, who is told why", () => {
    profile({ role: "owner", me: ALICE, lastOwner: true });
    expect(
      screen.getByRole("button", { name: t("workspace.leave.open") }),
    ).toHaveProperty("disabled", true);
    expect(
      screen.getByText(t("workspace.leave.lastOwner", { name: "Acme" })),
    ).toBeTruthy();
  });
});
