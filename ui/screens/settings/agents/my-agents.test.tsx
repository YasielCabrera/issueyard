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
  GrantState,
  MyAgent,
  MyAgents,
  PairingState,
  TailnetStatus,
} from "./api.js";
import { announceAgentRequest } from "./agent-request-events.js";
import { MyAgentsSettings } from "./my-agents.js";
import { setupCommand } from "./pair-command.js";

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
  return () => finish();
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

const LABEL = "Claude Code on alice-laptop";

const button = (name: string) => screen.getByRole("button", { name });

/** Clicks the button once it is enabled. */
async function press(name: string) {
  await waitFor(() => expect(button(name)).toHaveProperty("disabled", false));
  await userEvent.click(button(name));
}

const openPair = () => press(t("settings.agents.pair"));

/** Pair agent → Use a pairing code → Create one, in a browser. */
async function openForm() {
  await openPair();
  await press(t("settings.agents.pairNoCode.create"));
}

/** Pair agent → the choice named `title`, in the desktop app. */
async function openChoice(title: string) {
  await openPair();
  await userEvent.click(
    await screen.findByRole("button", { name: new RegExp(`^${title}`) }),
  );
}

const nameField = () => screen.getByLabelText(t("settings.agents.label"));

async function pick(trigger: HTMLElement, option: string) {
  await userEvent.click(trigger);
  await userEvent.click(
    await screen.findByRole("option", { name: new RegExp(`^${option}`) }),
  );
}

const toggle = (label = LABEL) =>
  screen.findByRole("button", { name: label, expanded: false });

/** Opens an agent's row. */
async function expand(label = LABEL) {
  await userEvent.click(await toggle(label));
}

const grantRow = (name: string) => screen.getByRole("group", { name });

const accessIn = (workspace: string) =>
  within(grantRow(workspace)).getByRole("combobox", {
    name: t("settings.agents.access"),
  });

const githubIn = (workspace: string) =>
  within(grantRow(workspace)).getByRole("switch", {
    name: t("settings.agents.github"),
  });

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

/** Opens "Remove from workspace…" of one workspace. */
async function askRemove(workspace: string) {
  await press(t("settings.myAgents.more", { workspace }));
  await userEvent.click(
    await screen.findByRole("menuitem", {
      name: t("settings.myAgents.remove"),
    }),
  );
  return screen.findByRole("dialog", {
    name: t("settings.myAgents.removeTitle", { workspace }),
  });
}

async function askRevoke(label = LABEL) {
  await press(t("settings.myAgents.revoke"));
  return screen.findByRole("dialog", {
    name: t("settings.myAgents.revokeTitle", { label }),
  });
}

/** Opens "Show command", which starts closed, and returns the command. */
async function shownCommand() {
  const show = await screen.findByRole("button", {
    name: t("settings.agents.showCommand"),
  });
  expect(screen.queryByTestId("pair-command")).toBeNull();
  await userEvent.click(show);
  return screen.getByTestId("pair-command");
}

const grant = (
  workspaceId: string,
  overrides: Partial<GrantState> = {},
): GrantState => ({
  workspaceId,
  access: "issues",
  mayPostToGitHub: false,
  defaultProjectId: null,
  projectIds: null,
  revokedAt: null,
  lastUsedAt: null,
  ...overrides,
});

describe("the list of agents", () => {
  it("shows one Pair agent button and no heading when there are none", async () => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [] });
    show(api);
    expect(await screen.findByText(t("settings.myAgents.empty"))).toBeTruthy();
    expect(screen.getAllByRole("button")).toEqual([
      button(t("settings.agents.pair")),
    ]);
  });

  it("starts closed, with one line per agent and its controls inside", async () => {
    const used = new Date(Date.parse(AT) - 3_600_000).toISOString();
    const { api } = fakeApi({
      workspaces: [ACME, BETA],
      agents: [
        agent({
          grants: [grant(ACME.id, { lastUsedAt: used }), grant(BETA.id)],
        }),
      ],
    });
    show(api);
    const row = await toggle();
    expect(
      screen.getByText(
        t("settings.myAgents.summary", {
          access: "issues",
          what: "issues",
          where: "Acme and Beta",
        }),
      ),
    ).toBeTruthy();
    const lastUsed = t("settings.agents.lastUsed", { when: "1h ago" });
    expect(screen.getByText(lastUsed)).toBeTruthy();
    expect(screen.queryByRole("combobox")).toBeNull();
    await userEvent.click(row);
    expect(screen.getAllByRole("combobox")).toHaveLength(2);
    await userEvent.click(row);
    expect(screen.queryByRole("combobox")).toBeNull();
  });

  it("says when there is no Switchboard, instead of loading forever", () => {
    render(<MyAgentsSettings serverUrl={undefined} api={undefined} />);
    expect(screen.getByText(t("settings.myAgents.noServer"))).toBeTruthy();
    expect(screen.queryByRole("status")).toBeNull();
    expect(button(t("settings.agents.pair"))).toHaveProperty("disabled", true);
  });

  it("says when the agents didn't load, and loads them on Try again", async () => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [] });
    api.mine.mockRejectedValueOnce(
      new IndexApiError("INTERNAL_SERVER_ERROR", "HTTP 500"),
    );
    show(api);
    expect(
      screen.getByRole("status", { name: t("settings.myAgents.loading") }),
    ).toBeTruthy();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(t("settings.myAgents.loadFailed.text"));
    expect(alert.textContent).not.toContain("500");
    await expectOnlyCopied("INTERNAL_SERVER_ERROR: HTTP 500");
    await press(t("settings.agents.tryAgain"));
    expect(await screen.findByText(t("settings.myAgents.empty"))).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("folds revoked agents at the end, with nothing to do on them", async () => {
    const gone = agent({
      id: "agent-2",
      label: "Codex on build-box",
      grants: [grant(ACME.id, { revokedAt: AT })],
    });
    const { api } = fakeApi({ workspaces: [ACME], agents: [gone, agent()] });
    show(api);
    await toggle();
    expect(screen.queryByText(gone.label)).toBeNull();
    const before = screen.getAllByRole("button").length;
    await press(t("settings.myAgents.revoked", { count: 1 }));
    expect(screen.getByText(gone.label)).toBeTruthy();
    expect(screen.getAllByRole("button")).toHaveLength(before);
  });
});

describe("what an agent may do", () => {
  it("changes access in one workspace, and turns GitHub posting off with it", async () => {
    const { api } = fakeApi({
      workspaces: [ACME, BETA],
      agents: [
        agent({
          grants: [grant(ACME.id, { mayPostToGitHub: true }), grant(BETA.id)],
        }),
      ],
    });
    show(api);
    await expand();
    expect(githubIn("Acme").getAttribute("aria-checked")).toBe("true");
    await pick(accessIn("Acme"), t("settings.agents.access.readOnly"));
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
      expect(accessIn("Acme").textContent).toBe(
        t("settings.agents.access.readOnly"),
      ),
    );
    expect(githubIn("Acme")).toHaveProperty("disabled", true);
    expect(githubIn("Acme").getAttribute("aria-checked")).toBe("false");
    expect(
      screen.getByText(t("settings.myAgents.summary.different", { count: 2 })),
    ).toBeTruthy();
  });

  it("shows a change at once, and takes it back when it wasn't saved", async () => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [agent()] });
    let refuse = (_: Error) => {};
    api.grant.mockImplementationOnce(
      () => new Promise((_, reject) => (refuse = reject)),
    );
    show(api);
    await expand();
    await userEvent.click(githubIn("Acme"));
    expect(githubIn("Acme").getAttribute("aria-checked")).toBe("true");
    await waitFor(() => expect(api.grant).toHaveBeenCalled());
    refuse(new IndexApiError("NETWORK", "offline"));
    expect((await screen.findByRole("alert")).textContent).toContain(
      errorSentence("NETWORK"),
    );
    expect(githubIn("Acme").getAttribute("aria-checked")).toBe("false");

    await press(t("settings.retry"));
    await waitFor(() =>
      expect(githubIn("Acme").getAttribute("aria-checked")).toBe("true"),
    );
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("saves a paired agent's projects once, when the menu closes", async () => {
    const { api } = fakeApi({ workspaces: [ACME, BETA], agents: [agent()] });
    show(api);
    await expand();
    expect(projectsButton("Acme").textContent).toBe(
      t("settings.agents.projects.all"),
    );
    await chooseProjects("Acme", ["Tracker", "Operations"]);
    await waitFor(() =>
      expect(api.grant).toHaveBeenCalledWith(
        "agent-1",
        expect.objectContaining({
          workspaceId: ACME.id,
          projectIds: ["project-iy", "project-ops"],
        }),
      ),
    );
    expect(api.grant).toHaveBeenCalledTimes(1);
    expect(projectsButton("Acme").textContent).toBe(
      t("settings.agents.projects.some", { count: 2 }),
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
    const { api } = fakeApi({ workspaces: [ACME], agents: [agent()] });
    show(api);
    await expand();
    await userEvent.click(projectsButton("Acme"));
    const item = (name: string) =>
      screen.findByRole("menuitemcheckbox", { name: new RegExp(`^${name}`) });
    const all = await item(t("settings.agents.projects.all"));
    const tracker = await item("Tracker");
    await userEvent.click(tracker);
    expect(all.getAttribute("aria-checked")).toBe("false");
    await userEvent.click(tracker);
    expect(all.getAttribute("aria-checked")).toBe("true");
    await userEvent.keyboard("{Escape}");
    expect(api.grant).not.toHaveBeenCalled();
  });

  it("searches the projects of a workspace that has many", async () => {
    const projects = Array.from({ length: 12 }, (_, index) => ({
      id: `p${index}`,
      key: `K${index}`,
      name: index === 7 ? "Website" : `Project ${index}`,
    }));
    const { api } = fakeApi({
      workspaces: [{ ...ACME, projects }],
      agents: [agent({ grants: [grant(ACME.id)] })],
    });
    show(api);
    await expand();
    await userEvent.click(projectsButton("Acme"));
    const search = await screen.findByLabelText(t("settings.myAgents.search"));
    await userEvent.type(search, "web");
    expect(screen.getAllByRole("menuitemcheckbox")).toHaveLength(2);
    await userEvent.click(
      screen.getByRole("menuitemcheckbox", { name: /^Website/ }),
    );
    await userEvent.clear(search);
    await userEvent.type(search, "zzz");
    expect(
      screen.getByText(t("settings.myAgents.noMatch", { query: "zzz" })),
    ).toBeTruthy();
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(api.grant).toHaveBeenCalledWith(
        "agent-1",
        expect.objectContaining({ projectIds: ["p7"] }),
      ),
    );
  });

  it("adds the agent to a workspace it has no grant in", async () => {
    const { api } = fakeApi({
      workspaces: [ACME, BETA, GAMMA],
      agents: [agent()],
    });
    show(api);
    await expand();
    await press(t("settings.myAgents.add"));
    const items = await screen.findAllByRole("menuitem");
    expect(items.map((item) => item.textContent)).toEqual([
      `Gamma${t("role.owner")}`,
    ]);
    await userEvent.click(items[0]);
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
    expect(
      screen.queryByRole("button", { name: t("settings.myAgents.add") }),
    ).toBeNull();
  });

  it("only lets a workspace the member can't open be removed", async () => {
    const { api } = fakeApi({
      workspaces: [ACME],
      agents: [agent({ grants: [grant("ws-lost")] })],
    });
    show(api);
    await expand();
    const name = t("settings.myAgents.unknownWorkspace");
    expect(within(grantRow(name)).queryByRole("combobox")).toBeNull();
    const dialog = await askRemove(name);
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: t("settings.myAgents.removeConfirm"),
      }),
    );
    await waitFor(() =>
      expect(api.revoke).toHaveBeenCalledWith("ws-lost", "agent-1"),
    );
  });
});

describe("removing access", () => {
  it("asks before it removes the agent from one workspace, then says it can't come back", async () => {
    const { api } = fakeApi({
      workspaces: [ACME, BETA, GAMMA],
      agents: [agent()],
    });
    show(api);
    await expand();
    let dialog = await askRemove("Beta");
    expect(dialog.textContent).toContain(
      t("settings.myAgents.removeText", { label: LABEL, workspace: "Beta" }),
    );
    await userEvent.click(
      within(dialog).getByRole("button", { name: t("settings.agents.cancel") }),
    );
    expect(api.revoke).not.toHaveBeenCalled();

    dialog = await askRemove("Beta");
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: t("settings.myAgents.removeConfirm"),
      }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.revoke.mock.calls).toEqual([[BETA.id, "agent-1"]]);
    expect(screen.queryByRole("group", { name: "Beta" })).toBeNull();
    expect(
      screen.getByText(
        t("settings.myAgents.removedFrom", { workspaces: "Beta" }),
      ),
    ).toBeTruthy();
    await press(t("settings.myAgents.add"));
    expect(
      (await screen.findAllByRole("menuitem")).map((item) => item.textContent),
    ).toEqual([`Gamma${t("role.owner")}`]);
  });

  it("says that removing the only workspace revokes the agent", async () => {
    const { api } = fakeApi({
      workspaces: [ACME],
      agents: [agent({ grants: [grant(ACME.id)] })],
    });
    show(api);
    await expand();
    expect((await askRemove("Acme")).textContent).toContain(
      t("settings.myAgents.removeLastText", {
        label: LABEL,
        workspace: "Acme",
      }),
    );
  });

  it("revokes every live grant, then lists the agent as revoked and focuses Pair agent", async () => {
    const { api } = fakeApi({
      workspaces: [ACME, BETA, GAMMA],
      agents: [
        agent({
          grants: [...agent().grants, grant(GAMMA.id, { revokedAt: AT })],
        }),
      ],
    });
    show(api);
    await expand();
    const dialog = await askRevoke();
    expect(dialog.textContent).toContain(
      t("settings.myAgents.revokeText", { where: "Acme and Beta" }),
    );
    await userEvent.click(
      within(dialog).getByRole("button", {
        name: t("settings.myAgents.revoke"),
      }),
    );
    expect(
      await screen.findByRole("button", {
        name: t("settings.myAgents.revoked", { count: 1 }),
      }),
    ).toBeTruthy();
    expect(api.revoke.mock.calls).toEqual([
      [ACME.id, "agent-1"],
      [BETA.id, "agent-1"],
    ]);
    expect(screen.queryByRole("button", { name: LABEL })).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(button(t("settings.agents.pair"))),
    );
  });

  it("keeps the dialog open when a workspace refused, and tries only that one again", async () => {
    const { api } = fakeApi({ workspaces: [ACME, BETA], agents: [agent()] });
    const revoke = api.revoke.getMockImplementation()!;
    api.revoke
      .mockImplementationOnce(revoke)
      .mockRejectedValueOnce(new IndexApiError("NETWORK", "offline"));
    show(api);
    await expand();
    const dialog = await askRevoke();
    const confirm = () =>
      userEvent.click(
        within(dialog).getByRole("button", {
          name: t("settings.myAgents.revoke"),
        }),
      );
    await confirm();
    expect((await within(dialog).findByRole("alert")).textContent).toContain(
      errorSentence("NETWORK"),
    );
    await confirm();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(api.revoke.mock.calls.map(([workspaceId]) => workspaceId)).toEqual([
      ACME.id,
      BETA.id,
      BETA.id,
    ]);
  });
});

describe("renewing", () => {
  const EXPIRED = new Date(Date.parse(AT) - 60_000).toISOString();
  const renewButton = () =>
    screen.findByRole("button", { name: t("settings.agents.renew") });
  const renewed = { label: LABEL };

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
    await expand();
    expect(
      screen.queryByRole("button", { name: t("settings.agents.renew") }),
    ).toBeNull();
    expect(screen.queryByText(t("settings.myAgents.keyExpired"))).toBeNull();
  });
});

describe("pairing with a code", () => {
  it("pairs one agent for two workspaces with different access in each", async () => {
    const { api, calls } = fakeApi({ workspaces: [ACME, BETA], agents: [] }, [
      { status: "waiting" },
      REQUESTED,
    ]);
    show(api);
    await openForm();
    await userEvent.type(nameField(), LABEL);
    expect(
      screen
        .getByRole("checkbox", { name: "Acme" })
        .getAttribute("aria-checked"),
    ).toBe("true");
    await userEvent.click(screen.getByRole("checkbox", { name: "Beta" }));
    await chooseProjects("Acme", ["Tracker"]);
    await userEvent.click(
      screen.getByRole("switch", {
        name: t("settings.agents.access.separate"),
      }),
    );
    await userEvent.click(githubIn("Acme"));
    await pick(accessIn("Beta"), t("settings.agents.access.readOnly"));
    await pick(
      screen.getByRole("combobox", { name: t("settings.agents.keyDays") }),
      t("settings.agents.keyDays.day"),
    );
    await press(t("settings.agents.continue"));

    expect((await screen.findByTestId("pairing-code")).textContent).toBe(
      "ABCD2345EF",
    );
    expect((await shownCommand()).textContent).toBe(
      `issueyard-mcp pair ${SERVER} --code ABCD2345EF`,
    );
    expect(api.open).toHaveBeenCalledWith({ label: LABEL });

    const fingerprint = await screen.findByLabelText(
      t("settings.agents.fingerprint"),
      {},
      { timeout: 4000 },
    );
    expect(document.activeElement).toBe(fingerprint);
    expect(
      screen.getByText(
        t("settings.agents.request", {
          label: LABEL,
          fingerprint: DID.slice(-8),
          workspaces: "Acme and Beta",
        }),
      ),
    ).toBeTruthy();
    await userEvent.type(fingerprint, "0000");
    await press(t("settings.agents.approve"));
    expect((await screen.findByRole("alert")).textContent).toBe(
      t("settings.agents.fingerprintShort"),
    );
    await userEvent.type(fingerprint, "0000");
    await press(t("settings.agents.approve"));
    expect((await screen.findByRole("alert")).textContent).toBe(
      errorSentence("FINGERPRINT_MISMATCH"),
    );
    const again = screen.getByLabelText(t("settings.agents.fingerprint"));
    await userEvent.clear(again);
    await userEvent.type(again, DID.slice(-8));
    await press(t("settings.agents.approve"));
    expect(
      await screen.findByText(t("settings.agents.approved", { label: LABEL })),
    ).toBeTruthy();
    await press(t("settings.agents.renewDone"));
    expect(screen.queryByRole("dialog")).toBeNull();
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
          mayPostToGitHub: true,
          defaultProjectId: null,
          projectIds: ["project-iy"],
        },
        {
          workspaceId: BETA.id,
          access: "read-only",
          mayPostToGitHub: false,
          defaultProjectId: null,
          projectIds: null,
        },
      ],
    });
  });

  it("gives every chosen workspace the same access until asked otherwise", async () => {
    const { api } = fakeApi({ workspaces: [ACME, BETA, GAMMA], agents: [] }, [
      REQUESTED,
    ]);
    show(api);
    await openForm();
    await userEvent.type(nameField(), "Codex");
    await pick(
      screen.getByRole("combobox", { name: t("settings.agents.access") }),
      t("settings.agents.access.readOnly"),
    );
    await press(t("settings.agents.continue"));
    await userEvent.type(
      await screen.findByLabelText(t("settings.agents.fingerprint")),
      `${DID.slice(-8)}{Enter}`,
    );
    await screen.findByText(t("settings.agents.approved", { label: "Codex" }));
    expect(
      api.approve.mock.lastCall?.[0].grants?.map((each) => [
        each.workspaceId,
        each.access,
      ]),
    ).toEqual([
      [ACME.id, "read-only"],
      [GAMMA.id, "read-only"],
    ]);
  });

  it("says what is missing on the fields, and focuses the first", async () => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [] });
    show(api);
    await openForm();
    await userEvent.click(screen.getByRole("checkbox", { name: "Acme" }));
    await pick(
      screen.getByRole("combobox", { name: t("settings.agents.keyDays") }),
      t("settings.agents.keyDays.custom"),
    );
    await userEvent.type(
      screen.getByLabelText(t("settings.agents.keyDays.count")),
      "400",
    );
    await press(t("settings.agents.continue"));
    expect(
      screen.getAllByRole("alert").map((alert) => alert.textContent),
    ).toEqual([
      t("settings.agents.labelMissing"),
      t("agentRequest.noWorkspace"),
      t("settings.agents.keyDays.range", { max: 365 }),
    ]);
    expect(document.activeElement).toBe(nameField());
    expect(api.open).not.toHaveBeenCalled();
  });

  it("selects all of many workspaces, and none", async () => {
    const DELTA = { ...BETA, id: "ws-delta", name: "Delta", slug: "delta" };
    const { api } = fakeApi({
      workspaces: [ACME, BETA, GAMMA, DELTA],
      agents: [],
    });
    show(api);
    await openForm();
    const checked = () =>
      screen
        .getAllByRole("checkbox")
        .filter((box) => box.getAttribute("aria-checked") === "true")
        .map((box) => box.getAttribute("aria-label"));
    expect(checked()).toEqual(["Acme", "Gamma"]);
    await press(t("settings.myAgents.selectAll"));
    expect(checked()).toEqual(["Acme", "Beta", "Delta", "Gamma"]);
    await press(t("settings.myAgents.selectNone"));
    expect(checked()).toEqual([]);
  });

  it("keeps the form when the server can't be reached", async () => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [] });
    api.open.mockRejectedValueOnce(new IndexApiError("NETWORK", "offline"));
    show(api);
    await openForm();
    await userEvent.type(nameField(), "Codex");
    await press(t("settings.agents.continue"));
    expect((await screen.findByRole("alert")).textContent).toContain(
      t("settings.agents.offline"),
    );
    expect(nameField()).toHaveProperty("value", "Codex");
  });

  it("offers a new code when the first one expired", async () => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [] }, [
      { status: "expired" },
      { status: "waiting" },
    ]);
    show(api);
    await openForm();
    await userEvent.type(nameField(), "Codex");
    await press(t("settings.agents.continue"));
    expect((await screen.findByRole("alert")).textContent).toContain(
      t("settings.agents.expired"),
    );
    await press(t("settings.agents.newCode"));
    expect(await screen.findByTestId("pairing-code")).toBeTruthy();
    expect(api.open).toHaveBeenCalledTimes(2);
  });

  it("rejects the pairing when the dialog closes or goes back", async () => {
    const { api, calls } = fakeApi({ workspaces: [ACME], agents: [] }, [
      { status: "waiting" },
    ]);
    show(api);
    await openForm();
    await userEvent.type(nameField(), "Codex");
    await press(t("settings.agents.continue"));
    await screen.findByTestId("pairing-code");
    await press(t("settings.agents.back"));
    expect(nameField()).toHaveProperty("value", "Codex");
    await press(t("settings.agents.continue"));
    await screen.findByTestId("pairing-code");
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(calls).toEqual(["open", "reject p1", "open", "reject p1"]);
    await waitFor(() =>
      expect(document.activeElement).toBe(button(t("settings.agents.pair"))),
    );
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
    await userEvent.type(nameField(), "Codex");
    await press(t("settings.agents.continue"));
    const command = `issueyard-mcp pair ${SERVER} --code ABCD2345EF`;
    expect((await shownCommand()).textContent).toBe(command);
    expect(screen.getByText(t("settings.agents.bridgeHint"))).toBeTruthy();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await userEvent.click(button(t("settings.agents.copy")));
    expect(writeText).toHaveBeenCalledWith(command);
    expect(
      await screen.findByRole("button", { name: t("common.copied") }),
    ).toBeTruthy();
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(button(t("settings.agents.copy"))).toBeTruthy();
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
    await userEvent.type(nameField(), "Codex");
    await press(t("settings.agents.continue"));
    expect((await shownCommand()).textContent).toBe(
      `'${spaced.node}' ${BRIDGE.script} pair ${SERVER} --code ABCD2345EF`,
    );
    expect(screen.queryByText(t("settings.agents.bridgeHint"))).toBeNull();
  });
});

describe("claiming a pairing an agent started", () => {
  // AC 10-27
  it("takes the label from its link and a typed fingerprint", async () => {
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
    expect(nameField()).toHaveProperty("value", "Codex on build-box");
    await userEvent.click(screen.getByRole("checkbox", { name: "Acme" }));
    await userEvent.click(screen.getByRole("checkbox", { name: "Beta" }));
    await press(t("settings.agents.continue"));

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
    await press(t("settings.agents.approve"));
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
  it("takes a code the member types, when no link brought it", async () => {
    const { api, calls } = fakeApi({ workspaces: [ACME], agents: [] }, [
      REQUESTED,
    ]);
    show(api);
    await openPair();
    const code = await screen.findByLabelText(t("settings.agents.typedCode"));
    expect(document.activeElement).toBe(code);
    await userEvent.type(code, "wxyz{Enter}");
    expect(screen.getByRole("alert").textContent).toBe(
      t("settings.agents.typedCodeWrong"),
    );
    await userEvent.type(code, "-2345ab{Enter}");
    await userEvent.type(nameField(), "Codex on build-box");
    await press(t("settings.agents.continue"));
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
    expect(
      screen.queryByRole("button", { name: t("settings.agents.continue") }),
    ).toBeNull();
    cleanup();

    show(api, undefined, { claim: { code: "QQQQ2345AB", label: "Codex" } });
    await press(t("settings.agents.continue"));
    expect((await screen.findByRole("alert")).textContent).toContain(
      errorSentence("PAIRING_NOT_FOUND"),
    );
  });
});

describe("Claude Code on this computer", () => {
  const here = () => openChoice(t("settings.agents.pairHere"));
  const connect = () => press(t("settings.agents.connect"));

  // AC 10-33
  it("takes the shell's fingerprint, Renown, then approval with it", async () => {
    const { api, calls } = fakeApi({ workspaces: [ACME, BETA], agents: [] }, [
      { status: "waiting" },
      REQUESTED,
    ]);
    const shell = fakeShell();
    show(api, undefined, { desktop: shell.desktop, workspaceSlug: "beta" });
    await here();
    expect(nameField()).toHaveProperty("value", LABEL);
    await userEvent.click(screen.getByRole("checkbox", { name: "Beta" }));
    await connect();

    expect(
      await screen.findByText(t("settings.agents.connected"), undefined, {
        timeout: 3000,
      }),
    ).toBeTruthy();
    expect(api.open).toHaveBeenCalledWith({ label: LABEL });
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

  it("doesn't keep this computer's name for an agent that runs elsewhere", async () => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [] });
    show(api, undefined, { desktop: fakeShell().desktop });
    await here();
    await press(t("settings.agents.back"));
    await userEvent.click(
      button(
        `${t("settings.agents.pairCode")} ${t("settings.agents.pairCodeHint")}`,
      ),
    );
    await press(t("settings.agents.pairNoCode.create"));
    expect(nameField()).toHaveProperty("value", "");
  });

  it("opens Renown again, and stops when the member cancels", async () => {
    const { api, calls } = fakeApi({ workspaces: [ACME], agents: [] }, [
      REQUESTED,
    ]);
    const finish = holdDelegation(api);
    show(api, undefined, { desktop: fakeShell().desktop });
    await here();
    await connect();
    expect(
      await screen.findByText(t("settings.agents.approving")),
    ).toBeTruthy();
    await press(t("settings.agents.openRenown"));
    expect(calls.at(-1)).toBe("reopen agent");
    await press(t("settings.agents.cancel"));
    expect(screen.queryByRole("dialog")).toBeNull();
    finish();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(api.approve).toHaveBeenCalledTimes(1);
    expect(calls.filter((call) => call === "reject p1")).toHaveLength(1);
  });

  it("lets the bridge pick the only workspace and shows the bridge's error", async () => {
    const { api, calls } = fakeApi({ workspaces: [ACME, BETA], agents: [] }, [
      REQUESTED,
    ]);
    const shell = fakeShell({
      failure: "claude wasn't found on this computer.",
    });
    show(api, undefined, { desktop: shell.desktop, workspaceSlug: "beta" });
    await here();
    await userEvent.clear(nameField());
    await userEvent.type(nameField(), "Mine");
    await connect();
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
    await here();
    await connect();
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
    await here();
    await connect();
    expect((await screen.findByRole("alert")).textContent).toBe(
      `${t("settings.agents.installFailed")} ${t(
        "settings.agents.installFailed.text",
        { label: LABEL },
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
    show(api, undefined, { desktop: fakeShell({ failure: raw }).desktop });
    await here();
    await connect();
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      t("settings.agents.connectFailed.text"),
    );
    expect(alert.textContent).not.toContain("EACCES");
    await expectOnlyCopied(raw);
    await press(t("settings.agents.tryAgain"));
    await waitFor(() =>
      expect(calls).toEqual(["open", "reject p1", "open", "reject p1"]),
    );
  });
});

describe("another computer", () => {
  const SERVING = "http://alice-mac.tail1234.ts.net:7879";
  const served: TailnetStatus = {
    state: "running",
    dnsName: "alice-mac.tail1234.ts.net",
    serving: SERVING,
    missing: [],
  };
  const other = () => openChoice(t("settings.agents.pairOther"));

  it("shows one command per agent, and only on request", async () => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [] });
    show({ ...api, tailnet: () => Promise.resolve(served) });
    await other();
    expect((await shownCommand()).textContent).toBe(
      setupCommand(SERVING, "claude"),
    );
    await press(t("settings.agents.hideCommand"));
    expect(screen.queryByTestId("pair-command")).toBeNull();
    await userEvent.click(screen.getByRole("tab", { name: "Codex" }));
    expect((await shownCommand()).textContent).toBe(
      setupCommand(SERVING, "codex"),
    );
  });

  it("steps aside for the request's own prompt, and lists the agent once approved", async () => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [] });
    show({ ...api, tailnet: () => Promise.resolve(served) });
    await other();
    act(() => announceAgentRequest("opened"));
    expect(screen.queryByRole("dialog")).toBeNull();
    const loads = api.mine.mock.calls.length;
    act(() => announceAgentRequest("approved"));
    await waitFor(() => expect(api.mine).toHaveBeenCalledTimes(loads + 1));
  });

  it.each([
    [
      { ...served, state: "unavailable" as const, serving: null },
      t("settings.myAgents.tailnet.unavailable"),
    ],
    [
      { ...served, state: "stopped" as const, serving: null },
      t("settings.myAgents.tailnet.stopped"),
    ],
    [
      { ...served, serving: null, missing: ["/graphql", "/api"] },
      t("settings.myAgents.tailnet.notServed", { paths: "/graphql and /api" }),
    ],
  ])("says why it can't pair yet", async (status, reason) => {
    const { api } = fakeApi({ workspaces: [ACME], agents: [] });
    show({ ...api, tailnet: () => Promise.resolve(status) });
    await openPair();
    const choice = await screen.findByRole("button", {
      name: new RegExp(`^${t("settings.agents.pairOther")}`),
    });
    expect(choice).toHaveProperty("disabled", true);
    expect(choice.textContent).toContain(reason);
  });
});
