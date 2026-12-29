// 08 "Authentication" and "Routes and mutations" on an in-process
// Switchboard that runs the project's package, with GitHub replaced by the
// recorded double (16 "Shared harnesses").
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";
import { generateId } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Project } from "../../document-models/project/index.js";
import { ROUTES } from "../../processors/github-sync/routes.js";
import { GitHubDouble, installGitHubDouble } from "../harness/github/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

process.env.ISSUEYARD_TOKEN_KEY ??= Buffer.alloc(32, 9).toString("base64");

let tracker: Tracker;
let github: GitHubDouble;
let uninstall: () => void;
let workspace: TrackerWorkspace;
let projectId: string;
let issueId: string;
let alice: TestIdentity;
let bob: TestIdentity;
let carol: TestIdentity;
let dave: TestIdentity;
/** Every request and response body the test exchanged, for the token check. */
const traffic: string[] = [];

/** The harness loads the package as `issueyard-test-package`; production serves `/api/issueyard/`. */
/** A route's JSON answer, loosely: each test reads the fields it expects. */
type Answer = Record<string, string> & {
  repositories?: { lastSyncedAt: string | null }[];
};

const base = () => `${tracker.switchboard.url}/api/issueyard-test-package/`;

async function route(
  method: "GET" | "POST",
  path: string,
  caller?: TestIdentity,
  body?: Record<string, unknown>,
) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
  };
  if (caller) headers.authorization = `Bearer ${await caller.bearerToken()}`;
  const response = await fetch(base() + path, {
    method,
    headers,
    body: method === "POST" ? JSON.stringify(body ?? {}) : undefined,
  });
  const text = await response.text();
  traffic.push(JSON.stringify(body ?? {}), text);
  return {
    status: response.status,
    body: (text ? JSON.parse(text) : {}) as Answer,
  };
}

async function gql<T = Record<string, unknown>>(
  query: string,
  variables: Record<string, unknown>,
  caller: TestIdentity,
) {
  traffic.push(query, JSON.stringify(variables));
  const result = await tracker.call<T>(query, variables, caller);
  traffic.push(JSON.stringify(result));
  return result;
}

const ADD = `mutation ($input: AddGitHubConnectionInput!) {
  addGitHubConnection(input: $input) { id host kind accountLogin ownerAddress }
}`;
const SET_MEMBER = `mutation ($workspaceId: PHID!, $connectionId: OID) {
  setMemberGitHub(workspaceId: $workspaceId, connectionId: $connectionId)
}`;

/** A completed device flow for `caller`, answering its grant. */
async function deviceGrant(caller: TestIdentity, login: string) {
  const started = await route("POST", "github/device/start", caller, {
    workspaceId: workspace.workspaceId,
  });
  expect(started.status).toBe(200);
  expect(started.body.userCode).toMatch(/\S/);
  expect(started.body.verificationUri).toBe("https://github.com/login/device");
  const path = `github/device/${started.body.attemptId}?workspaceId=${workspace.workspaceId}`;
  expect((await route("GET", path, caller)).body).toEqual({
    status: "pending",
  });
  github.approveDevice(started.body.userCode, login);
  const done = await route("GET", path, caller);
  expect(done.body).toMatchObject({ status: "done", accountLogin: login });
  return done.body.grantId;
}

beforeAll(async () => {
  github = new GitHubDouble();
  github.deviceInterval = 0;
  uninstall = installGitHubDouble(github);
  process.env.ISSUEYARD_DESKTOP = "1";
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  bob = await tracker.identity("bob");
  carol = await tracker.identity("carol");
  dave = await tracker.identity("dave");
  workspace = await tracker.createWorkspace(alice, "gh-routes");
  await tracker.addMember(workspace, bob, "members");
  await tracker.addMember(workspace, carol, "guests");
  projectId = await tracker.createProject(alice, workspace, "WEB");
  issueId = await tracker.createIssue(workspace, projectId, "Native");
}, 60_000);

afterAll(async () => {
  uninstall?.();
  delete process.env.ISSUEYARD_DESKTOP;
  await tracker?.stop();
});

describe("Connect GitHub", () => {
  // AC 08-1
  it("turns a device code into an APP_USER connection and sets the member's login, with no token in documents or GraphQL", async () => {
    const grantId = await deviceGrant(alice, "alice-gh");
    const id = generateId();
    const added = await gql<{ addGitHubConnection: Record<string, string> }>(
      ADD,
      { input: { workspaceId: workspace.workspaceId, id, grantId } },
      alice,
    );
    expect(added.errors).toEqual([]);
    expect(added.data!.addGitHubConnection).toEqual({
      id,
      host: "github.com",
      kind: "APP_USER",
      accountLogin: "alice-gh",
      ownerAddress: alice.address,
    });
    const set = await gql(
      SET_MEMBER,
      { workspaceId: workspace.workspaceId, connectionId: id },
      alice,
    );
    expect(set.errors).toEqual([]);

    const document = await tracker.switchboard.client.read.get(
      workspace.workspaceId,
    );
    const state = (
      document.state as unknown as {
        global: {
          members: {
            address: string;
            githubLogin: string | null;
            githubUserId: number | null;
          }[];
          githubConnections: { kind: string; secretRef: string }[];
        };
      }
    ).global;
    const profile = state.members.find(
      (member) => member.address === alice.address,
    )!;
    expect(profile.githubLogin).toBe("alice-gh");
    expect(profile.githubUserId).toEqual(expect.any(Number));
    expect(state.githubConnections.map((item) => item.kind)).toEqual([
      "APP_USER",
    ]);
    expect(state.githubConnections[0].secretRef).not.toMatch(/^gh[our]_/);

    const operations = await tracker.switchboard.client.read.getOperations(
      workspace.workspaceId,
    );
    const stored = JSON.stringify({ state: document.state, operations });
    const tokens = [...github.tokens.keys()];
    expect(tokens.length).toBeGreaterThan(0);
    for (const token of tokens) {
      expect(stored).not.toContain(token);
      for (const exchanged of traffic) expect(exchanged).not.toContain(token);
    }
  });
});

describe("routes", () => {
  let repositoryId: string;

  beforeAll(async () => {
    const workspaceDoc = await tracker.switchboard.client.read.get(
      workspace.workspaceId,
    );
    const connectionId = (
      workspaceDoc.state as unknown as {
        global: { githubConnections: { id: string }[] };
      }
    ).global.githubConnections[0].id;
    const repo = github.addRepo({ owner: "acme", name: "api" });
    github.addGitHubIssue(repo, { title: "From GitHub" });
    repositoryId = generateId();
    const project = await tracker.switchboard.client.read.get(projectId);
    const backlog = (
      project.state as unknown as {
        global: { statuses: { id: string; category: string }[] };
      }
    ).global.statuses.find((status) => status.category === "BACKLOG")!;
    const write = await tracker.switchboard.client.write.execute(
      projectId,
      "main",
      [
        Project.actions.addRepository({
          repository: {
            id: repositoryId,
            host: "github.com",
            owner: "acme",
            name: "api",
            githubRepoId: repo.id,
            connectionId,
            syncMode: "TWO_WAY",
            intakeStatusId: backlog.id,
            importClosedSince: null,
            isDefault: true,
            publishNewIssues: true,
          },
          at: new Date().toISOString(),
        }),
      ],
    );
    await write.readable;
    const status = await until(
      () =>
        route(
          "GET",
          `github/status?workspaceId=${workspace.workspaceId}`,
          alice,
        ),
      (answer) => answer.body.repositories?.[0]?.lastSyncedAt != null,
      15_000,
    );
    expect(status.body.repositories?.[0]).toMatchObject({
      repositoryId,
      error: null,
    });
  }, 30_000);

  it("serves only the primary drive and keeps repository controls on its owner", async () => {
    const status =
      "github/status?workspaceId=" + workspace.workspaceId + "&primaryDriveId=";
    const sync =
      "github/repositories/" + repositoryId + "/sync?primaryDriveId=";
    const listed = await route("GET", status + workspace.driveId, bob);
    expect(listed.status).toBe(200);
    expect(listed.body).toMatchObject({
      connections: [],
      deviceFlow: false,
      repositories: [{ projectId, repositoryId }],
    });
    expect((await route("GET", status + "another-drive", alice)).status).toBe(
      404,
    );
    expect((await route("POST", sync + "another-drive", alice)).status).toBe(
      404,
    );
    expect((await route("POST", sync + workspace.driveId, bob)).status).toBe(
      403,
    );
    expect(
      (await route("POST", sync + workspace.driveId, alice)).body,
    ).toMatchObject({ queued: true });
  });

  /** The path of a route with real ids, and the workspace in the query or body. */
  const target = (spec: (typeof ROUTES)[number]) => {
    const path = spec.path
      .replace(":attemptId", "attempt-1")
      .replace(":connectionId", "connection-1")
      .replace(":githubRepoId", "1")
      .replace(":repositoryId", repositoryId)
      .replace(":projectId", projectId)
      .replace(":statusId", "status-1")
      .replace(":issueId", issueId);
    const query =
      spec.target === "workspace" || spec.target === "githubIssue"
        ? `?workspaceId=${workspace.workspaceId}`
        : spec.target === "projectQuery"
          ? `?projectId=${projectId}`
          : "";
    return { path: path + query, body: { workspaceId: workspace.workspaceId } };
  };

  // AC 08-4
  it("answers 401 without a Renown token, 404 to a caller outside the workspace and 403 below the role", async () => {
    expect(ROUTES.length).toBeGreaterThanOrEqual(22);
    const below: Record<string, TestIdentity | null> = {
      GUEST: null,
      MEMBER: carol,
      ADMIN: bob,
      OWNER: bob,
    };
    for (const spec of ROUTES) {
      const { path, body } = target(spec);
      const name = `${spec.method} ${spec.path}`;
      expect([
        name,
        (await route(spec.method, path, undefined, body)).status,
      ]).toEqual([name, 401]);
      expect([
        name,
        (await route(spec.method, path, dave, body)).status,
      ]).toEqual([name, 404]);
      const lower = below[spec.role];
      if (lower)
        expect([
          name,
          (await route(spec.method, path, lower, body)).status,
        ]).toEqual([name, 403]);
    }
  }, 60_000);

  // AC 08-4
  it("returns GRANT_NOT_FOUND for another member's grant and for a spent one, and no route answers a token", async () => {
    const grantId = await deviceGrant(bob, "bob-gh");
    const stolen = await gql(
      ADD,
      {
        input: {
          workspaceId: workspace.workspaceId,
          id: generateId(),
          grantId,
        },
      },
      alice,
    );
    expect(stolen.errors[0]?.extensions?.code).toBe("GRANT_NOT_FOUND");
    const own = await gql(
      ADD,
      {
        input: {
          workspaceId: workspace.workspaceId,
          id: generateId(),
          grantId,
        },
      },
      bob,
    );
    expect(own.errors).toEqual([]);
    const spent = await gql(
      ADD,
      {
        input: {
          workspaceId: workspace.workspaceId,
          id: generateId(),
          grantId,
        },
      },
      bob,
    );
    expect(spent.errors[0]?.extensions?.code).toBe("GRANT_NOT_FOUND");

    for (const spec of ROUTES) {
      const { path, body } = target(spec);
      await route(spec.method, path, alice, body);
    }
    for (const token of github.tokens.keys())
      for (const exchanged of traffic) expect(exchanged).not.toContain(token);
  }, 60_000);
});
