// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Workspace } from "document-models/workspace";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IndexApiError } from "../../../lib/index-api.js";
import type { WorkspaceDocument } from "../../../lib/workspace.js";
import { errorSentence } from "../../../lib/errors.js";
import { t } from "../../../strings/index.js";
import { ALICE, AT, BOB, signed, workspace } from "../../testing/documents.js";
import type { AgentsApi, PairingState } from "./api.js";
import { AgentsSettings } from "./screen.js";

afterEach(cleanup);

const DID = "did:key:zDnaeAgentKeyForTheSettingsScreenTest1a2b3c4d";

function fakeApi(states: PairingState[]) {
  const calls: string[] = [];
  const revoke = vi.fn(() => Promise.resolve());
  const api: AgentsApi = {
    usage: () => Promise.resolve([]),
    open: vi.fn(() => {
      calls.push("open");
      return Promise.resolve({ pairingId: "p1", code: "ABCD2345EF" });
    }),
    pairing: () =>
      Promise.resolve(states.length > 1 ? states.shift()! : states[0]),
    reject: vi.fn(() => Promise.resolve()),
    delegate: vi.fn((did: string) => {
      calls.push(`delegate ${did}`);
      return Promise.resolve();
    }),
    approve: vi.fn((input: { fingerprint: string }) => {
      calls.push(`approve ${input.fingerprint}`);
      return input.fingerprint === "1a2b3c4d"
        ? Promise.resolve()
        : Promise.reject(new IndexApiError("FINGERPRINT_MISMATCH", "mismatch"));
    }),
    revoke,
  };
  return { api, calls, revoke };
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
          access: "TICKETS",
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

describe("Settings → Agents", () => {
  it("shows the code and command, then approves only the fingerprint the bridge printed, after Renown", async () => {
    const { api, calls } = fakeApi([
      { status: "waiting" },
      {
        status: "requested",
        fingerprint: "1a2b3c4d",
        did: DID,
        client: "ticket-landia-mcp",
      },
    ]);
    render(
      <AgentsSettings
        workspace={workspace()}
        projects={[]}
        me={ALICE}
        role="owner"
        serverUrl="http://127.0.0.1:7879"
        api={api}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.authorize") }),
    );
    await userEvent.type(
      screen.getByLabelText(t("settings.agents.label")),
      "Claude Code on alice-laptop",
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.create") }),
    );
    expect((await screen.findByTestId("pairing-code")).textContent).toBe(
      "ABCD2345EF",
    );
    expect(
      screen.getByText(
        /npx ticket-landia-mcp pair http:\/\/127\.0\.0\.1:7879 --workspace acme/,
      ),
    ).toBeTruthy();

    const fingerprint = await screen.findByLabelText(
      t("settings.agents.fingerprint"),
      {},
      { timeout: 4000 },
    );
    expect(
      screen.getByText(
        t("settings.agents.request", {
          label: "Claude Code on alice-laptop",
          fingerprint: "1a2b3c4d",
          workspace: "Acme",
        }),
      ),
    ).toBeTruthy();
    await userEvent.type(fingerprint, "00000000");
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.approve") }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      errorSentence("FINGERPRINT_MISMATCH"),
    );

    await userEvent.clear(fingerprint);
    await userEvent.type(fingerprint, "1a2b3c4d");
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.approve") }),
    );
    expect(
      await screen.findByText(
        t("settings.agents.approved", { label: "Claude Code on alice-laptop" }),
      ),
    ).toBeTruthy();
    expect(calls).toEqual([
      "open",
      `delegate ${DID}`,
      "approve 00000000",
      `delegate ${DID}`,
      "approve 1a2b3c4d",
    ]);
  });

  it("lets the member renew in the last week, and the member or an admin revoke", async () => {
    const { api, revoke } = fakeApi([
      { status: "requested", fingerprint: DID.slice(-8), did: DID },
    ]);
    const soon = new Date(
      Date.parse(AT) + 3 * 24 * 60 * 60 * 1000,
    ).toISOString();
    const mine = withAgent(workspace(), ALICE, soon);
    const { rerender } = render(
      <AgentsSettings
        workspace={mine}
        projects={[]}
        me={ALICE}
        role="member"
        serverUrl="x"
        api={api}
        now={() => new Date(AT)}
      />,
    );
    expect(
      screen.getByRole("button", { name: t("settings.agents.renew") }),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.revoke") }),
    );
    await waitFor(() =>
      expect(revoke).toHaveBeenCalledWith(mine.header.id, "agent-a11c"),
    );

    const bobs = withAgent(workspace(), BOB, null);
    rerender(
      <AgentsSettings
        workspace={bobs}
        projects={[]}
        me={ALICE}
        role="member"
        serverUrl="x"
        api={api}
      />,
    );
    expect(
      screen.queryByRole("button", { name: t("settings.agents.revoke") }),
    ).toBeNull();
    expect(
      screen.queryByRole("button", { name: t("settings.agents.renew") }),
    ).toBeNull();
    rerender(
      <AgentsSettings
        workspace={bobs}
        projects={[]}
        me={ALICE}
        role="admin"
        serverUrl="x"
        api={api}
      />,
    );
    expect(
      screen.getByRole("button", { name: t("settings.agents.revoke") }),
    ).toBeTruthy();
  });
});
