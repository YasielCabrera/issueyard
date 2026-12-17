// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IndexApiError } from "../../../lib/index-api.js";
import { t } from "../../../strings/index.js";
import { AT } from "../../testing/documents.js";
import { AgentRequests } from "./agent-requests.js";
import type { AgentsApi, GrantableWorkspace, IncomingPairing } from "./api.js";

afterEach(cleanup);

const DID = "did:key:zDnaeAgentKeyForTheRequestPromptTest1a2b3c4dK7Q2M9XA";

const ACME: GrantableWorkspace = {
  id: "ws-acme",
  name: "Acme",
  slug: "acme",
  role: "owner",
  projects: [],
};
const BETA: GrantableWorkspace = {
  ...ACME,
  id: "ws-beta",
  name: "Beta",
  slug: "beta",
  role: "member",
};

const REQUEST: IncomingPairing = {
  pairingId: "p1",
  code: "ABCD2345EF",
  label: "Claude Code on alice-win",
  fingerprint: DID.slice(-8),
  client: "issueyard-mcp",
  device: { name: "alice-win", os: "windows", dnsName: "alice-win.t.ts.net" },
  expiresAt: AT,
};

function fakeApi(incoming: IncomingPairing[] = [REQUEST]) {
  const calls: string[] = [];
  let delegated = false;
  const api = {
    mine: () => Promise.resolve({ workspaces: [ACME, BETA], agents: [] }),
    usage: () => Promise.resolve([]),
    open: () => Promise.reject(new Error("unused")),
    claim: vi.fn<AgentsApi["claim"]>((input) => {
      calls.push(`claim ${input.code} ${input.label}`);
      return Promise.resolve({ pairingId: "p1" });
    }),
    pairing: (pairingId) => {
      calls.push(`pairing ${pairingId}`);
      return Promise.resolve({
        status: "requested",
        did: DID,
        fingerprint: DID.slice(-8),
      });
    },
    reject: (pairingId) => {
      calls.push(`reject ${pairingId}`);
      return Promise.resolve();
    },
    delegate: (did, days) => {
      calls.push(`delegate ${did} ${days}`);
      delegated = true;
      return Promise.resolve();
    },
    approveServer: () => Promise.reject(new Error("unused")),
    approve: (input) => {
      calls.push(
        `approve ${input.pairingId} ${input.fingerprint} ${input.grants?.map((grant) => `${grant.workspaceId}:${grant.access}:${grant.projectIds === null ? "all" : "some"}:${grant.mayPostToGitHub}`).join(",")}`,
      );
      return delegated
        ? Promise.resolve()
        : Promise.reject(new IndexApiError("DELEGATION_MISSING", "x"));
    },
    grant: () => Promise.resolve(),
    revoke: () => Promise.resolve(),
    incoming: () => Promise.resolve(incoming),
    tailnet: () => Promise.reject(new IndexApiError("NOT_FOUND", "404")),
  } satisfies AgentsApi;
  return { api, calls };
}

describe("the prompt for an agent on one of your Tailscale devices", () => {
  it("names the device and key, and approves with the owned workspaces and the listed fingerprint", async () => {
    const { api, calls } = fakeApi();
    render(<AgentRequests api={api} now={() => new Date(AT)} />);
    expect(
      await screen.findByText(
        t("agentRequest.title", { label: REQUEST.label }),
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        t("agentRequest.device", { device: "alice-win", os: "Windows" }),
      ),
    ).toBeTruthy();
    expect(screen.getByTestId("request-fingerprint").textContent).toBe(
      t("settings.myAgents.key", { fingerprint: REQUEST.fingerprint }),
    );
    expect(screen.queryByRole("textbox")).toBe(null);
    expect(await screen.findByText("Acme")).toBeTruthy();
    expect(screen.queryByText("Beta")).toBe(null);

    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.approve") }),
    );
    await waitFor(() =>
      expect(calls).toEqual([
        `claim ${REQUEST.code} ${REQUEST.label}`,
        "pairing p1",
        `approve p1 ${REQUEST.fingerprint} ws-acme:issues:all:false`,
        `delegate ${DID} 30`,
        `approve p1 ${REQUEST.fingerprint} ws-acme:issues:all:false`,
      ]),
    );
    await waitFor(() =>
      expect(
        screen.queryByText(t("agentRequest.title", { label: REQUEST.label })),
      ).toBe(null),
    );
  });

  it("rejects through the claim", async () => {
    const { api, calls } = fakeApi();
    render(<AgentRequests api={api} now={() => new Date(AT)} />);
    await userEvent.click(
      await screen.findByRole("button", { name: t("settings.agents.reject") }),
    );
    await waitFor(() =>
      expect(calls).toEqual([
        `claim ${REQUEST.code} ${REQUEST.label}`,
        "reject p1",
      ]),
    );
  });

  it("shows a failure in the prompt and retries without spending the code again", async () => {
    const { api, calls } = fakeApi();
    let fail = true;
    api.approve = (input) => {
      calls.push(`approve ${input.pairingId}`);
      if (fail) {
        fail = false;
        return Promise.reject(new IndexApiError("PAIRING_EXPIRED", "x"));
      }
      return Promise.resolve();
    };
    render(<AgentRequests api={api} now={() => new Date(AT)} />);
    const approve = await screen.findByRole("button", {
      name: t("settings.agents.approve"),
    });
    await waitFor(() => expect(approve.hasAttribute("disabled")).toBe(false));
    await userEvent.click(approve);
    expect(await screen.findByRole("alert")).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.approve") }),
    );
    await waitFor(() =>
      expect(calls.filter((call) => call.startsWith("claim"))).toHaveLength(1),
    );
    await waitFor(() =>
      expect(calls.filter((call) => call.startsWith("approve"))).toHaveLength(
        2,
      ),
    );
  });

  it("shows nothing when no device asks", async () => {
    const { api } = fakeApi([]);
    render(<AgentRequests api={api} />);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("dialog")).toBe(null);
  });
});
