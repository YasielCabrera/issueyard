import { afterEach, describe, expect, it } from "vitest";
import { Project } from "../../../document-models/project/index.js";
import { Ticket } from "../../../document-models/ticket/index.js";
import type { RepoState } from "../../../tests/harness/github/index.js";
import {
  ALICE,
  WORKSPACE_ID,
  World,
} from "../../../tests/harness/github/world.js";

let world: World;

afterEach(async () => {
  await world?.close();
});

/** A bound repository with `count` open GitHub issues, imported. */
async function imported(
  options: { count?: number; syncMode?: "IMPORT" | "TWO_WAY" } = {},
): Promise<{ repo: RepoState; repositoryId: string }> {
  world = await World.start();
  await world.workspace();
  await world.project();
  await world.connectGhCli();
  const repo = world.github.addRepo({ owner: "acme", name: "api" });
  for (let i = 0; i < (options.count ?? 2); i++)
    world.github.addGitHubIssue(repo, {
      title: `Issue ${i + 1}`,
      body: `Body ${i + 1}`,
    });
  const repositoryId = await world.bind(repo, { syncMode: options.syncMode });
  await world.settle();
  return { repo, repositoryId };
}

/** One minute of an app in use: the next poll is due. */
async function poll(): Promise<void> {
  world.service.scheduler.noteActivity(WORKSPACE_ID);
  await world.advance(60_000);
}

const at = () => world.clock.iso();
const patches = (number = 1) =>
  world.github.requests({
    method: "PATCH",
    path: new RegExp(`/issues/${number}$`),
  });

async function setStatus(ticketId: string, statusId: string) {
  await world.as(ALICE, ticketId, [
    Ticket.actions.setStatus({ statusId, sortKey: "a0", at: at() }),
  ]);
}

describe("field pushes", () => {
  // AC 08-11
  it("pushes a local title edit within 15 s after the last keystroke stops", async () => {
    const { repo } = await imported();
    const ticket = world.ticketOfGitHubIssue(1)!;
    for (const title of ["F", "Fi", "Fix", "Fix login"]) {
      await world.as(ALICE, ticket.id, [
        Ticket.actions.setTitle({ title, at: at() }),
      ]);
      await world.advance(1_000, 1_000);
    }
    const stopped = world.clock.nowMs();
    while (repo.issues[0].title !== "Fix login") {
      expect(world.clock.nowMs() - stopped).toBeLessThanOrEqual(15_000);
      await world.advance(1_000, 1_000);
    }
    expect(patches()).toHaveLength(1);
    expect(patches()[0].body).toEqual({ title: "Fix login" });
    const github = world.ticket(ticket.id).github!;
    expect(github.base.title).toBe("Fix login");
    expect(github.remoteUpdatedAt).toBe(repo.issues[0].updated_at);
  });

  // AC 08-20
  it("sends nothing to GitHub for moves between Backlog, Todo and In Progress", async () => {
    await imported();
    const ticket = world.ticketOfGitHubIssue(1)!;
    const from = world.github.log.length;
    for (const status of [
      "status-todo",
      "status-in-progress",
      "status-backlog",
    ])
      await setStatus(ticket.id, status);
    await world.advance(30_000, 1_000);
    expect(
      world.github.log
        .slice(from)
        .filter((request) => /\/issues\/1$/.test(request.path)),
    ).toEqual([]);
  });

  // AC 08-19
  it("closes with the reason of the status and moves a ticket reopened on GitHub to the default UNSTARTED status", async () => {
    const { repo } = await imported({ count: 3 });
    await world.as(ALICE, world.projectId, [
      Project.actions.addStatus({
        id: "status-duplicate",
        name: "Duplicate",
        category: "CANCELED",
        color: "#999999",
        at: at(),
      }),
      Project.actions.updateStatus({
        id: "status-duplicate",
        closeReason: "DUPLICATE",
        at: at(),
      }),
    ]);
    const cases = [
      [1, "status-done", "completed"],
      [2, "status-canceled", "not_planned"],
      [3, "status-duplicate", "duplicate"],
    ] as const;
    for (const [number, status] of cases)
      await setStatus(world.ticketOfGitHubIssue(number)!.id, status);
    await world.advance(5_000, 1_000);
    for (const [number, , reason] of cases) {
      const githubIssue = repo.issues.find((item) => item.number === number)!;
      expect(githubIssue.state).toBe("closed");
      expect(githubIssue.state_reason).toBe(reason);
      expect(world.ticketOfGitHubIssue(number)!.github!.base.state).toBe(
        "CLOSED",
      );
    }

    world.clock.advance(60_000);
    world.github.editGitHubIssue(repo, 1, { state: "open" });
    await poll();
    expect(world.ticketOfGitHubIssue(1)!.statusId).toBe("status-todo");
    expect(patches(1)).toHaveLength(1);
  });

  // AC 08-17
  it("merges a label added on each side between polls, creating the missing label on GitHub with its color", async () => {
    const { repo } = await imported();
    await world.as(ALICE, world.projectId, [
      Project.actions.createLabel({
        id: "label-a",
        name: "A",
        color: "#123456",
        at: at(),
      }),
    ]);
    const ticket = world.ticketOfGitHubIssue(1)!;
    world.clock.advance(1_000);
    world.github.editGitHubIssue(repo, 1, { labels: ["B"] });
    await world.as(ALICE, ticket.id, [
      Ticket.actions.addLabel({ labelId: "label-a", at: at() }),
    ]);
    await world.advance(15_000, 1_000);
    await poll();

    const names = (ids: string[]) =>
      ids.map(
        (id) =>
          world.projectView().labels.find((label) => label.id === id)!.name,
      );
    expect(names(world.ticket(ticket.id).labelIds).sort()).toEqual(["A", "B"]);
    expect(repo.issues[0].labels.map((label) => label.name).sort()).toEqual([
      "A",
      "B",
    ]);
    expect(repo.labels.find((label) => label.name === "A")!.color).toBe(
      "123456",
    );
    expect(world.ticket(ticket.id).github!.conflict).toBeNull();
    expect(
      world.github.requests({ method: "POST", path: /\/labels$/ }),
    ).toHaveLength(1);
  });

  // AC 08-24
  it("sends no PATCH for a ticket after an inbound change", async () => {
    const { repo } = await imported();
    world.github.editGitHubIssue(repo, 1, {
      title: "From GitHub",
      body: "New body",
      labels: ["bug"],
      state: "closed",
    });
    await poll();
    expect(world.ticketOfGitHubIssue(1)!.title).toBe("From GitHub");
    await world.advance(5 * 60_000, 5_000);
    expect(patches(1)).toEqual([]);
    expect(
      await world.service.tables.db
        .selectFrom("push_queue")
        .selectAll()
        .execute(),
    ).toEqual([]);
  });

  // AC 08-14
  it("merges a description GitHub changed between the pre-read and the PATCH without a second PATCH", async () => {
    const { repo } = await imported();
    const ticket = world.ticketOfGitHubIssue(1)!;
    const githubIssue = repo.issues[0];
    let first = true;
    world.github.on("PATCH", /\/issues\/1$/, (request) => {
      if (first) {
        first = false;
        world.clock.advance(1_000);
        world.github.editGitHubIssue(repo, 1, { body: "Edited on GitHub" });
      }
      const patch = request.body as { title?: string };
      world.github.editGitHubIssue(repo, 1, { title: patch.title });
      return {
        status: 200,
        body: world.github.githubIssueJson(repo, githubIssue),
      };
    });
    await world.as(ALICE, ticket.id, [
      Ticket.actions.setTitle({ title: "Pushed title", at: at() }),
    ]);
    const before = world.ticket(ticket.id).github!.remoteUpdatedAt;
    await world.advance(15_000, 1_000);

    expect(githubIssue.title).toBe("Pushed title");
    const after = world.ticket(ticket.id);
    expect(after.description).toBe("Edited on GitHub");
    expect(patches()).toHaveLength(1);
    expect(after.github!.remoteUpdatedAt).toBe(githubIssue.updated_at);
    expect(after.github!.remoteUpdatedAt).not.toBe(before);

    const operations = (
      world.docs.get(ticket.id)!.operations as Record<
        string,
        { action: { type: string; input: { remoteUpdatedAt?: string } } }[]
      >
    ).global;
    const apply = operations.findLastIndex(
      (op) => op.action.type === "APPLY_REMOTE",
    );
    const marked = operations.findLastIndex(
      (op) => op.action.type === "MARK_PUSHED",
    );
    expect(apply).toBeGreaterThan(-1);
    expect(marked).toBeGreaterThan(apply);
    expect(operations[apply].action.input.remoteUpdatedAt).toBe(
      githubIssue.updated_at,
    );
  });

  // AC 08-31
  it("keeps pushing a local title edit while polling pauses under the background budget", async () => {
    const { repo } = await imported();
    world.github.rate.remaining = 900;
    await poll();
    const from = world.github.log.length;
    const ticket = world.ticketOfGitHubIssue(1)!;
    world.github.editGitHubIssue(repo, 2, { title: "Unseen while paused" });
    await world.as(ALICE, ticket.id, [
      Ticket.actions.setTitle({ title: "Pushed while paused", at: at() }),
    ]);
    await world.advance(60_000, 5_000);
    expect(repo.issues[0].title).toBe("Pushed while paused");
    expect(world.ticketOfGitHubIssue(2)!.title).toBe("Issue 2");
    expect(
      world.github.log
        .slice(from)
        .filter(
          (request) =>
            request.method === "GET" && request.path.endsWith("/issues"),
        ),
    ).toEqual([]);
  });

  // AC 08-32
  it("sends only GET requests in IMPORT mode, whatever changes locally", async () => {
    await imported({ syncMode: "IMPORT" });
    const ticket = world.ticketOfGitHubIssue(1)!;
    await world.as(ALICE, world.projectId, [
      Project.actions.createLabel({
        id: "label-a",
        name: "A",
        color: "#123456",
        at: at(),
      }),
    ]);
    await world.as(ALICE, ticket.id, [
      Ticket.actions.addLabel({ labelId: "label-a", at: at() }),
      Ticket.actions.setStatus({
        statusId: "status-done",
        sortKey: "a0",
        at: at(),
      }),
      Ticket.actions.addComment({
        id: "comment-1",
        body: "Local only",
        internal: false,
        at: at(),
      }),
    ]);
    await world.advance(2 * 60_000, 5_000);
    expect(
      world.github.requests().filter((request) => request.method !== "GET"),
    ).toEqual([]);
    expect(world.ticket(ticket.id).labelIds).toContain("label-a");
  });
});

describe("guards", () => {
  // AC 08-13
  it("keeps a local title edit that lands between the merge's read and APPLY_REMOTE, and raises the conflict in the same run", async () => {
    const { repo } = await imported();
    const ticket = world.ticketOfGitHubIssue(1)!;
    const before = world.ticket(ticket.id).github!;
    world.github.editGitHubIssue(repo, 1, {
      title: "GitHub title",
      labels: ["bug"],
    });
    const ports = world.service.engine.ports;
    const execute = ports.execute.bind(ports);
    let raced = false;
    ports.execute = async (id, actions) => {
      if (
        !raced &&
        id === ticket.id &&
        actions.some((action) => action.type === "APPLY_REMOTE")
      ) {
        raced = true;
        await world.as(ALICE, ticket.id, [
          Ticket.actions.setTitle({ title: "Local title", at: at() }),
        ]);
      }
      return execute(id, actions);
    };
    await poll();
    ports.execute = execute;

    const after = world.ticket(ticket.id);
    expect(raced).toBe(true);
    expect(after.title).toBe("Local title");
    expect(after.github!.base.title).toBe(before.base.title);
    expect(after.github!.remoteUpdatedAt).toBe(before.remoteUpdatedAt);
    const bug = world.projectView().labels.find((l) => l.name === "bug")!;
    expect(after.labelIds).toContain(bug.id);
    expect(after.github!.conflict?.fields).toEqual(["title"]);
    expect(
      (JSON.parse(after.github!.conflict!.remote) as { title: string }).title,
    ).toBe("GitHub title");
  });
});
