// @vitest-environment happy-dom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { Project } from "document-models/project";
import { Workspace } from "document-models/workspace";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  GitHubApi,
  LocalAccount,
  SyncStatus,
} from "../../lib/github-api.js";
import type { ProjectAction, ProjectDocument } from "../../lib/workspace.js";
import { t } from "../../strings/index.js";
import {
  ALICE,
  AT,
  BOT,
  apply,
  documentStore,
  project,
  signed,
  workspace,
} from "../testing/documents.js";
import { ProjectRepositories } from "./project-repositories.js";
import { WorkspaceGitHub } from "./workspace-github.js";

afterEach(cleanup);

/** The calls a test asserts on, as standalone mocks. */
const mocks = () => ({
  status: vi.fn((): Promise<SyncStatus> =>
    Promise.resolve({ repositories: [], connections: [], deviceFlow: false }),
  ),
  localAccounts: vi.fn((): Promise<LocalAccount[]> => Promise.resolve([])),
  grant: vi.fn(() =>
    Promise.resolve({ grantId: "grant-1", accountLogin: "alice-gh" }),
  ),
  addConnection: vi.fn(
    (input: { workspaceId: string; id: string; grantId: string }) =>
      Promise.resolve({
        id: input.id,
        host: "github.com",
        kind: "GH_CLI",
        accountLogin: "alice-gh",
        ownerAddress: ALICE,
      }),
  ),
  removeConnection: vi.fn(() => Promise.resolve(true)),
  setMemberGitHub: vi.fn(() => Promise.resolve(true)),
});

function fakeApi(calls: ReturnType<typeof mocks>): GitHubApi {
  const never = () => new Promise<never>(() => undefined);
  return {
    ...calls,
    secrets: () => Promise.resolve([]),
    deviceStart: never,
    devicePoll: never,
    pasteToken: never,
    installations: never,
    repositories: () => Promise.resolve({ repositories: [], nextCursor: null }),
    preview: never,
    resumeTracking: never,
    syncNow: never,
    differences: never,
    modeSwitch: never,
    issueState: never,
    retry: never,
    refreshIssue: never,
    issues: never,
    issue: never,
    prepareGitHubIssue: never,
  };
}

const members = [{ address: ALICE, handle: "alice", displayName: "Alice" }];

describe("Settings → GitHub", () => {
  it("offers GitHub CLI first, hides Sign in with GitHub without a client id, and connects through a grant", async () => {
    const calls = mocks();
    calls.localAccounts.mockResolvedValue([
      { source: "gh-cli", host: "github.com", login: "alice-gh" },
      { source: "env", host: "github.com", name: "GH_TOKEN" },
    ]);
    const api = fakeApi(calls);
    render(
      <WorkspaceGitHub
        workspace={workspace({ members })}
        role="admin"
        me={ALICE}
        api={api}
      />,
    );
    await userEvent.click(
      screen.getByRole("button", { name: t("github.connect") }),
    );
    const cli = await screen.findByRole("button", {
      name: t("github.useCli", { login: "alice-gh" }),
    });
    const buttons = screen
      .getAllByRole("button")
      .map((button) => button.textContent);
    expect(buttons.indexOf(cli.textContent)).toBeLessThan(
      buttons.indexOf(t("github.useToken")),
    );
    expect(
      screen.queryByRole("button", { name: t("github.signIn") }),
    ).toBeNull();
    await userEvent.click(cli);
    await waitFor(() => expect(calls.setMemberGitHub).toHaveBeenCalled());
    expect(calls.grant).toHaveBeenCalledWith(expect.any(String), {
      source: "gh-cli",
      host: "github.com",
      login: "alice-gh",
    });
    const added = calls.addConnection.mock.calls[0][0];
    expect(added.grantId).toBe("grant-1");
    expect(calls.setMemberGitHub).toHaveBeenCalledWith(
      expect.any(String),
      added.id,
    );
  });

  it("shows Sign in with GitHub when the Switchboard has a client id, and a token form with the permissions", async () => {
    const calls = mocks();
    calls.status.mockResolvedValue({
      repositories: [],
      connections: [],
      deviceFlow: true,
    });
    calls.localAccounts.mockResolvedValue([
      { source: "env", host: "github.com", name: "GITHUB_TOKEN" },
    ]);
    const api = fakeApi(calls);
    render(
      <WorkspaceGitHub
        workspace={workspace({ members })}
        role="member"
        me={ALICE}
        api={api}
      />,
    );
    await waitFor(() => expect(calls.status).toHaveBeenCalled());
    await userEvent.click(
      screen.getByRole("button", { name: t("github.connect") }),
    );
    expect(
      await screen.findByRole("button", { name: t("github.signIn") }),
    ).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: t("github.useToken") }),
    );
    expect(
      await screen.findByRole("button", {
        name: t("github.useEnv", { name: "GITHUB_TOKEN" }),
      }),
    ).toBeTruthy();
    expect(screen.getByText(t("github.paste.permissions"))).toBeTruthy();
  });

  it("lists a member's own connections with their state and disconnects one", async () => {
    let document = workspace({ members });
    document = apply(Workspace, document, [
      signed(
        Workspace.actions.addGithubConnection({
          connection: {
            id: "c1",
            host: "github.com",
            kind: "GH_CLI",
            accountLogin: "alice-gh",
            ownerAddress: ALICE,
            secretRef: "gh-cli:github.com:alice-gh",
            createdAt: AT,
          },
          at: AT,
        }),
        BOT,
      ),
    ]);
    const calls = mocks();
    calls.status.mockResolvedValue({
      repositories: [],
      connections: [{ id: "c1", state: "RECONNECT_NEEDED", pausedUntil: null }],
      deviceFlow: false,
    });
    const api = fakeApi(calls);
    render(
      <WorkspaceGitHub
        workspace={document}
        role="member"
        me={ALICE}
        api={api}
      />,
    );
    expect(await screen.findByText(t("github.state.reconnect"))).toBeTruthy();
    await userEvent.click(
      screen.getByRole("button", { name: t("github.disconnect") }),
    );
    await waitFor(() =>
      expect(calls.removeConnection).toHaveBeenCalledWith(
        document.header.id,
        "c1",
      ),
    );
  });
});

describe("Project settings → Repositories", () => {
  it("shows Needs a connection on a repository whose connection is gone", async () => {
    const store = documentStore<ProjectDocument, ProjectAction>(
      Project,
      apply(Project, project({ key: "IY" }), [
        signed(
          Project.actions.addRepository({
            repository: {
              id: "r1",
              host: "github.com",
              owner: "acme",
              name: "api",
              githubRepoId: 7,
              connectionId: "gone",
              syncMode: "TWO_WAY",
              intakeStatusId: project({ key: "IY" }).state.global.statuses.find(
                (status) => status.category === "BACKLOG",
              )!.id,
              importClosedSince: null,
              isDefault: true,
              publishNewIssues: true,
            },
            at: AT,
          }),
        ),
      ]),
    );
    render(
      <ProjectRepositories
        project={store.document}
        workspace={workspace({ members })}
        role="admin"
        dispatch={store.dispatch}
        api={fakeApi(mocks())}
      />,
    );
    expect(
      await screen.findByText(
        t("github.repository.name", { owner: "acme", name: "api" }),
      ),
    ).toBeTruthy();
    expect(screen.getByText(t("github.needsConnection"))).toBeTruthy();
  });
});

describe("Project settings → Repositories, binding and the mode switch", () => {
  const connected = () =>
    apply(
      Workspace,
      workspace({ members }),
      [
        Workspace.actions.addGithubConnection({
          connection: {
            id: "c1",
            host: "github.com",
            kind: "GH_CLI",
            accountLogin: "alice-gh",
            ownerAddress: ALICE,
            secretRef: "gh-cli:github.com:alice-gh",
            createdAt: AT,
          },
          at: AT,
        }),
      ],
      BOT,
    );

  it("creates the missing labels now and confirms an import of more than 1,000 GitHub issues", async () => {
    const store = documentStore<ProjectDocument, ProjectAction>(
      Project,
      project({ key: "IY" }),
    );
    const api: GitHubApi = {
      ...fakeApi(mocks()),
      repositories: () =>
        Promise.resolve({
          repositories: [
            {
              githubRepoId: 7,
              owner: "acme",
              name: "api",
              private: true,
              githubIssuesEnabled: true,
              boundToProject: null,
            },
          ],
          nextCursor: null,
        }),
      preview: () =>
        Promise.resolve({
          labels: {
            matching: 1,
            toCreate: 2,
            missing: [
              { name: "needs-design", color: "#aa00ff" },
              { name: "ops", color: "#123456" },
            ],
          },
          openGitHubIssues: 1342,
          resumable: 0,
        }),
    };
    render(
      <ProjectRepositories
        project={store.document}
        workspace={connected()}
        role="admin"
        dispatch={store.dispatch}
        api={api}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByText(t("github.repositories.add")));
    await user.click(
      await screen.findByText(
        t("github.repository.name", { owner: "acme", name: "api" }),
      ),
    );
    await user.click(await screen.findByText(t("github.add.createLabels")));
    expect(
      store.document.state.global.labels.map((label) => label.name),
    ).toEqual(expect.arrayContaining(["needs-design", "ops"]));
    expect(screen.getByText(t("github.add.labelsCreated"))).toBeTruthy();

    await user.click(screen.getByText(t("github.add.import")));
    expect(
      screen.getByText(t("github.add.large", { count: 1342 })),
    ).toBeTruthy();
    expect(store.document.state.global.repositories).toEqual([]);
    await user.click(screen.getByText(t("github.add.importAnyway")));
    expect(store.document.state.global.repositories).toEqual([
      expect.objectContaining({ githubRepoId: 7 }),
    ]);
  });

  it("says in plain words why a repository doesn't sync, with the raw error under details", async () => {
    const store = documentStore<ProjectDocument, ProjectAction>(
      Project,
      apply(Project, project({ key: "IY" }), [
        Project.actions.addRepository({
          repository: {
            id: "r1",
            host: "github.com",
            owner: "acme",
            name: "api",
            githubRepoId: 7,
            connectionId: "c1",
            syncMode: "TWO_WAY",
            intakeStatusId: project({ key: "IY" }).state.global.statuses.find(
              (status) => status.category === "BACKLOG",
            )!.id,
            importClosedSince: null,
            isDefault: true,
            publishNewIssues: true,
          },
          at: AT,
        }),
      ]),
    );
    const onReconnect = vi.fn();
    const show = (error: string) => {
      const calls = mocks();
      calls.status.mockResolvedValue({
        repositories: [
          {
            repositoryId: "r1",
            projectId: store.document.header.id,
            lastRunAt: AT,
            lastSyncedAt: null,
            nextRunAt: null,
            error,
            pausedUntil: null,
            importing: null,
            openGitHubIssueCount: null,
          },
        ],
        connections: [],
        deviceFlow: false,
      });
      return render(
        <ProjectRepositories
          project={store.document}
          workspace={connected()}
          role="admin"
          dispatch={store.dispatch}
          api={fakeApi(calls)}
          onReconnect={onReconnect}
        />,
      );
    };
    const user = userEvent.setup();
    const answered = show("GitHub answered 502.");
    expect(
      await screen.findByText(t("github.syncError.answered")),
    ).toBeTruthy();
    expect(screen.queryByText("GitHub answered 502.")).toBeNull();
    await user.click(
      screen.getByRole("button", { name: t("common.showDetails") }),
    );
    expect(screen.getByText("GitHub answered 502.")).toBeTruthy();
    answered.unmount();

    show("Reconnect needed");
    await user.click(
      await screen.findByRole("button", { name: t("github.syncError.action") }),
    );
    expect(onReconnect).toHaveBeenCalledOnce();
    expect(
      screen.queryByRole("button", { name: t("common.showDetails") }),
    ).toBeNull();
  });

  // AC 08-26
  it("shows the open mode-switch question on the row and records the answer without another UPDATE_REPOSITORY", async () => {
    const intake = project({ key: "IY" }).state.global.statuses.find(
      (status) => status.category === "BACKLOG",
    )!.id;
    const store = documentStore<ProjectDocument, ProjectAction>(
      Project,
      apply(Project, project({ key: "IY" }), [
        Project.actions.addRepository({
          repository: {
            id: "r1",
            host: "github.com",
            owner: "acme",
            name: "api",
            githubRepoId: 7,
            connectionId: "c1",
            syncMode: "TWO_WAY",
            intakeStatusId: intake,
            importClosedSince: null,
            isDefault: true,
            publishNewIssues: true,
          },
          at: AT,
        }),
      ]),
    );
    const calls = mocks();
    calls.status.mockResolvedValue({
      repositories: [
        {
          repositoryId: "r1",
          projectId: store.document.header.id,
          lastRunAt: null,
          lastSyncedAt: null,
          nextRunAt: null,
          error: null,
          pausedUntil: null,
          importing: null,
          openGitHubIssueCount: null,
          modeSwitch: "PENDING",
        },
      ],
      connections: [],
      deviceFlow: false,
    });
    const modeSwitch = vi.fn(() => Promise.resolve({ recorded: true }));
    const api: GitHubApi = {
      ...fakeApi(calls),
      differences: () => Promise.resolve({ differing: 3 }),
      modeSwitch,
    };
    render(
      <ProjectRepositories
        project={store.document}
        workspace={connected()}
        role="admin"
        dispatch={store.dispatch}
        api={api}
      />,
    );
    const user = userEvent.setup();
    expect(
      await screen.findByText(t("github.modeSwitch.pending")),
    ).toBeTruthy();
    await user.click(screen.getByText(t("github.modeSwitch.answer")));
    expect(
      await screen.findByText(t("github.modeSwitch.body", { count: 3 })),
    ).toBeTruthy();
    const before = store.dispatched.length;
    await user.click(screen.getByText(t("github.modeSwitch.remote")));
    await waitFor(() =>
      expect(modeSwitch).toHaveBeenCalledWith("r1", "REMOTE"),
    );
    expect(store.dispatched.length).toBe(before);
  });
});
