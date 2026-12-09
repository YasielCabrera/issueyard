// 08 "Webhooks", "Hosted Switchboards" and 14 §7 on the github-sync service
// with the recorded double: routing a verified delivery, health per
// repository, the deletions that polling can't see, and the team app's
// installation tokens. Signature and delivery-id checks belong to the
// platform and run in tests/api/github-webhooks.test.ts.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { RepoState } from "../../../tests/harness/github/index.js";
import { mintedTokens } from "../../../tests/harness/github/index.js";
import {
  fixtureDelivery,
  type WebhookFixture,
  type WebhookTarget,
} from "../../../tests/harness/github/webhooks.js";
import {
  ALICE,
  BOB,
  World,
  WORKSPACE_ID,
} from "../../../tests/harness/github/world.js";
import { installationRef } from "../app.js";
import { APP_ENDPOINT, deliver, repoEndpoint } from "../webhooks.js";

vi.setConfig({ testTimeout: 30_000 });

let world: World;

afterEach(async () => {
  delete process.env.TICKET_LANDIA_DESKTOP;
  await world?.close();
});

type Setup = {
  api: RepoState;
  web: RepoState;
  installationId: number;
  apiId: string;
  webId: string;
};

/** Two repositories of one installation, both bound and imported, then a quiet hour. */
async function hosted(githubIssues = 3): Promise<Setup> {
  world = await World.start();
  await world.workspace();
  await world.project("WEB");
  const api = world.github.addRepo({ owner: "acme", name: "api" });
  const web = world.github.addRepo({ owner: "acme", name: "web" });
  for (let i = 1; i <= githubIssues; i++) {
    world.github.addGitHubIssue(api, {
      title: `Issue ${i}`,
      body: `Body ${i}`,
    });
    world.github.addGitHubIssue(web, { title: `Page ${i}`, body: `Body ${i}` });
  }
  const { installationId } = await world.connectInstallation([api, web]);
  const apiId = await world.bind(api);
  const webId = await world.bind(web);
  await world.settle();
  await world.advance(6 * 60_000, 6 * 60_000);
  return { api, web, installationId, apiId, webId };
}

/** What the platform hands the handler after it has checked the signature. */
const send = (
  fixture: WebhookFixture,
  target: WebhookTarget,
  key = APP_ENDPOINT,
) => {
  const { event, payload } = fixtureDelivery(fixture, target);
  return deliver(world.service, {
    key,
    headers: { "x-github-event": event },
    body: payload,
  });
};

const status = async (repositoryId: string) =>
  (await world.service.status(WORKSPACE_ID)).repositories.find(
    (row) => row.repositoryId === repositoryId,
  )!;

const gap = async (repositoryId: string) => {
  const row = await status(repositoryId);
  return Date.parse(row.nextRunAt!) - Date.parse(row.lastRunAt!);
};

describe("routing a delivery", () => {
  // AC 08-43
  it("syncs the repository the delivery names within 5 s, and no other", async () => {
    const { api, web, installationId } = await hosted();
    world.github.editGitHubIssue(api, 1, { title: "Renamed on GitHub" });
    world.github.editGitHubIssue(web, 1, { title: "Not announced" });
    const before = world.ticketOfGitHubIssue(1, api.id)!;
    expect(before.title).toBe("Issue 1");

    const answer = await send("issues-edited", {
      repoId: api.id,
      installationId,
      issue: 1,
    });
    expect(answer.status).toBe(200);
    expect(world.ticket(before.id).title).toBe("Issue 1");
    await world.advance(5_000, 1_000);
    expect(world.ticket(before.id).title).toBe("Renamed on GitHub");
    expect(world.ticketOfGitHubIssue(1, web.id)!.title).toBe("Page 1");
  });

  // AC 08-43, AC 14-13
  it("answers 200 and changes nothing for an unbound repository and for an unknown installation", async () => {
    const { api, installationId } = await hosted();
    const other = world.github.addRepo({ owner: "acme", name: "docs" });
    world.github.editGitHubIssue(api, 1, { title: "Renamed on GitHub" });
    const requests = world.github.log.length;
    const titles = world.tickets().map((ticket) => ticket.title);

    for (const [fixture, target] of [
      ["issues-edited", { repoId: other.id, installationId }],
      [
        "issues-edited",
        { repoId: api.id, installationId: installationId + 99 },
      ],
      ["issues-edited", { repoId: api.id, installationId: null }],
      ["issues-deleted", { repoId: other.id, installationId, issue: 1 }],
    ] as const) {
      expect((await send(fixture, target)).status).toBe(200);
    }
    await world.advance(10_000, 1_000);
    expect(world.github.log.length).toBe(requests);
    expect(world.tickets().map((ticket) => ticket.title)).toEqual(titles);
    for (const row of (await world.service.status(WORKSPACE_ID)).repositories)
      expect(row.lastDeliveryAt).toBeNull();
  });

  // AC 08-43
  it("lets a hand-made repository endpoint act only on its own repository, with no installation", async () => {
    const { api, web, apiId } = await hosted();
    world.github.editGitHubIssue(api, 1, { title: "Renamed on GitHub" });
    const ticket = world.ticketOfGitHubIssue(1, api.id)!;

    await send(
      "issues-edited",
      { repoId: web.id, installationId: null, issue: 1 },
      repoEndpoint(apiId),
    );
    await world.advance(5_000, 1_000);
    expect(world.ticket(ticket.id).title).toBe("Issue 1");

    await send(
      "issues-edited",
      { repoId: api.id, installationId: null, issue: 1 },
      repoEndpoint(apiId),
    );
    await world.advance(5_000, 1_000);
    expect(world.ticket(ticket.id).title).toBe("Renamed on GitHub");
  });

  it("runs one sync for deliveries inside the debounce, and answers a ping with 200", async () => {
    const { api, installationId } = await hosted();
    world.github.editGitHubIssue(api, 1, { title: "Renamed on GitHub" });
    const from = world.github.log.length;
    for (let i = 0; i < 3; i++)
      await send("issues-edited", { repoId: api.id, installationId, issue: 1 });
    await world.advance(5_000, 1_000);
    const githubIssuesLists = world.github
      .requests({ method: "GET", path: /\/repos\/acme\/api\/issues$/ })
      .filter((request) => world.github.log.indexOf(request) >= from);
    expect(githubIssuesLists).toHaveLength(1);
    const ping = await deliver(world.service, {
      key: APP_ENDPOINT,
      headers: { "x-github-event": "ping" },
      body: { zen: "Keep it logically awesome.", hook_id: 1 },
    });
    expect(ping.status).toBe(200);
  });
});

describe("webhook health", () => {
  // AC 08-44
  it("polls a repository with a delivery in the last 24 h every 10 min, and its neighbour at the normal interval", async () => {
    const { api, installationId, apiId, webId } = await hosted();
    expect(await gap(apiId)).toBe(5 * 60_000);
    await send("pull_request-opened", { repoId: api.id, installationId });
    await world.advance(3_000, 1_000);
    expect(await gap(apiId)).toBe(10 * 60_000);
    expect(await gap(webId)).toBe(5 * 60_000);
    expect((await status(apiId)).lastDeliveryAt).not.toBeNull();
    expect((await status(webId)).lastDeliveryAt).toBeNull();
  });

  // AC 08-44
  it("returns to the normal interval once a day passes without a delivery", async () => {
    const { api, installationId, apiId } = await hosted();
    await send("pull_request-opened", { repoId: api.id, installationId });
    await world.advance(3_000, 1_000);
    expect(await gap(apiId)).toBe(10 * 60_000);
    await world.advance(25 * 3600_000, 30 * 60_000);
    expect(await gap(apiId)).toBe(5 * 60_000);
  });
});

describe("deletions polling can't see", () => {
  // AC 08-45
  it("stops tracking a deleted GitHub issue at once, without waiting for the 6 h check", async () => {
    const { api, installationId } = await hosted();
    const ticket = world.ticketOfGitHubIssue(2, api.id)!;
    expect(world.ticket(ticket.id).github!.tracking).toBe("TRACKED");
    world.github.deleteGitHubIssue(api, 2);
    const answer = await send("issues-deleted", {
      repoId: api.id,
      installationId,
      issue: 2,
    });
    expect(answer.status).toBe(200);
    expect(world.ticket(ticket.id).github).toMatchObject({
      tracking: "STOPPED",
      stoppedReason: "DELETED",
    });
    expect(world.ticketOfGitHubIssue(1, api.id)!.github!.tracking).toBe(
      "TRACKED",
    );
  });

  // AC 08-45
  it("re-points a GitHub issue GitHub says was transferred, and marks a deleted comment", async () => {
    const { api, web, installationId, apiId } = await hosted();
    const remote = world.github.addComment(api, 1, { body: "Soon gone" });
    await world.service.scheduler.runNow(apiId, true);
    await world.settle();
    const first = world.ticketOfGitHubIssue(1, api.id)!;
    expect(world.ticket(first.id).comments).toHaveLength(1);
    world.github.deleteComment(api, remote.id);
    await send("issue_comment-deleted", {
      repoId: api.id,
      installationId,
      issue: 1,
      commentId: remote.id,
    });
    expect(world.ticket(first.id).comments[0].deletedAt).not.toBeNull();

    const second = world.ticketOfGitHubIssue(2, api.id)!;
    const moved = world.github.transferGitHubIssue(api, 2, web);
    await send("issues-transferred", {
      repoId: api.id,
      installationId,
      issue: 2,
    });
    expect(world.ticket(second.id).github).toMatchObject({
      githubRepoId: web.id,
      number: moved.number,
      tracking: "TRACKED",
    });
  });

  it("renames the repository on the project when GitHub renames it", async () => {
    const { api, installationId, apiId } = await hosted();
    api.name = "api2";
    await send("repository-renamed", {
      repoId: api.id,
      installationId,
      owner: "acme",
      name: "api2",
    });
    const repository = world
      .projectView()
      .repositories.find((item) => item.id === apiId)!;
    expect(repository).toMatchObject({ owner: "acme", name: "api2" });
    expect(world.operations(world.projectId).map((op) => op.type)).toContain(
      "UPDATE_REPOSITORY",
    );
  });

  // AC 08-45
  it("takes the repository's name from GitHub's answer when the delivery's payload says otherwise", async () => {
    const { api, installationId, apiId } = await hosted();
    api.name = "api2";
    await send("repository-renamed", {
      repoId: api.id,
      installationId,
      owner: "mallory",
      name: "elsewhere",
    });
    const repository = world
      .projectView()
      .repositories.find((item) => item.id === apiId)!;
    expect(repository).toMatchObject({ owner: "acme", name: "api2" });
  });
});

describe("the team's app", () => {
  it("syncs on installation tokens, refreshes one before it expires, and signs with a JWT GitHub accepts", async () => {
    const { api, installationId } = await hosted();
    expect(mintedTokens(world.github)).toBe(1);
    const unauthorized = world.github
      .requests()
      .filter((request) => request.status === 401);
    expect(unauthorized).toEqual([]);
    expect(world.ticketOfGitHubIssue(1, api.id)).toBeDefined();

    await world.advance(56 * 60_000, 60_000);
    expect(mintedTokens(world.github)).toBe(2);
    expect(
      world.github.requests().filter((request) => request.status === 401),
    ).toEqual([]);
    const row = await world.service.sources.store.getSecret(
      installationRef(installationId),
    );
    expect(row?.access_token).toBeNull();
  });

  it("reads Reconnect needed once GitHub no longer knows the installation", async () => {
    const { installationId } = await hosted();
    world.github.installations.splice(0);
    await world.advance(70 * 60_000, 60_000);
    expect(
      await world.service.sources.store.getSecret(
        installationRef(installationId),
      ),
    ).toBeUndefined();
    const connections = (await world.service.status(WORKSPACE_ID)).connections;
    expect(connections[0].state).toBe("RECONNECT_NEEDED");
  });
});

describe("routes", () => {
  it("mints one installation token for repeated Settings loads of the installation list", async () => {
    await hosted();
    const list = () =>
      world.route("GET", "github/app/installations", ALICE, {
        query: { workspaceId: WORKSPACE_ID },
      });
    await list();
    const afterFirst = mintedTokens(world.github);
    await list();
    await list();
    expect(mintedTokens(world.github)).toBe(afterFirst);
  });

  // The installation list and the grant: a hosted Switchboard, an admin.
  it("lists the app's installations for an admin, and grants one", async () => {
    const { installationId } = await hosted();
    const admin = await world.route("GET", "github/app/installations", ALICE, {
      query: { workspaceId: WORKSPACE_ID },
    });
    expect(admin.body).toEqual([
      { installationId, accountLogin: "acme", repositoryCount: 2 },
    ]);
    const member = await world.route("GET", "github/app/installations", BOB, {
      query: { workspaceId: WORKSPACE_ID },
    });
    expect(member.status).toBe(403);
    expect(
      (
        await world.route("GET", "github/app/installations", null, {
          query: { workspaceId: WORKSPACE_ID },
        })
      ).status,
    ).toBe(401);

    const grant = await world.route("POST", "github/grants", ALICE, {
      body: { workspaceId: WORKSPACE_ID, installationId },
    });
    expect(grant.status).toBe(200);
    expect(grant.body).toMatchObject({ accountLogin: "acme" });
    expect(JSON.stringify(grant.body)).not.toMatch(/ghs_|BEGIN/);
    const refused = await world.route("POST", "github/grants", BOB, {
      body: { workspaceId: WORKSPACE_ID, installationId },
    });
    expect(refused.status).toBe(403);
    const unknown = await world.route("POST", "github/grants", ALICE, {
      body: { workspaceId: WORKSPACE_ID, installationId: installationId + 5 },
    });
    expect(unknown.status).toBe(404);
  });

  it("is hosted only: a desktop answers 404 to the installation and webhook routes", async () => {
    await hosted();
    process.env.TICKET_LANDIA_DESKTOP = "1";
    const query = { workspaceId: WORKSPACE_ID };
    for (const [method, path] of [
      ["GET", "github/app/installations"],
      ["GET", "github/webhooks"],
      ["POST", "github/webhooks/rotate"],
    ] as const)
      expect([
        path,
        (
          await world.route(method, path, ALICE, {
            query,
            body: { workspaceId: WORKSPACE_ID, key: APP_ENDPOINT },
          })
        ).status,
      ]).toEqual([path, 404]);
  });

  it("shows the app endpoint, rotates it, and keeps repository endpoints to their workspace", async () => {
    const { apiId } = await hosted();
    let version = 0;
    const made = new Map<string, string>();
    const url = (key: string) => {
      if (!made.has(key))
        made.set(key, `https://home.test/webhooks/${key}-${(version += 1)}`);
      return made.get(key)!;
    };
    world.service.webhooks = {
      endpointFor: async (key) => ({
        url: url(key),
        token: key,
        createdAt: "2026-03-02T10:00:00Z",
      }),
      revoke: async (key) => void made.delete(key),
      list: async () =>
        [...made].map(([key, link]) => ({
          key,
          url: link,
          token: key,
          createdAt: "2026-03-02T10:00:00Z",
        })),
    };
    const query = { workspaceId: WORKSPACE_ID };
    const first = (
      await world.route("GET", "github/webhooks", ALICE, { query })
    ).body as { key: string; url: string; lastDeliveryAt: string | null }[];
    expect(first).toEqual([
      {
        key: "app",
        url: "https://home.test/webhooks/app-1",
        lastDeliveryAt: null,
      },
    ]);

    const rotated = await world.route("POST", "github/webhooks/rotate", ALICE, {
      body: { workspaceId: WORKSPACE_ID, key: "app" },
    });
    expect(rotated.body).toMatchObject({ key: "app" });
    expect((rotated.body as { url: string }).url).not.toBe(first[0].url);

    await world.route("POST", "github/webhooks/rotate", ALICE, {
      body: { workspaceId: WORKSPACE_ID, key: repoEndpoint(apiId) },
    });
    const listed = (
      await world.route("GET", "github/webhooks", ALICE, { query })
    ).body as { key: string }[];
    expect(listed.map((row) => row.key)).toEqual(["app", repoEndpoint(apiId)]);

    for (const key of ["repo:someone-elses", "nope"]) {
      const answer = await world.route(
        "POST",
        "github/webhooks/rotate",
        ALICE,
        {
          body: { workspaceId: WORKSPACE_ID, key },
        },
      );
      expect([key, answer.status]).toEqual([key, 404]);
    }
    const member = await world.route("POST", "github/webhooks/rotate", BOB, {
      body: { workspaceId: WORKSPACE_ID, key: "app" },
    });
    expect(member.status).toBe(403);
  });
});
