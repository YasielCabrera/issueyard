// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Workspace } from "document-models/workspace";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceDocument } from "../../../lib/workspace.js";
import { t } from "../../../strings/index.js";
import { ALICE, AT, BOB, signed, workspace } from "../../testing/documents.js";
import type { AgentsApi } from "./api.js";
import { AgentsSettings } from "./screen.js";

afterEach(cleanup);

const DID = "did:key:zDnaeAgentKeyForTheSettingsScreenTest1a2b3c4d";

function fakeApi() {
  const unused = () => Promise.reject(new Error("not on this page"));
  const revoke = vi.fn<AgentsApi["revoke"]>(() => Promise.resolve());
  const api: AgentsApi = {
    mine: unused,
    usage: () => Promise.resolve([{ id: "agent-a11c", lastUsedAt: null }]),
    open: unused,
    claim: unused,
    pairing: unused,
    reject: unused,
    delegate: unused,
    approveServer: unused,
    approve: unused,
    grant: unused,
    revoke,
    incoming: unused,
    tailnet: unused,
  };
  return { api, revoke };
}

function withAgent(
  document: WorkspaceDocument,
  onBehalfOf: string,
  expiresAt: string | null,
) {
  return Workspace.reducer(
    document,
    signed(
      Workspace.actions.registerAgent({
        entry: {
          id: `agent-${onBehalfOf.slice(2, 6)}`,
          label: "Claude Code on alice-laptop",
          appKey: DID,
          onBehalfOf,
          access: "ISSUES",
          mayPostToGitHub: false,
          createdAt: AT,
          expiresAt,
          revokedAt: null,
        },
        at: AT,
      }),
    ),
  );
}

describe("Workspace → Agents", () => {
  it("lists the workspace's agents and sends pairing to Account → Your agents", () => {
    const { api } = fakeApi();
    const soon = new Date(
      Date.parse(AT) + 3 * 24 * 60 * 60 * 1000,
    ).toISOString();
    render(
      <AgentsSettings
        workspace={withAgent(workspace(), ALICE, soon)}
        me={ALICE}
        role="owner"
        api={api}
        now={() => new Date(AT)}
      />,
    );
    expect(screen.getByText(t("settings.agents.description"))).toBeTruthy();
    expect(screen.getByText("Claude Code on alice-laptop")).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: t("settings.agents.authorize") }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: t("settings.agents.renew") }),
    ).toBeNull();
  });

  it("shows the empty state", () => {
    const { api } = fakeApi();
    render(
      <AgentsSettings
        workspace={workspace()}
        me={ALICE}
        role="owner"
        api={api}
      />,
    );
    expect(screen.getByText(t("settings.agents.empty"))).toBeTruthy();
  });

  it("lets the agent's member or an admin revoke it", async () => {
    const { api, revoke } = fakeApi();
    const mine = withAgent(workspace(), ALICE, null);
    const { rerender } = render(
      <AgentsSettings workspace={mine} me={ALICE} role="member" api={api} />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.revoke") }),
    );
    await waitFor(() =>
      expect(revoke).toHaveBeenCalledWith(mine.header.id, "agent-a11c"),
    );

    const bobs = withAgent(workspace(), BOB, null);
    rerender(
      <AgentsSettings workspace={bobs} me={ALICE} role="member" api={api} />,
    );
    expect(
      screen.queryByRole("button", { name: t("settings.agents.revoke") }),
    ).toBeNull();
    rerender(
      <AgentsSettings workspace={bobs} me={ALICE} role="admin" api={api} />,
    );
    expect(
      screen.getByRole("button", { name: t("settings.agents.revoke") }),
    ).toBeTruthy();
  });
});
