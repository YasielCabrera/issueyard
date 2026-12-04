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
      apply(Project, project({ key: "TL" }), [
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
              intakeStatusId: project({ key: "TL" }).state.global.statuses.find(
                (status) => status.category === "BACKLOG",
              )!.id,
              importClosedSince: null,
              isDefault: true,
              publishNewTickets: true,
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
