import { afterEach, describe, expect, it } from "vitest";
import { sql } from "kysely";
import { Project } from "../../../document-models/project/index.js";
import { Workspace } from "../../../document-models/workspace/index.js";
import {
  addGitHubConnection,
  assertSecretRefAllowed,
  removeGitHubConnection,
} from "../connections.js";
import { decryptToken } from "../crypto.js";
import { GitHubError } from "../errors.js";
import { GITHUB_SYNC_TABLES, up } from "../migrations.js";
import {
  ALICE,
  BOB,
  BOT,
  BOT_KEY,
  WORKSPACE_ID,
  World,
} from "../../../tests/harness/github/world.js";

let world: World;

afterEach(async () => {
  await world?.close();
});

const dispatch = (workspaceId: string, actions: never[]) =>
  world.apply(workspaceId, actions, BOT, BOT_KEY).then(() => undefined);

/** An `APP_USER` secret whose access token expired a minute ago. */
async function expiredAppUser(login: string, ref = `app-user-${login}`) {
  const { user } = world.github.user(login);
  const pair = world.github.issuePair(user);
  await world.service.sources.store.putSecret({
    secretRef: ref,
    ownerAddress: ALICE,
    host: "github.com",
    kind: "APP_USER",
    accountLogin: login,
    githubUserId: user.id,
    accessToken: pair.access_token,
    accessTokenExpiresAt: new Date(world.clock.nowMs() - 60_000),
    refreshToken: pair.refresh_token,
    refreshTokenExpiresAt: new Date(world.clock.nowMs() + 86_400_000),
  });
  return { ref, pair };
}

async function connection(
  id: string,
  secretRef: string,
  login: string,
  kind = "APP_USER",
) {
  await world.apply(
    WORKSPACE_ID,
    [
      Workspace.actions.addGithubConnection({
        connection: {
          id,
          host: "github.com",
          kind: kind as never,
          accountLogin: login,
          ownerAddress: ALICE,
          secretRef,
          createdAt: world.clock.iso(),
        },
        at: world.clock.iso(),
      }),
    ],
    BOT,
    BOT_KEY,
  );
}

describe("token refresh", () => {
  // AC 08-2
  it("refreshes an expired token once for ten concurrent requests, without a client secret, and stores the new pair", async () => {
    world = await World.start();
    const { ref, pair } = await expiredAppUser("alice-gh");
    const client = await world.service.sources.client(ref);
    const answers = await Promise.all(
      Array.from({ length: 10 }, () => client.get<{ login: string }>("/user")),
    );
    expect(answers.map((answer) => answer.status)).toEqual(Array(10).fill(200));
    expect(world.github.refreshCount()).toBe(1);
    const refresh = world.github.log.find(
      (entry) =>
        (entry.body as { grant_type?: string })?.grant_type === "refresh_token",
    )!;
    expect(Object.keys(refresh.body as object).sort()).toEqual([
      "client_id",
      "grant_type",
      "refresh_token",
    ]);
    const stored = (await world.service.sources.store.getSecret(ref))!;
    const access = decryptToken(stored.access_token!);
    const refreshToken = decryptToken(stored.refresh_token!);
    expect(access).not.toBe(pair.access_token);
    expect(refreshToken).not.toBe(pair.refresh_token);
    expect(world.github.tokens.has(access)).toBe(true);
    expect(stored.access_token_expires_at!.getTime()).toBeGreaterThan(
      world.clock.nowMs(),
    );
  });

  // AC 08-3
  it("marks a connection whose refresh token GitHub rejects Reconnect needed, pausing its repositories only", async () => {
    world = await World.start();
    await world.workspace();
    await world.project();
    await world.connectGhCli("bob-gh", "connection-cli");
    const { ref } = await expiredAppUser("alice-gh");
    await connection("connection-app", ref, "alice-gh");
    const api = world.github.addRepo({ owner: "acme", name: "api" });
    const web = world.github.addRepo({ owner: "acme", name: "web" });
    world.github.addGitHubIssue(api, { title: "On api" });
    world.github.addGitHubIssue(web, { title: "On web" });
    world.github.refreshError = "bad_refresh_token";
    const apiId = await world.bind(api, { connectionId: "connection-app" });
    await world.bind(web, { connectionId: "connection-cli" });
    await world.settle();

    expect(await world.service.sources.store.getSecret(ref)).toBeUndefined();
    const app = world
      .workspaceView()
      .githubConnections.find((c) => c.id === "connection-app")!;
    expect((await world.service.connectionState(app)).state).toBe(
      "RECONNECT_NEEDED",
    );
    expect(world.projectView().syncStatus).toEqual([
      expect.objectContaining({
        repositoryId: apiId,
        lastError: "Reconnect needed",
      }),
    ]);
    expect(world.ticketOfGitHubIssue(1, web.id)?.title).toBe("On web");
    expect(world.ticketOfGitHubIssue(1, api.id)).toBeUndefined();

    world.github.editGitHubIssue(web, 1, { title: "Web keeps syncing" });
    const from = world.github.log.length;
    world.service.scheduler.noteActivity(WORKSPACE_ID);
    await world.advance(60_000);
    expect(world.ticketOfGitHubIssue(1, web.id)!.title).toBe(
      "Web keeps syncing",
    );
    expect(
      world.github.log
        .slice(from)
        .every((entry) => entry.path.includes("/acme/web")),
    ).toBe(true);
  });
});

describe("connections", () => {
  // AC 08-5
  it("removes a connection a repository uses; the repository pauses with its pushes kept and syncs again on another connection", async () => {
    world = await World.start();
    await world.workspace();
    await world.project();
    await world.connectGhCli("alice-gh", "connection-1");
    const repo = world.github.addRepo({ owner: "acme", name: "api" });
    world.github.addGitHubIssue(repo, { title: "One" });
    const repositoryId = await world.bind(repo);
    await world.settle();
    const ticketId = world.ticketOfGitHubIssue(1)!.id;
    await world.service.tables.db
      .insertInto("push_queue")
      .values({
        ticket_id: ticketId,
        comment_id: "",
        due_at: world.clock.now(),
        queued_at: world.clock.now(),
        held_fields: "[]",
        rejected: "[]",
        error: null,
        attempt_at: null,
        attempts: 0,
      })
      .execute();

    await expect(
      removeGitHubConnection(world.service, dispatch as never, {
        caller: BOB,
        role: "MEMBER",
        workspaceId: WORKSPACE_ID,
        id: "connection-1",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(
      await removeGitHubConnection(world.service, dispatch as never, {
        caller: ALICE,
        role: "ADMIN",
        workspaceId: WORKSPACE_ID,
        id: "connection-1",
      }),
    ).toBe(true);
    world.github.editGitHubIssue(repo, 1, { title: "Changed while paused" });
    const from = world.github.log.length;
    world.service.scheduler.noteActivity(WORKSPACE_ID);
    await world.advance(10 * 60_000, 60_000);
    expect(world.github.log.length).toBe(from);
    expect(world.projectView().syncStatus).toEqual([
      expect.objectContaining({
        repositoryId,
        lastError: "Needs a connection",
      }),
    ]);
    expect(
      (await world.service.status(WORKSPACE_ID)).repositories[0].error,
    ).toBe("Needs a connection");
    expect(
      await world.service.tables.db
        .selectFrom("push_queue")
        .select("ticket_id")
        .execute(),
    ).toEqual([{ ticket_id: ticketId }]);
    expect(world.ticket(ticketId).title).toBe("One");

    await world.connectGhCli("bob-gh", "connection-2");
    await world.as(ALICE, world.projectId, [
      Project.actions.updateRepository({
        id: repositoryId,
        connectionId: "connection-2",
        at: world.clock.iso(),
      }),
    ]);
    await world.settle();
    expect(world.ticket(ticketId).title).toBe("Changed while paused");
    expect(world.projectView().syncStatus[0].lastError).toBeNull();
  });

  // AC 14-14
  it("refuses a link-local host and an env: reference outside the allowlist with typed errors", async () => {
    world = await World.start();
    await world.workspace();
    await expect(
      assertSecretRefAllowed(
        "paste",
        "169.254.169.254",
        world.github.resolveHost,
      ),
    ).rejects.toMatchObject({ code: "HOST_NOT_ALLOWED" });
    process.env.TICKET_LANDIA_DESKTOP = "1";
    try {
      await expect(
        assertSecretRefAllowed(
          "env:TICKET_LANDIA_GITHUB_PRIVATE_KEY",
          "github.com",
          world.github.resolveHost,
        ),
      ).rejects.toMatchObject({ code: "ENV_NOT_ALLOWED" });
      await expect(
        assertSecretRefAllowed(
          "env:GH_TOKEN",
          "github.com",
          world.github.resolveHost,
        ),
      ).resolves.toBeUndefined();
    } finally {
      delete process.env.TICKET_LANDIA_DESKTOP;
    }
    const store = world.service.sources.store;
    await expect(
      store.createGrant({
        callerAddress: ALICE,
        secretRef: "x",
        host: "169.254.169.254",
        kind: "PERSONAL_TOKEN",
        accountLogin: "x",
        githubUserId: null,
      }),
    ).rejects.toBeInstanceOf(GitHubError);
    // A grant row that names a refused reference never becomes a connection.
    for (const [secretRef, host, code] of [
      ["env:TICKET_LANDIA_GITHUB_PRIVATE_KEY", "github.com", "ENV_NOT_ALLOWED"],
      ["anything", "169.254.169.254", "HOST_NOT_ALLOWED"],
    ]) {
      const grantId = `grant-${code}`;
      await store.db
        .insertInto("github_grants")
        .values({
          grant_id: grantId,
          caller_address: ALICE,
          secret_ref: secretRef,
          host,
          kind: "PERSONAL_TOKEN",
          account_login: "x",
          github_user_id: null,
          expires_at: new Date(world.clock.nowMs() + 60_000),
          spent_at: null,
        })
        .execute();
      await expect(
        addGitHubConnection(world.service, dispatch as never, {
          caller: ALICE,
          role: "ADMIN",
          workspaceId: WORKSPACE_ID,
          id: `c-${code}`,
          grantId,
        }),
      ).rejects.toMatchObject({ code });
    }
    expect(world.workspaceView().githubConnections).toEqual([]);
  });
});

describe("recovery", () => {
  // AC 03-5
  it("rebuilds the same GitHub issue links and comment links after the private tables are dropped", async () => {
    world = await World.start();
    await world.workspace();
    await world.project();
    await world.connectGhCli();
    const repo = world.github.addRepo({ owner: "acme", name: "api" });
    for (let i = 0; i < 3; i++) {
      const githubIssue = world.github.addGitHubIssue(repo, {
        title: `Issue ${i}`,
      });
      world.github.addComment(repo, githubIssue.number, {
        body: `Comment ${i}`,
      });
    }
    await world.bind(repo);
    await world.settle();
    const ticketId = world.ticketOfGitHubIssue(2)!.id;
    const { Ticket } = await import("../../../document-models/ticket/index.js");
    await world.as(ALICE, ticketId, [
      Ticket.actions.stopTracking({ reason: "USER", at: world.clock.iso() }),
    ]);

    const db = world.service.tables.db;
    const snapshot = async () => ({
      links: await db
        .selectFrom("github_issue_links")
        .selectAll()
        .orderBy("number")
        .execute(),
      comments: await db
        .selectFrom("comment_map")
        .selectAll()
        .orderBy("github_comment_id")
        .execute(),
    });
    const before = await snapshot();
    expect(before.links).toHaveLength(3);
    expect(before.comments).toHaveLength(3);
    const kept = new Set([
      "github_secrets",
      "github_grants",
      "attachment_links",
    ]);
    for (const table of GITHUB_SYNC_TABLES)
      if (!kept.has(table))
        await sql`drop table ${sql.table(table)}`.execute(db);
    await up(world.db);
    await world.open();
    const counts = await world.service.recover();
    expect(counts).toEqual({ bindings: 1, links: 3, comments: 3 });
    expect(await snapshot()).toEqual(before);
  });
});
