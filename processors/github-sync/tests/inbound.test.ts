import { afterEach, describe, expect, it } from "vitest";
import { activityFor } from "../../../packages/activity/src/index.js";
import { Project } from "../../../document-models/project/index.js";
import { Ticket } from "../../../document-models/ticket/index.js";
import type { RepoState } from "../../../tests/harness/github/index.js";
import { merge } from "../merge.js";
import { mergeTicketOf, remoteOf, type GitHubIssueJson } from "../engine.js";
import {
  ALICE,
  BOB,
  WORKSPACE_ID,
  World,
} from "../../../tests/harness/github/world.js";

let world: World;

afterEach(async () => {
  await world?.close();
});

/** A bound repository with `count` open GitHub issues, imported. */
async function imported(
  count = 3,
): Promise<{ repo: RepoState; repositoryId: string }> {
  world = await World.start();
  await world.workspace();
  await world.project();
  await world.connectGhCli();
  const repo = world.github.addRepo({ owner: "acme", name: "api" });
  for (let i = 0; i < count; i++)
    world.github.addGitHubIssue(repo, {
      title: `Issue ${i + 1}`,
      body: `Body ${i + 1}`,
    });
  const repositoryId = await world.bind(repo);
  await world.settle();
  return { repo, repositoryId };
}

/** One minute of an app in use: the next run is due. */
async function poll(): Promise<void> {
  world.service.scheduler.noteActivity(WORKSPACE_ID);
  await world.advance(60_000);
}

const writes = () =>
  world.github.requests().filter((request) => request.method !== "GET");

describe("polling", () => {
  // AC 08-7
  it("sends only conditional requests while a repository is quiet", async () => {
    await imported();
    await poll();
    const from = world.github.log.length;
    for (let minute = 0; minute < 10; minute++) await poll();
    const quiet = world.github.log.slice(from);
    expect(quiet.length).toBeGreaterThanOrEqual(20);
    for (const request of quiet) {
      expect(request.headers["if-none-match"]).toBeTruthy();
      expect(request.status).toBe(304);
    }
  });

  // AC 08-9
  it("applies a title edited on GitHub after the next run, with an activity entry that names no GitHub user", async () => {
    const { repo } = await imported();
    world.github.editGitHubIssue(repo, 2, { title: "Renamed on GitHub" });
    const ticket = world.ticketOfGitHubIssue(2)!;
    await poll();
    expect(world.ticket(ticket.id).title).toBe("Renamed on GitHub");

    const operations = (
      world.docs.get(ticket.id)!.operations as Record<string, never[]>
    ).global as {
      action: { type: string; input: unknown };
      index: number;
      timestampUtcMs: string;
    }[];
    const apply = operations.at(-1)!;
    expect(apply.action.type).toBe("APPLY_REMOTE");
    const before = { ...fieldsOf(ticket), title: "Issue 2" };
    const entry = activityFor(
      {
        type: "APPLY_REMOTE",
        input: apply.action.input as never,
        signerAddress: null,
      },
      before,
      fieldsOf(world.ticket(ticket.id)),
    );
    expect(entry).toEqual({
      type: "apply_remote",
      family: "GITHUB",
      summary: { fields: ["title"] },
    });
    expect(world.github.requests({ path: /\/(events|timeline)$/ })).toEqual([]);
  });

  // AC 08-15
  it("merges an equal updated_at with a different title, skips one equal to base and an older one", async () => {
    const { repo, repositoryId } = await imported();
    const context = await world.service.repoContext(repositoryId);
    const ticket = world.ticketOfGitHubIssue(1)!;
    const githubIssue = world.github.githubIssueJson(
      repo,
      repo.issues[0],
    ) as unknown as GitHubIssueJson;

    const count = () => world.operations(ticket.id).length;
    const before = count();
    await world.service.engine.applyGitHubIssue(context, githubIssue);
    expect(count()).toBe(before);

    await world.service.engine.applyGitHubIssue(context, {
      ...githubIssue,
      title: "Stale",
      updated_at: new Date(
        Date.parse(githubIssue.updated_at) - 60_000,
      ).toISOString(),
    });
    expect(count()).toBe(before);
    expect(world.ticket(ticket.id).title).toBe("Issue 1");

    await world.service.engine.applyGitHubIssue(context, {
      ...githubIssue,
      title: "Same second",
    });
    expect(world.ticket(ticket.id).title).toBe("Same second");
    expect(world.ticket(ticket.id).github!.base.title).toBe("Same second");
  });

  // AC 08-16
  it("adds no operation for a version that changes no synced field, and doesn't merge it again", async () => {
    const { repo, repositoryId } = await imported();
    const ticket = world.ticketOfGitHubIssue(3)!;
    const before = world.operations(ticket.id).length;
    world.clock.advance(60_000);
    world.github.editGitHubIssue(repo, 3, { milestone: { title: "v2" } });
    await poll();
    await poll();
    expect(world.operations(ticket.id).length).toBe(before);
    const seen = await world.service.tables.seen(WORKSPACE_ID, repo.id, 3);
    expect(seen).toBe(new Date(repo.issues[2].updated_at).toISOString());
    const context = await world.service.repoContext(repositoryId);
    const outcome = merge(
      mergeTicketOf(world.ticket(ticket.id)),
      remoteOf(world.github.githubIssueJson(repo, repo.issues[2]) as never),
      {
        mode: "TWO_WAY",
        labels: world.projectView().labels,
        statuses: world.projectView().statuses,
        members: [],
        body: await world.service.engine.bodyContext(context.workspace),
        seenUpdatedAt: seen,
      },
    );
    expect(outcome).toEqual({ kind: "skip" });
  });

  // AC 08-18
  it("caps a merged assignee set at ten and keeps the local assignees without a GitHub login", async () => {
    const { repo } = await imported(1);
    const ticket = world.ticketOfGitHubIssue(1)!;
    await world.as(ALICE, ticket.id, [
      Ticket.actions.addAssignee({ address: ALICE, at: world.clock.iso() }),
      Ticket.actions.addAssignee({ address: BOB, at: world.clock.iso() }),
    ]);
    world.github.editGitHubIssue(repo, 1, {
      assignees: Array.from({ length: 10 }, (_, i) => `dev${i}`),
    });
    await poll();
    const after = world.ticket(ticket.id);
    expect(after.assignees).toHaveLength(10);
    expect(after.assignees.map((a) => a.address)).toEqual(
      expect.arrayContaining([ALICE, BOB]),
    );
    const last = (
      world.docs.get(ticket.id)!.operations as Record<
        string,
        { action: { type: string }; error?: string }[]
      >
    ).global.at(-1)!;
    expect(last.action.type).toBe("APPLY_REMOTE");
    expect(last.error).toBeFalsy();
    expect(after.github!.base.assignees).toHaveLength(10);
  });
});

describe("crashes", () => {
  // AC 08-23
  it("leaves no duplicate ticket or comment after a kill in the middle of an inbound run", async () => {
    const { repo } = await imported(2);
    for (let i = 0; i < 4; i++) {
      const githubIssue = world.github.addGitHubIssue(repo, {
        title: `New ${i}`,
      });
      world.github.addComment(repo, githubIssue.number, {
        body: `First on ${i}`,
      });
      world.github.addComment(repo, githubIssue.number, {
        body: `Second on ${i}`,
      });
    }
    world.github.addComment(repo, 1, { body: "On an old issue" });
    let executes = 0;
    world.crashOn = (step) => step === "execute" && ++executes === 6;
    await poll().catch(() => undefined);
    world.crashOn = null;
    await world.open();
    await poll();
    await poll();
    const tickets = world.tickets();
    expect(tickets).toHaveLength(6);
    expect(new Set(tickets.map((t) => t.github!.number)).size).toBe(6);
    for (const ticket of tickets) {
      const ids = ticket.comments.map((c) => c.github?.commentId);
      expect(new Set(ids).size).toBe(ids.length);
    }
    expect(world.ticketOfGitHubIssue(1)!.comments.map((c) => c.body)).toEqual([
      "On an old issue",
    ]);
    expect(tickets.flatMap((t) => t.comments)).toHaveLength(9);
  });
});

describe("missing, deleted and transferred GitHub issues", () => {
  // AC 08-30
  it("stops tracking a deleted GitHub issue within 6 hours", async () => {
    const { repo } = await imported(2);
    world.github.deleteGitHubIssue(repo, 2);
    await world.advance(6 * 3600_000, 60_000);
    const ticket = world.ticketOfGitHubIssue(2)!;
    expect(ticket.github!.tracking).toBe("STOPPED");
    expect(ticket.github!.stoppedReason).toBe("DELETED");
  });

  // AC 08-30
  it("re-points a GitHub issue transferred within the project and keeps its base and content", async () => {
    const { repo, repositoryId } = await imported(2);
    const web = world.github.addRepo({ owner: "acme", name: "web" });
    const webId = await world.bind(web);
    await world.settle();
    const ticket = world.ticketOfGitHubIssue(2, repo.id)!;
    const moved = world.github.transferGitHubIssue(repo, 2, web);
    await world.service.scheduler.runNow(repositoryId, true);
    await world.settle();
    const after = world.ticket(ticket.id);
    expect(after.github).toMatchObject({
      repositoryId: webId,
      githubRepoId: web.id,
      owner: "acme",
      name: "web",
      number: moved.number,
      tracking: "TRACKED",
      base: ticket.github!.base,
    });
    expect(after.title).toBe(ticket.title);
    expect(after.description).toBe(ticket.description);
    expect(world.operations(ticket.id).map((op) => op.type)).toContain(
      "REPOINT_GITHUB_ISSUE",
    );
    await poll();
    expect(
      world.tickets().filter((t) => t.github?.tracking === "TRACKED"),
    ).toHaveLength(2);
  });

  // AC 08-30
  it("stops tracking a GitHub issue transferred to an unbound repository and links the new GitHub issue", async () => {
    const { repo, repositoryId } = await imported(1);
    const other = world.github.addRepo({ owner: "acme", name: "elsewhere" });
    const moved = world.github.transferGitHubIssue(repo, 1, other);
    await world.service.scheduler.runNow(repositoryId, true);
    await world.settle();
    const ticket = world.ticketOfGitHubIssue(1, repo.id)!;
    expect(ticket.github!.stoppedReason).toBe("TRANSFERRED");
    const links = (
      world.docs.get(ticket.id)!.state.global as {
        links: { kind: string; url: string }[];
      }
    ).links;
    expect(links).toEqual([
      expect.objectContaining({
        kind: "GITHUB_ISSUE",
        url: `https://github.com/acme/elsewhere/issues/${moved.number}`,
      }),
    ]);
  });
});

describe("rate limits", () => {
  // AC 08-31
  it("pauses polling under 1,000 remaining requests until the reset, while interactive requests still go", async () => {
    const { repo, repositoryId } = await imported(1);
    world.github.rate.remaining = 950;
    world.github.rate.reset = Math.floor(world.clock.nowMs() / 1000) + 1800;
    world.github.editGitHubIssue(repo, 1, { title: "Seen before the pause" });
    await poll();
    expect(world.ticketOfGitHubIssue(1)!.title).toBe("Seen before the pause");
    world.github.editGitHubIssue(repo, 1, {
      title: "Changed during the pause",
    });
    const from = world.github.log.length;
    for (let minute = 0; minute < 10; minute++) await poll();
    expect(world.github.log.length).toBe(from);
    expect(world.ticketOfGitHubIssue(1)!.title).toBe("Seen before the pause");

    const client = (await world.service.repoContext(repositoryId)).client;
    const interactive = await client.get("/user", undefined, {
      budget: "interactive",
    });
    expect(interactive.status).toBe(200);

    world.github.rate.remaining = 5000;
    await world.advance(30 * 60_000, 60_000);
    expect(world.ticketOfGitHubIssue(1)!.title).toBe(
      "Changed during the pause",
    );
  });
});

describe("stop tracking and repository removal", () => {
  // AC 08-33
  it("leaves the GitHub issue alone after Stop tracking and never imports it again", async () => {
    const { repo } = await imported(2);
    const ticket = world.ticketOfGitHubIssue(1)!;
    await world.as(ALICE, ticket.id, [
      Ticket.actions.stopTracking({ reason: "USER", at: world.clock.iso() }),
    ]);
    world.github.editGitHubIssue(repo, 1, { title: "Edited after the stop" });
    world.github.addComment(repo, 1, { body: "After the stop" });
    await poll();
    await world.service.scheduler.runNow(
      (await world.service.tables.bindings())[0].repositoryId,
      true,
    );
    await world.settle();
    expect(world.tickets()).toHaveLength(2);
    expect(world.ticket(ticket.id).title).toBe("Issue 1");
    expect(world.ticket(ticket.id).comments).toEqual([]);
    expect(writes()).toEqual([]);
  });

  // AC 08-34
  it("stops a removed repository's tickets, and a new binding resumes them without a second import", async () => {
    const { repo, repositoryId } = await imported(3);
    await world.as(ALICE, world.projectId, [
      Project.actions.removeRepository({
        id: repositoryId,
        at: world.clock.iso(),
      }),
    ]);
    for (const ticket of world.tickets()) {
      expect(ticket.github!.tracking).toBe("STOPPED");
      expect(ticket.github!.stoppedReason).toBe("REPOSITORY_REMOVED");
    }
    expect(writes()).toEqual([]);

    const again = await world.bind(repo);
    await world.settle();
    expect(world.tickets()).toHaveLength(3);
    const preview = await world.service.preview({
      workspaceId: WORKSPACE_ID,
      projectId: world.projectId,
      connection: world.workspaceView().githubConnections[0],
      githubRepoId: repo.id,
    });
    expect(preview.resumable).toBe(3);
    expect(await world.service.resumeTracking(again)).toBe(3);
    await world.settle();
    for (const ticket of world.tickets())
      expect(ticket.github).toMatchObject({
        repositoryId: again,
        tracking: "TRACKED",
      });
    await poll();
    expect(world.tickets()).toHaveLength(3);
    expect(writes()).toEqual([]);
  });
});

function fieldsOf(ticket: ReturnType<World["ticket"]>) {
  const state = ticket as unknown as Record<string, unknown>;
  return {
    projectId: ticket.projectId,
    number: null,
    title: ticket.title,
    statusId: ticket.statusId,
    priority: String(state.priority),
    estimate: null,
    startDate: null,
    dueDate: null,
    cycleId: null,
    initiativeId: null,
    parentId: null,
    descriptionRevision: state.descriptionRevision as number,
    labelIds: ticket.labelIds,
    assignees: ticket.assignees,
  };
}

describe("the daily comment check", () => {
  // AC 05-14
  it("finds a comment deleted on GitHub within a day, with conditional re-lists", async () => {
    const { repo } = await imported(2);
    const remote = world.github.addComment(repo, 1, { body: "Soon gone" });
    await poll();
    const ticket = world.ticketOfGitHubIssue(1)!;
    expect(world.ticket(ticket.id).comments).toHaveLength(1);
    world.github.deleteComment(repo, remote.id);
    for (let hour = 0; hour < 25; hour++) {
      world.clock.advance(60 * 60_000);
      await poll();
    }
    expect(world.ticket(ticket.id).comments[0].deletedAt).not.toBeNull();
    const relists = world.github.requests({
      method: "GET",
      path: /\/issues\/\d+\/comments$/,
    });
    expect(relists.length).toBeGreaterThan(0);
  });
});
