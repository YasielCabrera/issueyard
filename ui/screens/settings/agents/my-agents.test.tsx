// @vitest-environment happy-dom
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IndexApiError } from "../../../lib/index-api.js";
import { errorSentence } from "../../../lib/errors.js";
import { t } from "../../../strings/index.js";
import { AT } from "../../testing/documents.js";
import type {
  AgentsApi,
  GrantableWorkspace,
  MyAgent,
  MyAgents,
  PairingState,
} from "./api.js";
import { MyAgentsSettings } from "./my-agents.js";

afterEach(cleanup);

const DID = "did:key:zDnaeAgentKeyForTheSettingsScreenTest1a2b3c4d";
const SERVER = "http://127.0.0.1:7879";

const ACME: GrantableWorkspace = {
  id: "ws-acme",
  name: "Acme",
  slug: "acme",
  role: "owner",
  projects: [
    { id: "project-iy", key: "IY", name: "Tracker" },
    { id: "project-ops", key: "OPS", name: "Operations" },
  ],
};
const BETA: GrantableWorkspace = {
  id: "ws-beta",
  name: "Beta",
  slug: "beta",
  role: "member",
  projects: [],
};
const GAMMA: GrantableWorkspace = {
  id: "ws-gamma",
  name: "Gamma",
  slug: "gamma",
  role: "owner",
  projects: [],
};

function agent(overrides: Partial<MyAgent> = {}): MyAgent {
  return {
    id: "agent-1",
    label: "Claude Code on alice-laptop",
    appKey: DID,
    client: "issueyard-mcp",
    expiresAt: null,
    grants: [
      {
        workspaceId: ACME.id,
        access: "issues",
        mayPostToGitHub: false,
        defaultProjectId: null,
        projectIds: null,
        revokedAt: null,
        lastUsedAt: null,
      },
      {
        workspaceId: BETA.id,
        access: "read-only",
        mayPostToGitHub: false,
        defaultProjectId: null,
        projectIds: null,
        revokedAt: null,
        lastUsedAt: null,
      },
    ],
    ...overrides,
  };
}

/** A Switchboard that keeps the member's agents and applies grants and revocations to them. */
function fakeApi(initial: MyAgents, states: PairingState[] = []) {
  const data: MyAgents = structuredClone(initial);
  const calls: string[] = [];
  const api = {
    mine: vi.fn<AgentsApi["mine"]>(() =>
      Promise.resolve(structuredClone(data)),
    ),
    usage: () => Promise.resolve([]),
    open: vi.fn<AgentsApi["open"]>(() => {
      calls.push("open");
      return Promise.resolve({ pairingId: "p1", code: "ABCD2345EF" });
    }),
    pairing: () =>
      Promise.resolve(states.length > 1 ? states.shift()! : states[0]),
    reject: vi.fn<AgentsApi["reject"]>(() => Promise.resolve()),
    delegate: vi.fn<AgentsApi["delegate"]>((did) => {
      calls.push(`delegate ${did}`);
      return Promise.resolve();
    }),
    approve: vi.fn<AgentsApi["approve"]>((input) => {
      calls.push(`approve ${input.fingerprint}`);
      return input.fingerprint === DID.slice(-8)
        ? Promise.resolve()
        : Promise.reject(new IndexApiError("FINGERPRINT_MISMATCH", "mismatch"));
    }),
    grant: vi.fn<AgentsApi["grant"]>((agentId, grant) => {
      const entry = data.agents.find((each) => each.id === agentId)!;
      const others = entry.grants.filter(
        (each) => each.workspaceId !== grant.workspaceId,
      );
      entry.grants = [
        ...others,
        { ...grant, revokedAt: null, lastUsedAt: null },
      ];
      return Promise.resolve();
    }),
    revoke: vi.fn<AgentsApi["revoke"]>((workspaceId, agentId) => {
      const entry = data.agents.find((each) => each.id === agentId)!;
      entry.grants = entry.grants.map((each) =>
        each.workspaceId === workspaceId ? { ...each, revokedAt: AT } : each,
      );
      return Promise.resolve();
    }),
  } satisfies AgentsApi;
  return { api, calls };
}

function show(api: AgentsApi, now = new Date(AT)) {
  render(<MyAgentsSettings serverUrl={SERVER} api={api} now={() => now} />);
}

async function pick(trigger: HTMLElement, option: string) {
  await userEvent.click(trigger);
  await userEvent.click(await screen.findByRole("option", { name: option }));
}

const grantRow = (name: string) => screen.getByRole("group", { name });

const projectsButton = (workspace: string) =>
  within(grantRow(workspace)).getByRole("button", {
    name: t("settings.agents.projects"),
  });

/** Opens the workspace's Projects menu, clicks each item, then closes it. */
async function chooseProjects(workspace: string, items: string[]) {
  await userEvent.click(projectsButton(workspace));
  for (const item of items)
    await userEvent.click(
      await screen.findByRole("menuitemcheckbox", {
        name: new RegExp(`^${item}`),
      }),
    );
  await userEvent.keyboard("{Escape}");
}

describe("Account → Your agents", () => {
  it("names the server and shows the empty state", async () => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [] });
    show(api);
    expect(await screen.findByText(t("settings.myAgents.empty"))).toBeTruthy();
    expect(
      screen.getByText(t("settings.myAgents.server", { server: SERVER })),
    ).toBeTruthy();
  });

  it("pairs one agent for two workspaces and approves both grants after Renown", async () => {
    const { api, calls } = fakeApi({ workspaces: [ACME, BETA], agents: [] }, [
      { status: "waiting" },
      {
        status: "requested",
        fingerprint: DID.slice(-8),
        did: DID,
        client: "issueyard-mcp",
      },
    ]);
    show(api);
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("settings.agents.authorize"),
      }),
    );
    const create = screen.getByRole("button", {
      name: t("settings.agents.create"),
    });
    await userEvent.type(
      screen.getByLabelText(t("settings.agents.label")),
      "Claude Code on alice-laptop",
    );
    expect(create.hasAttribute("disabled")).toBe(true);

    await userEvent.click(screen.getByRole("checkbox", { name: "Acme" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Beta" }));
    await chooseProjects("Acme", ["Tracker"]);
    await pick(
      within(grantRow("Beta")).getByRole("combobox", {
        name: t("settings.agents.access"),
      }),
      t("settings.agents.access.readOnly"),
    );
    await userEvent.click(
      within(grantRow("Beta")).getByRole("switch", {
        name: t("settings.agents.github"),
      }),
    );
    await userEvent.click(create);

    expect((await screen.findByTestId("pairing-code")).textContent).toBe(
      "ABCD2345EF",
    );
    expect(screen.getByText(`npx issueyard-mcp pair ${SERVER}`)).toBeTruthy();
    expect(api.open).toHaveBeenCalledWith({
      label: "Claude Code on alice-laptop",
    });

    const fingerprint = await screen.findByLabelText(
      t("settings.agents.fingerprint"),
      {},
      { timeout: 4000 },
    );
    expect(
      screen.getByText(
        t("settings.agents.request", {
          label: "Claude Code on alice-laptop",
          fingerprint: DID.slice(-8),
          workspaces: "Acme and Beta",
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
    await userEvent.type(fingerprint, DID.slice(-8));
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
      `approve ${DID.slice(-8)}`,
    ]);
    expect(api.approve).toHaveBeenLastCalledWith({
      pairingId: "p1",
      fingerprint: DID.slice(-8),
      grants: [
        {
          workspaceId: ACME.id,
          access: "issues",
          mayPostToGitHub: false,
          defaultProjectId: null,
          projectIds: ["project-iy"],
        },
        {
          workspaceId: BETA.id,
          access: "read-only",
          mayPostToGitHub: true,
          defaultProjectId: null,
          projectIds: null,
        },
      ],
    });
  });

  it("selects only the workspaces the member owns, and none", async () => {
    const { api } = fakeApi({ workspaces: [ACME, BETA, GAMMA], agents: [] });
    show(api);
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("settings.agents.authorize"),
      }),
    );
    const checked = () =>
      screen
        .getAllByRole("checkbox")
        .filter((box) => box.getAttribute("aria-checked") === "true")
        .map((box) => box.getAttribute("aria-label"));

    await userEvent.click(
      screen.getByRole("button", { name: t("settings.myAgents.owned") }),
    );
    expect(checked()).toEqual(["Acme", "Gamma"]);
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.myAgents.selectAll") }),
    );
    expect(checked()).toEqual(["Acme", "Beta", "Gamma"]);
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.myAgents.selectNone") }),
    );
    expect(checked()).toEqual([]);
  });

  it("changes an agent's access in one workspace with grantAgent", async () => {
    const { api } = fakeApi({ workspaces: [ACME, BETA], agents: [agent()] });
    show(api);
    await pick(
      within(await screen.findByRole("group", { name: "Acme" })).getByRole(
        "combobox",
        { name: t("settings.agents.access") },
      ),
      t("settings.agents.access.readOnly"),
    );
    await waitFor(() =>
      expect(api.grant).toHaveBeenCalledWith("agent-1", {
        workspaceId: ACME.id,
        access: "read-only",
        mayPostToGitHub: false,
        defaultProjectId: null,
        projectIds: null,
      }),
    );
    await waitFor(() =>
      expect(
        within(grantRow("Acme")).getByRole("combobox", {
          name: t("settings.agents.access"),
        }).textContent,
      ).toBe(t("settings.agents.access.readOnly")),
    );
    expect(api.mine).toHaveBeenCalledTimes(2);
  });

  it("defaults to all projects and saves a paired agent's projects once the menu closes", async () => {
    const { api } = fakeApi({ workspaces: [ACME, BETA], agents: [agent()] });
    show(api);
    await screen.findByRole("group", { name: "Acme" });
    expect(projectsButton("Acme").textContent).toBe(
      t("settings.agents.projects.all"),
    );

    await chooseProjects("Acme", ["Tracker", "Operations"]);
    await waitFor(() =>
      expect(api.grant).toHaveBeenCalledWith("agent-1", {
        workspaceId: ACME.id,
        access: "issues",
        mayPostToGitHub: false,
        defaultProjectId: null,
        projectIds: ["project-iy", "project-ops"],
      }),
    );
    expect(api.grant).toHaveBeenCalledTimes(1);
    await waitFor(() =>
      expect(projectsButton("Acme").textContent).toBe(
        t("settings.agents.projects.some", { count: 2 }),
      ),
    );

    await chooseProjects("Acme", ["Operations"]);
    await waitFor(() =>
      expect(projectsButton("Acme").textContent).toBe("Tracker"),
    );
    await chooseProjects("Acme", [t("settings.agents.projects.all")]);
    await waitFor(() =>
      expect(api.grant).toHaveBeenLastCalledWith(
        "agent-1",
        expect.objectContaining({ workspaceId: ACME.id, projectIds: null }),
      ),
    );
    expect(api.grant).toHaveBeenCalledTimes(3);
  });

  it("goes back to all projects when the last project is unchecked", async () => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [] });
    show(api);
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("settings.agents.authorize"),
      }),
    );
    await userEvent.click(screen.getByRole("checkbox", { name: "Acme" }));
    await userEvent.click(projectsButton("Acme"));
    const all = await screen.findByRole("menuitemcheckbox", {
      name: t("settings.agents.projects.all"),
    });
    const tracker = screen.getByRole("menuitemcheckbox", { name: /^Tracker/ });
    await userEvent.click(tracker);
    expect(all.getAttribute("aria-checked")).toBe("false");
    expect(tracker.getAttribute("aria-checked")).toBe("true");
    await userEvent.click(tracker);
    expect(all.getAttribute("aria-checked")).toBe("true");
    await userEvent.keyboard("{Escape}");
    expect(projectsButton("Acme").textContent).toBe(
      t("settings.agents.projects.all"),
    );
  });

  it("removes the agent from one workspace", async () => {
    const { api } = fakeApi({ workspaces: [ACME, BETA], agents: [agent()] });
    show(api);
    await userEvent.click(
      within(await screen.findByRole("group", { name: "Beta" })).getByRole(
        "button",
        { name: t("settings.myAgents.remove") },
      ),
    );
    await waitFor(() =>
      expect(
        within(grantRow("Beta")).getByText(t("settings.myAgents.removed")),
      ).toBeTruthy(),
    );
    expect(api.revoke).toHaveBeenCalledTimes(1);
    expect(api.revoke).toHaveBeenCalledWith(BETA.id, "agent-1");
    expect(within(grantRow("Beta")).queryByRole("combobox")).toBeNull();
    expect(
      within(grantRow("Beta")).queryByRole("button", {
        name: t("settings.myAgents.remove"),
      }),
    ).toBeNull();
    expect(
      within(grantRow("Acme")).getByRole("button", {
        name: t("settings.myAgents.remove"),
      }),
    ).toBeTruthy();
  });

  it("revokes every live grant with Revoke everywhere", async () => {
    const removed = agent();
    removed.grants.push({
      workspaceId: GAMMA.id,
      access: "issues",
      mayPostToGitHub: false,
      defaultProjectId: null,
      projectIds: null,
      revokedAt: AT,
      lastUsedAt: null,
    });
    const { api } = fakeApi({
      workspaces: [ACME, BETA, GAMMA],
      agents: [removed],
    });
    show(api);
    await userEvent.click(
      await screen.findByRole("button", {
        name: t("settings.myAgents.revokeAll"),
      }),
    );
    await waitFor(() =>
      expect(screen.getAllByText(t("settings.myAgents.removed"))).toHaveLength(
        3,
      ),
    );
    expect(api.revoke.mock.calls).toEqual([
      [ACME.id, "agent-1"],
      [BETA.id, "agent-1"],
    ]);
    expect(screen.getByText(`· ${t("settings.agents.revoked")}`)).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: t("settings.myAgents.revokeAll") }),
    ).toBeNull();
  });

  it("adds the agent to a workspace it has no grant in", async () => {
    const { api } = fakeApi({
      workspaces: [ACME, BETA, GAMMA],
      agents: [agent()],
    });
    show(api);
    await userEvent.click(
      await screen.findByRole("combobox", { name: t("settings.myAgents.add") }),
    );
    const options = await screen.findAllByRole("option");
    expect(options.map((option) => option.textContent)).toEqual(["Gamma"]);
    await userEvent.click(options[0]);
    await waitFor(() =>
      expect(api.grant).toHaveBeenCalledWith("agent-1", {
        workspaceId: GAMMA.id,
        access: "issues",
        mayPostToGitHub: false,
        defaultProjectId: null,
        projectIds: null,
      }),
    );
    expect(await screen.findByRole("group", { name: "Gamma" })).toBeTruthy();
  });

  it("renews an agent in its last week without new grants", async () => {
    const soon = new Date(
      Date.parse(AT) + 3 * 24 * 60 * 60 * 1000,
    ).toISOString();
    const { api, calls } = fakeApi({
      workspaces: [ACME, BETA],
      agents: [agent({ expiresAt: soon })],
    });
    show(api);
    await userEvent.click(
      await screen.findByRole("button", { name: t("settings.agents.renew") }),
    );
    expect(
      await screen.findByText(
        t("settings.agents.request", {
          label: "Claude Code on alice-laptop",
          fingerprint: DID.slice(-8),
          workspaces: "Acme and Beta",
        }),
      ),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.approve") }),
    );
    expect(
      await screen.findByText(
        t("settings.agents.approved", { label: "Claude Code on alice-laptop" }),
      ),
    ).toBeTruthy();
    expect(api.open).toHaveBeenCalledWith({ agentId: "agent-1" });
    expect(api.approve).toHaveBeenCalledWith({
      pairingId: "p1",
      fingerprint: DID.slice(-8),
    });
    expect(calls).toEqual([
      "open",
      `delegate ${DID}`,
      `approve ${DID.slice(-8)}`,
    ]);
  });

  it("offers Renew only in the last week", async () => {
    const later = new Date(
      Date.parse(AT) + 30 * 24 * 60 * 60 * 1000,
    ).toISOString();
    const { api } = fakeApi({
      workspaces: [ACME, BETA],
      agents: [agent({ expiresAt: later })],
    });
    show(api);
    await screen.findByRole("button", {
      name: t("settings.myAgents.revokeAll"),
    });
    expect(
      screen.queryByRole("button", { name: t("settings.agents.renew") }),
    ).toBeNull();
  });
});
