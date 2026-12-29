import { generateId } from "document-model";
import { expect } from "vitest";
import type { TestIdentity } from "../renown/index.js";
import type { Tracker, TrackerWorkspace } from "../tracker/index.js";
import type { RepoState } from "./index.js";
import { Project } from "../../../document-models/project/index.js";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../../packages/agent-client/src/version.js";

const ADD = `mutation ($input: AddGitHubConnectionInput!) {
  addGitHubConnection(input: $input) { id kind }
}`;

export function githubApi(tracker: Tracker) {
  const base = () => `${tracker.switchboard.url}/api/issueyard-test-package/`;

  return async function route<T = { grantId: string; url: string }>(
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
    return {
      status: response.status,
      body: (text ? JSON.parse(text) : {}) as T,
    };
  };
}
/** Configure one repository via the owner's grant, connection and project. */
export async function bindRepository(
  tracker: Tracker,
  alice: TestIdentity,
  workspace: TrackerWorkspace,
  projectId: string,
  repo: RepoState,
  installationId: number,
) {
  const route = githubApi(tracker);
  const granted = await route("POST", "github/grants", alice, {
    workspaceId: workspace.workspaceId,
    installationId,
  });
  expect(granted.status).toBe(200);
  const connectionId = generateId();
  const added = await tracker.call(
    ADD,
    {
      input: {
        workspaceId: workspace.workspaceId,
        id: connectionId,
        grantId: granted.body.grantId,
      },
    },
    alice,
  );
  expect(added.errors).toEqual([]);
  const document = await tracker.switchboard.client.read.get(projectId);
  const backlog = (
    document.state as unknown as {
      global: { statuses: { id: string; category: string }[] };
    }
  ).global.statuses.find((status) => status.category === "BACKLOG")!;
  const write = await tracker.switchboard.client.write.execute(
    projectId,
    "main",
    [
      Project.actions.addRepository({
        repository: {
          id: generateId(),
          host: "github.com",
          owner: repo.owner,
          name: repo.name,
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
}
