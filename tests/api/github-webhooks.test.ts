// 08 "Webhooks" and 14 §7 on an in-process hosted Switchboard with the
// team's GitHub App: one endpoint for the whole Switchboard, checked by
// the platform's HMAC and delivery-id window, routed to every workspace
// that binds the repository. GitHub is the recorded double and the
// deliveries are the synthetic fixtures of tests/fixtures/github/webhooks.
import { generateKeyPairSync } from "node:crypto";
import { generateId } from "document-model";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Project } from "../../document-models/project/index.js";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.js";
import {
  GitHubDouble,
  installGitHubDouble,
  signedDelivery,
  type RepoState,
} from "../harness/github/index.js";
import { fixtureDelivery } from "../harness/github/webhooks.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

const SECRET = "whsec_test_secret";
const APP_ID = "777001";
const KEYS = generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});

type Site = { workspace: TrackerWorkspace; projectId: string };

let tracker: Tracker;
let github: GitHubDouble;
let uninstall: () => void;
let alice: TestIdentity;
let bob: TestIdentity;
let carol: TestIdentity;
let repo: RepoState;
let installationId: number;
let sites: Site[] = [];
let endpoint: string;

const LIST = `query ($workspaceId: PHID!) {
  listTickets(query: { workspaceId: $workspaceId, ordering: { field: MANUAL, direction: ASC }, today: "2026-12-02", timeZone: "UTC" }) {
    rows { title }
  }
}`;
const ADD = `mutation ($input: AddGitHubConnectionInput!) {
  addGitHubConnection(input: $input) { id kind }
}`;

const base = () => `${tracker.switchboard.url}/api/ticket-landia-test-package/`;

async function route<T = { grantId: string; url: string }>(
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
}

async function titles(site: Site): Promise<string[]> {
  const result = await tracker.call<{
    listTickets: { rows: { title: string }[] };
  }>(LIST, { workspaceId: site.workspace.workspaceId }, alice);
  return result.data?.listTickets.rows.map((row) => row.title).sort() ?? [];
}

/** POSTs a delivery to the app endpoint; the platform checks it before the handler does. */
async function post(
  fixture: Parameters<typeof fixtureDelivery>[0],
  target: Parameters<typeof fixtureDelivery>[1],
  options: { secret?: string; deliveryId?: string; path?: string } = {},
) {
  const { event, payload } = fixtureDelivery(fixture, target);
  const delivery = signedDelivery(
    options.secret ?? SECRET,
    event,
    payload,
    options.deliveryId ?? generateId(),
  );
  const response = await fetch(
    tracker.switchboard.url + (options.path ?? new URL(endpoint).pathname),
    { method: "POST", headers: delivery.headers, body: delivery.body },
  );
  return response.status;
}

async function site(key: string): Promise<Site> {
  const workspace = await tracker.createWorkspace(
    alice,
    `hooks-${key.toLowerCase()}`,
  );
  await tracker.addMember(workspace, bob, "members");
  const projectId = await tracker.createProject(alice, workspace, key);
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
          owner: "acme",
          name: "api",
          githubRepoId: repo.id,
          connectionId,
          syncMode: "TWO_WAY",
          intakeStatusId: backlog.id,
          importClosedSince: null,
          isDefault: true,
          publishNewTickets: true,
        },
        at: new Date().toISOString(),
      }),
    ],
  );
  await write.readable;
  const imported = { workspace, projectId };
  await until(
    () => titles(imported),
    (rows) => rows.length >= 2,
    20_000,
  );
  return imported;
}

beforeAll(async () => {
  process.env.TICKET_LANDIA_TOKEN_KEY ??= Buffer.alloc(32, 5).toString(
    "base64",
  );
  process.env.TICKET_LANDIA_GITHUB_APP_ID = APP_ID;
  process.env.TICKET_LANDIA_GITHUB_PRIVATE_KEY = KEYS.privateKey;
  process.env.TICKET_LANDIA_GITHUB_WEBHOOK_SECRET = SECRET;
  github = new GitHubDouble();
  github.registerApp(APP_ID, KEYS.publicKey);
  repo = github.addRepo({ owner: "acme", name: "api" });
  github.addGitHubIssue(repo, { title: "Issue 1" });
  github.addGitHubIssue(repo, { title: "Issue 2" });
  installationId = github.addInstallation("acme", [repo]);
  uninstall = installGitHubDouble(github);
  tracker = await startTracker();
  alice = await tracker.identity("alice");
  bob = await tracker.identity("bob");
  carol = await tracker.identity("carol");
  sites = [await site("AAA"), await site("BBB")];
  const listed = await route<{ url: string }[]>(
    "GET",
    `github/webhooks?workspaceId=${sites[0].workspace.workspaceId}`,
    alice,
  );
  expect(listed.status).toBe(200);
  endpoint = listed.body[0].url;
}, 120_000);

afterAll(async () => {
  uninstall?.();
  delete process.env.TICKET_LANDIA_GITHUB_APP_ID;
  delete process.env.TICKET_LANDIA_GITHUB_PRIVATE_KEY;
  delete process.env.TICKET_LANDIA_GITHUB_WEBHOOK_SECRET;
  await tracker?.stop();
});

const settled = (ms = 4_000) =>
  new Promise((resolve) => setTimeout(resolve, ms));

describe("the app's webhook endpoint", () => {
  // AC 08-43
  it("syncs the repository within 5 s in every workspace that binds it, for a valid signature", async () => {
    github.editGitHubIssue(repo, 1, { title: "Edited once" });
    const sent = Date.now();
    expect(
      await post("issues-edited", { repoId: repo.id, installationId }),
    ).toBe(200);
    for (const item of sites) {
      const rows = await until(
        () => titles(item),
        (value) => value.includes("Edited once"),
        5_000,
      );
      expect(rows).toContain("Edited once");
    }
    expect(Date.now() - sent).toBeLessThan(5_500);
  }, 30_000);

  // AC 08-43
  it("rejects an invalid signature with 401 and syncs nothing", async () => {
    github.editGitHubIssue(repo, 1, { title: "Forged edit" });
    expect(
      await post(
        "issues-edited",
        { repoId: repo.id, installationId },
        { secret: "not-the-secret" },
      ),
    ).toBe(401);
    await settled();
    for (const item of sites)
      expect(await titles(item)).not.toContain("Forged edit");
  }, 30_000);

  // AC 08-43
  it("ignores a repeated X-GitHub-Delivery", async () => {
    const deliveryId = generateId();
    github.editGitHubIssue(repo, 1, { title: "First delivery" });
    expect(
      await post(
        "issues-edited",
        { repoId: repo.id, installationId },
        { deliveryId },
      ),
    ).toBe(200);
    await until(
      () => titles(sites[0]),
      (rows) => rows.includes("First delivery"),
      5_000,
    );
    github.editGitHubIssue(repo, 1, { title: "Replayed delivery" });
    expect(
      await post(
        "issues-edited",
        { repoId: repo.id, installationId },
        { deliveryId },
      ),
    ).toBe(200);
    await settled();
    for (const item of sites)
      expect(await titles(item)).not.toContain("Replayed delivery");
  }, 30_000);

  // AC 08-43, AC 14-13
  it("answers 200 and changes nothing for an unbound repository and for an unknown installation", async () => {
    const other = github.addRepo({ owner: "acme", name: "docs" });
    github.addGitHubIssue(other, { title: "Not bound anywhere" });
    github.editGitHubIssue(repo, 1, { title: "Quiet edit" });
    const requests = github.requests().length;
    for (const [fixture, target] of [
      ["issues-edited", { repoId: other.id, installationId }],
      [
        "issues-edited",
        { repoId: repo.id, installationId: installationId + 50 },
      ],
      ["issues-deleted", { repoId: other.id, installationId, issue: 1 }],
    ] as const)
      expect(await post(fixture, target)).toBe(200);
    await settled();
    expect(github.requests().length).toBe(requests);
    for (const item of sites)
      expect(await titles(item)).not.toContain("Quiet edit");
  }, 30_000);

  it("answers 404 to a token the Switchboard never made", async () => {
    expect(
      await post(
        "issues-edited",
        { repoId: repo.id, installationId },
        { path: "/webhooks/not-a-token" },
      ),
    ).toBe(404);
  });
});

describe("GET webhooks", () => {
  it("shows the endpoint to an admin only, and rotates it", async () => {
    const path = `github/webhooks?workspaceId=${sites[0].workspace.workspaceId}`;
    expect((await route("GET", path)).status).toBe(401);
    expect((await route("GET", path, carol)).status).toBe(404);
    expect((await route("GET", path, bob)).status).toBe(403);
    const before = (await route<{ url: string }[]>("GET", path, alice)).body[0]
      .url;
    const rotated = await route("POST", "github/webhooks/rotate", alice, {
      workspaceId: sites[0].workspace.workspaceId,
      key: "app",
    });
    expect(rotated.status).toBe(200);
    expect(rotated.body.url).not.toBe(before);
    expect(
      await post(
        "issues-edited",
        { repoId: repo.id, installationId },
        { path: new URL(before).pathname },
      ),
    ).toBe(404);
    endpoint = rotated.body.url;
    expect(
      await post("issues-edited", { repoId: repo.id, installationId }),
    ).toBe(200);
  }, 30_000);
});
