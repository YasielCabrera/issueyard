// @vitest-environment happy-dom
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { expectOnlyCopied } from "../../testing/failure.js";
import { IndexApiError } from "../../../lib/index-api.js";
import { errorSentence } from "../../../lib/errors.js";
import { t } from "../../../strings/index.js";
import {
  desktopAgents,
  type AgentConnector,
  type ConnectAgentOutcome,
  type PairArrival,
} from "../../../lib/desktop-agents.js";
import { AT } from "../../testing/documents.js";
import type {
  AgentsApi,
  GrantableWorkspace,
  MyAgent,
  MyAgents,
  PairingState,
} from "./api.js";
import { MyAgentsSettings, setupCommand } from "./my-agents.js";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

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
function fakeApi(
  initial: MyAgents,
  states: PairingState[] = [],
  held: { serverSignedOut?: boolean; delegated?: boolean } = {},
) {
  let { serverSignedOut = false, delegated = false } = held;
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
    claim: vi.fn<AgentsApi["claim"]>((input) => {
      calls.push(`claim ${input.code}`);
      return input.code === "WXYZ2345AB"
        ? Promise.resolve({ pairingId: "p2" })
        : Promise.reject(new IndexApiError("PAIRING_NOT_FOUND", "no"));
    }),
    pairing: () =>
      Promise.resolve(states.length > 1 ? states.shift()! : states[0]),
    reject: vi.fn<AgentsApi["reject"]>((pairingId) => {
      calls.push(`reject ${pairingId}`);
      return Promise.resolve();
    }),
    delegate: vi.fn<AgentsApi["delegate"]>((did, days, watch) => {
      calls.push(`delegate ${did} ${days}d`);
      watch?.onPage?.({
        key: "agent",
        reopen: () => void calls.push("reopen agent"),
      });
      delegated = true;
      return Promise.resolve();
    }),
    approveServer: vi.fn<AgentsApi["approveServer"]>((watch) => {
      calls.push("approve server");
      watch?.onPage?.({ key: "server", reopen: () => undefined });
      serverSignedOut = false;
      return Promise.resolve();
    }),
    approve: vi.fn<AgentsApi["approve"]>((input) => {
      calls.push(`approve ${input.fingerprint}`);
      const code = serverSignedOut
        ? "SERVER_SIGNED_OUT"
        : input.fingerprint !== DID.slice(-8)
          ? "FINGERPRINT_MISMATCH"
          : delegated
            ? undefined
            : "DELEGATION_MISSING";
      if (code) return Promise.reject(new IndexApiError(code, "refused"));
      for (const entry of data.agents)
        entry.expiresAt = new Date(
          Date.parse(AT) + 30 * 24 * 60 * 60 * 1000,
        ).toISOString();
      return Promise.resolve();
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
    incoming: () => Promise.resolve([]),
    tailnet: () => Promise.reject(new IndexApiError("NOT_FOUND", "404")),
  } satisfies AgentsApi;
  return { api, calls };
}

/** Keeps Renown's page open until the returned function is called. */
function holdDelegation(api: ReturnType<typeof fakeApi>["api"]) {
  const delegate = api.delegate.getMockImplementation()!;
  let finish = () => {};
  const approved = new Promise<void>((resolve) => (finish = resolve));
  api.delegate.mockImplementation(async (...args) => {
    await delegate(...args);
    await approved;
  });
  return finish;
}

function show(
  api: AgentsApi,
  now = new Date(AT),
  extra: Partial<Parameters<typeof MyAgentsSettings>[0]> = {},
) {
  render(
    <MyAgentsSettings
      serverUrl={SERVER}
      api={api}
      now={() => now}
      {...extra}
    />,
  );
}

const APP = "/Applications/Issueyard.app/Contents";
const BRIDGE = {
  node: `${APP}/MacOS/node`,
  script: `${APP}/Resources/stack/hosts/desktop/bridge/issueyard-mcp.mjs`,
  hostname: "alice-laptop",
};

/** A desktop shell whose bridge prints `fingerprint`, or fails with `failure`. */
function fakeShell(
  options: {
    bridge?: typeof BRIDGE;
    fingerprint?: string;
    failure?: string;
    result?: ConnectAgentOutcome;
    connects?: boolean;
  } = {},
) {
  const connectAgent = vi.fn<AgentConnector["connectAgent"]>(() =>
    options.failure
      ? // A Tauri command rejects with its message as a string.
        // oxlint-disable-next-line typescript/prefer-promise-reject-errors
        Promise.reject(options.failure)
      : Promise.resolve({
          id: "run-1",
          fingerprint: options.fingerprint ?? DID.slice(-8),
        }),
  );
  const connectAgentResult = vi.fn<AgentConnector["connectAgentResult"]>(() =>
    Promise.resolve(options.result ?? { ok: true, installed: true }),
  );
  const bridgeCommand = () => Promise.resolve(options.bridge ?? BRIDGE);
  return {
    desktop:
      options.connects === false
        ? desktopAgents({ phDesktop: { bridgeCommand } })
        : desktopAgents({
            phDesktop: { bridgeCommand, connectAgent, connectAgentResult },
          }),
    connectAgent,
    connectAgentResult,
  };
}

const REQUESTED: PairingState = {
  status: "requested",
  fingerprint: DID.slice(-8),
  did: DID,
  client: "issueyard-mcp",
};

async function openForm() {
  await userEvent.click(
    await screen.findByRole("button", {
      name: t("settings.agents.authorize"),
    }),
  );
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

/** Opens "Show command", which starts closed, and returns the command. */
async function shownCommand() {
  const button = await screen.findByRole("button", {
    name: t("settings.agents.showCommand"),
  });
  expect(screen.queryByTestId("pair-command")).toBeNull();
  await userEvent.click(button);
  return screen.getByTestId("pair-command");
}

describe("Account → Your agents", () => {
  it("names the server and shows the empty state", async () => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [] });
    show(api);
    expect(await screen.findByText(t("settings.myAgents.empty"))).toBeTruthy();
    const server = screen.getByText(new URL(SERVER).host);
    expect(server.parentElement!.textContent).toBe(
      t("settings.myAgents.server", { server: new URL(SERVER).host }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.myAgents.copyServer") }),
    );
    expect(await navigator.clipboard.readText()).toBe(SERVER);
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
    await pick(
      screen.getByRole("combobox", { name: t("settings.agents.keyDays") }),
      t("settings.agents.keyDays.day"),
    );
    await userEvent.click(create);

    expect((await screen.findByTestId("pairing-code")).textContent).toBe(
      "ABCD2345EF",
    );
    expect((await shownCommand()).textContent).toBe(
      `issueyard-mcp pair ${SERVER} --code ABCD2345EF`,
    );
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
      "approve 00000000",
      `approve ${DID.slice(-8)}`,
      `delegate ${DID} 1d`,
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

  const EXPIRED = new Date(Date.parse(AT) - 60_000).toISOString();
  const renewButton = () =>
    screen.findByRole("button", { name: t("settings.agents.renew") });
  const renewed = { label: "Claude Code on alice-laptop" };

  it("renews an expired agent with one click and Renown's approval", async () => {
    const { api, calls } = fakeApi({
      workspaces: [ACME, BETA],
      agents: [agent({ expiresAt: EXPIRED })],
    });
    const finish = holdDelegation(api);
    show(api);
    await userEvent.click(await renewButton());
    const dialog = await screen.findByRole("dialog", {
      name: t("settings.agents.renewTitle", renewed),
    });
    expect(
      await within(dialog).findByText(t("settings.agents.renewInRenown")),
    ).toBeTruthy();
    expect(screen.queryByRole("textbox", { hidden: true })).toBeNull();
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: t("settings.agents.openRenown"),
      }),
    );
    expect(calls.at(-1)).toBe("reopen agent");

    finish();
    expect(
      await within(dialog).findByText(
        t("settings.agents.renewedUntil", { when: "Dec 31" }),
        {},
        { timeout: 3000 },
      ),
    ).toBeTruthy();
    expect(api.open).toHaveBeenCalledWith({ agentId: "agent-1" });
    expect(calls.filter((call) => !call.startsWith("reopen"))).toEqual([
      "open",
      `approve ${DID.slice(-8)}`,
      `delegate ${DID} 30d`,
      `approve ${DID.slice(-8)}`,
    ]);
    expect(api.approve).toHaveBeenCalledWith({
      pairingId: "p1",
      fingerprint: DID.slice(-8),
    });
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: t("settings.agents.renewDone"),
      }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(
      screen.queryByRole("button", { name: t("settings.agents.renew") }),
    ).toBeNull();
  });

  it("approves the server's own key first when that expired too", async () => {
    const { api, calls } = fakeApi(
      { workspaces: [ACME], agents: [agent({ expiresAt: EXPIRED })] },
      [],
      { serverSignedOut: true },
    );
    show(api);
    await userEvent.click(await renewButton());
    expect(
      await screen.findByRole("button", {
        name: t("settings.agents.renewDone"),
      }),
    ).toBeTruthy();
    expect(calls).toEqual([
      "open",
      `approve ${DID.slice(-8)}`,
      "approve server",
      `approve ${DID.slice(-8)}`,
      `delegate ${DID} 30d`,
      `approve ${DID.slice(-8)}`,
    ]);
  });

  it("asks Renown for nothing when it already holds the approval", async () => {
    const { api, calls } = fakeApi(
      { workspaces: [ACME], agents: [agent({ expiresAt: EXPIRED })] },
      [],
      { delegated: true },
    );
    show(api);
    await userEvent.click(await renewButton());
    await screen.findByRole("button", {
      name: t("settings.agents.renewDone"),
    });
    expect(calls).toEqual(["open", `approve ${DID.slice(-8)}`]);
  });

  it("stops the renewal when the dialog closes", async () => {
    const { api, calls } = fakeApi({
      workspaces: [ACME],
      agents: [agent({ expiresAt: EXPIRED })],
    });
    const finish = holdDelegation(api);
    show(api);
    await userEvent.click(await renewButton());
    await screen.findByText(t("settings.agents.renewInRenown"));
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.cancel") }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    finish();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.approve).toHaveBeenCalledTimes(1);
    expect(calls.filter((call) => call === "reject p1")).toHaveLength(1);
  });

  it("says why a renewal failed and tries again", async () => {
    const { api } = fakeApi({
      workspaces: [ACME],
      agents: [agent({ expiresAt: EXPIRED })],
    });
    api.delegate.mockRejectedValueOnce(
      new Error(t("settings.agents.renownTimedOut")),
    );
    show(api);
    await userEvent.click(await renewButton());
    expect((await screen.findByRole("alert")).textContent).toContain(
      t("settings.agents.renownTimedOut"),
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.tryAgain") }),
    );
    expect(
      await screen.findByRole("button", {
        name: t("settings.agents.renewDone"),
      }),
    ).toBeTruthy();
  });

  it("offers Renew only once the key has expired", async () => {
    const soon = new Date(Date.parse(AT) + 60_000).toISOString();
    const { api } = fakeApi({
      workspaces: [ACME, BETA],
      agents: [agent({ expiresAt: soon })],
    });
    show(api);
    await screen.findByRole("button", {
      name: t("settings.myAgents.revokeAll"),
    });
    expect(
      screen.queryByRole("button", { name: t("settings.agents.renew") }),
    ).toBeNull();
  });
  // AC 10-32
  it("shows the whole pair command with the code, copies it, and says where issueyard-mcp comes from", async () => {
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText },
      configurable: true,
    });
    const { api } = fakeApi({ workspaces: [ACME], agents: [] }, [
      { status: "waiting" },
    ]);
    show(api);
    await openForm();
    await userEvent.type(
      screen.getByLabelText(t("settings.agents.label")),
      "Codex",
    );
    await userEvent.click(screen.getByRole("checkbox", { name: "Acme" }));
    expect(
      screen.queryByRole("button", { name: t("settings.agents.connect") }),
    ).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.create") }),
    );
    const command = `issueyard-mcp pair ${SERVER} --code ABCD2345EF`;
    expect((await shownCommand()).textContent).toBe(command);
    expect(screen.getByText(t("settings.agents.bridgeHint"))).toBeTruthy();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.copy") }),
    );
    expect(writeText).toHaveBeenCalledWith(command);
    expect(
      await screen.findByRole("button", { name: t("common.copied") }),
    ).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(
      screen.getByRole("button", { name: t("settings.agents.copy") }),
    ).toBeTruthy();
  });

  // AC 10-32
  it("names the desktop app's own node and bridge in the command, quoted when a path has a space", async () => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [] }, [
      { status: "waiting" },
    ]);
    const spaced = {
      ...BRIDGE,
      node: "/Users/alice/My Apps/Issueyard.app/Contents/MacOS/node",
    };
    show(api, undefined, {
      desktop: fakeShell({ bridge: spaced, connects: false }).desktop,
    });
    await openForm();
    await userEvent.type(
      screen.getByLabelText(t("settings.agents.label")),
      "Codex",
    );
    await userEvent.click(screen.getByRole("checkbox", { name: "Acme" }));
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.create") }),
    );
    expect((await shownCommand()).textContent).toBe(
      `'${spaced.node}' ${BRIDGE.script} pair ${SERVER} --code ABCD2345EF`,
    );
    expect(screen.queryByText(t("settings.agents.bridgeHint"))).toBeNull();
    expect(
      screen.queryByRole("button", { name: t("settings.agents.connect") }),
    ).toBeNull();
  });

  // AC 10-27
  it("claims a pairing an agent started, with the label from its link and a typed fingerprint", async () => {
    const { api, calls } = fakeApi({ workspaces: [ACME, BETA], agents: [] }, [
      REQUESTED,
    ]);
    const handled = vi.fn();
    const claim: PairArrival = {
      code: "WXYZ2345AB",
      label: "Codex on build-box",
      server: SERVER,
    };
    show(api, undefined, { claim, onClaimHandled: handled });
    expect(
      await screen.findByText(
        t("settings.agents.claim", { code: "WXYZ2345AB" }),
      ),
    ).toBeTruthy();
    expect(handled).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText(t("settings.agents.label"))).toHaveProperty(
      "value",
      "Codex on build-box",
    );
    const proceed = screen.getByRole("button", {
      name: t("settings.agents.continue"),
    });
    expect(proceed.hasAttribute("disabled")).toBe(true);
    await userEvent.click(screen.getByRole("checkbox", { name: "Beta" }));
    await userEvent.click(proceed);

    const fingerprint = await screen.findByLabelText(
      t("settings.agents.fingerprint"),
    );
    expect(fingerprint).toHaveProperty("value", "");
    expect(
      screen.getByText(
        t("settings.agents.request", {
          label: "Codex on build-box",
          fingerprint: DID.slice(-8),
          workspaces: "Beta",
        }),
      ),
    ).toBeTruthy();
    await userEvent.type(fingerprint, DID.slice(-8));
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.approve") }),
    );
    expect(
      await screen.findByText(
        t("settings.agents.approved", { label: "Codex on build-box" }),
      ),
    ).toBeTruthy();
    expect(api.claim).toHaveBeenCalledWith({
      code: "WXYZ2345AB",
      label: "Codex on build-box",
    });
    expect(api.approve).toHaveBeenCalledWith({
      pairingId: "p2",
      fingerprint: DID.slice(-8),
      grants: [
        {
          workspaceId: BETA.id,
          access: "issues",
          mayPostToGitHub: false,
          defaultProjectId: null,
          projectIds: null,
        },
      ],
    });
    expect(calls).toEqual([
      "claim WXYZ2345AB",
      `approve ${DID.slice(-8)}`,
      `delegate ${DID} 30d`,
      `approve ${DID.slice(-8)}`,
    ]);
  });

  // AC 10-27
  it("claims with a code the member types, when no link brought it", async () => {
    const { api, calls } = fakeApi({ workspaces: [ACME, BETA], agents: [] }, [
      REQUESTED,
    ]);
    show(api);
    await openForm();
    await userEvent.type(
      screen.getByLabelText(t("settings.agents.label")),
      "Codex on build-box",
    );
    expect(screen.queryByLabelText(t("settings.agents.typedCode"))).toBeNull();
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.haveCode") }),
    );
    expect(
      screen.queryByRole("button", { name: t("settings.agents.haveCode") }),
    ).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByLabelText(t("settings.agents.typedCode")),
    );
    await userEvent.type(
      screen.getByLabelText(t("settings.agents.typedCode")),
      "wxyz-2345ab",
    );
    expect(
      screen.getByText(t("settings.agents.claim", { code: "WXYZ2345AB" })),
    ).toBeTruthy();
    await userEvent.click(screen.getByRole("checkbox", { name: "Beta" }));
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.continue") }),
    );
    const fingerprint = await screen.findByLabelText(
      t("settings.agents.fingerprint"),
    );
    expect(fingerprint).toHaveProperty("value", "");
    expect(api.claim).toHaveBeenCalledWith({
      code: "WXYZ2345AB",
      label: "Codex on build-box",
    });
    expect(calls).toEqual(["claim WXYZ2345AB"]);
  });

  it("refuses a claim for another server and says when a code is unknown", async () => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [] });
    show(api, undefined, {
      claim: { code: "WXYZ2345AB", server: "http://127.0.0.1:9999" },
    });
    expect((await screen.findByRole("alert")).textContent).toBe(
      t("settings.agents.claimServer", {
        server: "http://127.0.0.1:9999",
        here: SERVER,
      }),
    );
    await userEvent.type(
      screen.getByLabelText(t("settings.agents.label")),
      "Codex",
    );
    await userEvent.click(screen.getByRole("checkbox", { name: "Acme" }));
    expect(
      screen
        .getByRole("button", { name: t("settings.agents.continue") })
        .hasAttribute("disabled"),
    ).toBe(true);
    cleanup();

    show(api, undefined, { claim: { code: "QQQQ2345AB", label: "Codex" } });
    await userEvent.click(
      await screen.findByRole("checkbox", { name: "Acme" }),
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.continue") }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      errorSentence("PAIRING_NOT_FOUND"),
    );
  });

  // AC 10-33
  it("connects Claude Code on this computer: the shell's fingerprint, Renown, then approval with it", async () => {
    const { api, calls } = fakeApi({ workspaces: [ACME, BETA], agents: [] }, [
      { status: "waiting" },
      REQUESTED,
    ]);
    const shell = fakeShell();
    show(api, undefined, { desktop: shell.desktop, workspaceSlug: "beta" });
    await openForm();
    const label = screen.getByLabelText(t("settings.agents.label"));
    expect(label.getAttribute("placeholder")).toBe(
      t("settings.agents.connectLabel", { hostname: "alice-laptop" }),
    );
    const connect = screen.getByRole("button", {
      name: t("settings.agents.connect"),
    });
    expect(connect.hasAttribute("disabled")).toBe(true);
    await userEvent.click(screen.getByRole("checkbox", { name: "Acme" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Beta" }));
    await userEvent.click(connect);

    expect(
      await screen.findByText(t("settings.agents.connected"), undefined, {
        timeout: 3000,
      }),
    ).toBeTruthy();
    expect(api.open).toHaveBeenCalledWith({
      label: "Claude Code on alice-laptop",
    });
    expect(shell.connectAgent).toHaveBeenCalledWith({
      server: SERVER,
      code: "ABCD2345EF",
      client: "claude",
      workspace: "beta",
    });
    expect(shell.connectAgentResult).toHaveBeenCalledWith("run-1");
    expect(calls).toEqual([
      "open",
      `approve ${DID.slice(-8)}`,
      `delegate ${DID} 30d`,
      `approve ${DID.slice(-8)}`,
    ]);
    expect(api.approve).toHaveBeenCalledWith(
      expect.objectContaining({
        pairingId: "p1",
        fingerprint: DID.slice(-8),
        grants: [
          expect.objectContaining({ workspaceId: ACME.id }),
          expect.objectContaining({ workspaceId: BETA.id }),
        ],
      }),
    );
  });

  it("lets the bridge pick the only workspace and shows the bridge's error", async () => {
    const { api, calls } = fakeApi({ workspaces: [ACME, BETA], agents: [] }, [
      REQUESTED,
    ]);
    const shell = fakeShell({
      failure: "claude wasn't found on this computer.",
    });
    show(api, undefined, { desktop: shell.desktop, workspaceSlug: "beta" });
    await openForm();
    await userEvent.type(
      screen.getByLabelText(t("settings.agents.label")),
      "Mine",
    );
    await userEvent.click(screen.getByRole("checkbox", { name: "Acme" }));
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.connect") }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      `${t("settings.agents.connectFailed")} claude wasn't found on this computer.`,
    );
    expect(shell.connectAgent).toHaveBeenCalledWith({
      server: SERVER,
      code: "ABCD2345EF",
      client: "claude",
    });
    expect(api.open).toHaveBeenCalledWith({ label: "Mine" });
    expect(calls).toEqual(["open", "reject p1"]);
  });

  // AC 10-33
  it("stops before Renown when another key requested the pairing", async () => {
    const { api, calls } = fakeApi({ workspaces: [ACME], agents: [] }, [
      REQUESTED,
    ]);
    const shell = fakeShell({ fingerprint: "zzzz9999" });
    show(api, undefined, { desktop: shell.desktop });
    await openForm();
    await userEvent.click(screen.getByRole("checkbox", { name: "Acme" }));
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.connect") }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      `${t("settings.agents.connectFailed")} ${t("settings.agents.otherKey")}`,
    );
    expect(calls).toEqual(["open", "reject p1"]);
    expect(shell.connectAgentResult).not.toHaveBeenCalled();
  });

  it("says when the agent was approved but adding it to Claude Code failed", async () => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [] }, [REQUESTED]);
    const shell = fakeShell({
      result: { ok: false, message: "claude mcp add exited with 1." },
    });
    show(api, undefined, { desktop: shell.desktop });
    await openForm();
    await userEvent.click(screen.getByRole("checkbox", { name: "Acme" }));
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.connect") }),
    );
    expect((await screen.findByRole("alert")).textContent).toBe(
      `${t("settings.agents.installFailed")} ${t(
        "settings.agents.installFailed.text",
        { label: "Claude Code on alice-laptop" },
      )}`,
    );
    await expectOnlyCopied("claude mcp add exited with 1.");
    expect(api.reject).not.toHaveBeenCalled();
  });

  it("keeps the bridge's raw error only to copy, and connects again on Try again", async () => {
    const { api, calls } = fakeApi({ workspaces: [ACME], agents: [] }, [
      REQUESTED,
    ]);
    const raw = "Error: EACCES: permission denied, open '/home/a/c.json'";
    const shell = fakeShell({ failure: raw });
    show(api, undefined, { desktop: shell.desktop });
    await openForm();
    await userEvent.click(screen.getByRole("checkbox", { name: "Acme" }));
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.connect") }),
    );
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      t("settings.agents.connectFailed.text"),
    );
    expect(alert.textContent).not.toContain("EACCES");
    await expectOnlyCopied(raw);
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.tryAgain") }),
    );
    await waitFor(() =>
      expect(calls).toEqual(["open", "reject p1", "open", "reject p1"]),
    );
  });

  it("says when the agents didn't load, and loads them on Try again", async () => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [] });
    api.mine.mockRejectedValueOnce(
      new IndexApiError("INTERNAL_SERVER_ERROR", "HTTP 500"),
    );
    show(api);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(t("settings.myAgents.loadFailed.text"));
    expect(alert.textContent).not.toContain("500");
    await expectOnlyCopied("INTERNAL_SERVER_ERROR: HTTP 500");
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.tryAgain") }),
    );
    expect(await screen.findByText(t("settings.myAgents.empty"))).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("other machines", () => {
  it("shows the command only on request", async () => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [] });
    show({
      ...api,
      tailnet: () =>
        Promise.resolve({
          state: "running" as const,
          dnsName: "alice-mac.tail1234.ts.net",
          serving: "http://alice-mac.tail1234.ts.net:7879",
          missing: [],
        }),
    });
    const command = await shownCommand();
    await userEvent.click(
      screen.getByRole("button", { name: t("settings.agents.hideCommand") }),
    );
    expect(command.isConnected).toBe(false);
  });

  it("shows the setup command when Tailscale Serve shares the app, and why not otherwise", async () => {
    const serving = "http://alice-mac.tail1234.ts.net:7879";
    const { api } = fakeApi({ workspaces: [ACME], agents: [] });
    show({
      ...api,
      tailnet: () =>
        Promise.resolve({
          state: "running" as const,
          dnsName: "alice-mac.tail1234.ts.net",
          serving,
          missing: [],
        }),
    });
    expect((await shownCommand()).textContent).toBe(
      setupCommand(serving, "claude"),
    );
    cleanup();
    show({
      ...api,
      tailnet: () =>
        Promise.resolve({
          state: "stopped" as const,
          dnsName: null,
          serving: null,
          missing: ["/api/issueyard"],
        }),
    });
    expect(
      await screen.findByText(t("settings.myAgents.tailnet.stopped")),
    ).toBeTruthy();
  });
});
