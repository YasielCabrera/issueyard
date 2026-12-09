import { describe, expect, it } from "vitest";
import {
  AT,
  LATER,
  expectRejected,
  lastOperation,
} from "../../../shared/testing.js";
import { actions, initialized, reducer } from "./helpers.js";

const at = AT;
const repository = {
  id: "repo-1",
  host: "github.com",
  owner: "acme",
  name: "api",
  githubRepoId: 10,
  connectionId: "conn-1",
  syncMode: "TWO_WAY" as const,
  intakeStatusId: "status-Backlog",
  isDefault: false,
  publishNewTickets: false,
};

const bind = (
  document = initialized(),
  override: Partial<typeof repository> & {
    importClosedSince?: string | null;
  } = {},
) =>
  reducer(
    document,
    actions.addRepository({ repository: { ...repository, ...override }, at }),
  );

describe("ADD_REPOSITORY", () => {
  it("binds the first repository as the default", () => {
    const document = bind();
    expect(lastOperation(document).error).toBeUndefined();
    expect(document.state.global.repositories).toStrictEqual([
      { ...repository, importClosedSince: null, isDefault: true },
    ]);
  });

  it("keeps one default when another repository is bound", () => {
    const second = bind(bind(), {
      id: "repo-2",
      githubRepoId: 11,
      name: "web",
      isDefault: false,
    });
    expect(
      second.state.global.repositories.map((item) => item.isDefault),
    ).toEqual([true, false]);
    const chosen = bind(bind(), {
      id: "repo-2",
      githubRepoId: 11,
      name: "web",
      isDefault: true,
      importClosedSince: "2026-01-01",
    });
    expect(
      chosen.state.global.repositories.map((item) => [item.id, item.isDefault]),
    ).toEqual([
      ["repo-1", false],
      ["repo-2", true],
    ]);
    expect(chosen.state.global.repositories[1].importClosedSince).toBe(
      "2026-01-01",
    );
  });

  it("fails with RepositoryTaken and IntakeStatusInvalid", () => {
    expectRejected(
      reducer,
      bind(),
      actions.addRepository({
        repository: { ...repository, id: "repo-2" },
        at,
      }),
      "RepositoryTaken",
    );
    expectRejected(
      reducer,
      initialized(),
      actions.addRepository({
        repository: { ...repository, intakeStatusId: "status-Done" },
        at,
      }),
      "IntakeStatusInvalid",
    );
    expectRejected(
      reducer,
      initialized(),
      actions.addRepository({
        repository: { ...repository, intakeStatusId: "missing" },
        at,
      }),
      "IntakeStatusInvalid",
    );
  });
});

describe("UPDATE_REPOSITORY", () => {
  it("changes the fields that were sent", () => {
    let document = reducer(
      bind(),
      actions.updateRepository({
        id: "repo-1",
        owner: "acme-org",
        name: "api2",
        connectionId: "conn-2",
        syncMode: "IMPORT",
        publishNewTickets: true,
        at,
      }),
    );
    expect(document.state.global.repositories[0]).toMatchObject({
      owner: "acme-org",
      name: "api2",
      connectionId: "conn-2",
      syncMode: "IMPORT",
      publishNewTickets: true,
      importClosedSince: null,
    });
    document = reducer(
      document,
      actions.updateRepository({
        id: "repo-1",
        importClosedSince: "2026-06-01",
        intakeStatusId: "status-Todo",
        at,
      }),
    );
    expect(document.state.global.repositories[0]).toMatchObject({
      importClosedSince: "2026-06-01",
      intakeStatusId: "status-Todo",
    });
    document = reducer(
      document,
      actions.updateRepository({ id: "repo-1", importClosedSince: null, at }),
    );
    expect(document.state.global.repositories[0].importClosedSince).toBeNull();
  });

  it("moves the default when another repository is chosen, and refuses to leave a project with none", () => {
    const chosen = reducer(
      bind(bind(), { id: "repo-2", githubRepoId: 11, name: "web" }),
      actions.updateRepository({ id: "repo-2", isDefault: true, at }),
    );
    expect(
      chosen.state.global.repositories.map((item) => item.isDefault),
    ).toEqual([false, true]);

    const two = bind(bind(), { id: "repo-2", githubRepoId: 11, name: "web" });
    const moved = reducer(
      two,
      actions.updateRepository({ id: "repo-1", isDefault: false, at }),
    );
    expect(
      moved.state.global.repositories.map((item) => item.isDefault),
    ).toEqual([false, true]);
    const only = reducer(
      bind(),
      actions.updateRepository({ id: "repo-1", isDefault: false, at }),
    );
    expect(only.state.global.repositories[0].isDefault).toBe(true);
  });

  it("fails with RepositoryNotFound and IntakeStatusInvalid", () => {
    expectRejected(
      reducer,
      bind(),
      actions.updateRepository({ id: "missing", name: "x", at }),
      "RepositoryNotFound",
    );
    expectRejected(
      reducer,
      bind(),
      actions.updateRepository({
        id: "repo-1",
        intakeStatusId: "status-Done",
        at,
      }),
      "IntakeStatusInvalid",
    );
  });
});

describe("REMOVE_REPOSITORY", () => {
  it("removes the binding and gives the default to the next one", () => {
    const two = reducer(
      bind(bind(), { id: "repo-2", githubRepoId: 11, name: "web" }),
      actions.setSyncStatus({
        repositoryId: "repo-1",
        lastError: "paused",
        at,
      }),
    );
    const document = reducer(
      two,
      actions.removeRepository({ id: "repo-1", at }),
    );
    expect(document.state.global.repositories).toMatchObject([
      { id: "repo-2", isDefault: true },
    ]);
    expect(document.state.global.syncStatus).toStrictEqual([]);
  });

  it("fails with RepositoryNotFound", () => {
    expectRejected(
      reducer,
      bind(),
      actions.removeRepository({ id: "missing", at }),
      "RepositoryNotFound",
    );
  });
});

describe("SET_SYNC_STATUS", () => {
  it("records an error, then a later sync, including a count of zero", () => {
    let document = reducer(
      bind(),
      actions.setSyncStatus({
        repositoryId: "repo-1",
        lastSyncedAt: at,
        lastError: "Needs a connection",
        openGitHubIssueCount: 3,
        at,
      }),
    );
    expect(document.state.global.syncStatus).toStrictEqual([
      {
        repositoryId: "repo-1",
        lastSyncedAt: at,
        lastError: "Needs a connection",
        openGitHubIssueCount: 3,
      },
    ]);
    document = reducer(
      document,
      actions.setSyncStatus({
        repositoryId: "repo-1",
        lastError: null,
        openGitHubIssueCount: 0,
        lastSyncedAt: LATER,
        at: LATER,
      }),
    );
    expect(document.state.global.syncStatus).toStrictEqual([
      {
        repositoryId: "repo-1",
        lastSyncedAt: LATER,
        lastError: null,
        openGitHubIssueCount: 0,
      },
    ]);
  });

  it("fails with RepositoryNotFound", () => {
    expectRejected(
      reducer,
      bind(),
      actions.setSyncStatus({ repositoryId: "missing", lastError: "x", at }),
      "RepositoryNotFound",
    );
  });
});
