import { afterEach, describe, expect, it } from "vitest";
import { World } from "../../../tests/harness/github/world.js";

let world: World;

afterEach(async () => {
  await world?.close();
});

describe("initial import", () => {
  // AC 08-6
  it("creates a ticket per open GitHub issue and per GitHub issue closed since the date, none for PRs, numbered in creation order", async () => {
    world = await World.start();
    await world.workspace();
    await world.project();
    await world.connectGhCli();
    const repo = world.github.addRepo({ owner: "acme", name: "api" });
    const day = 86_400_000;
    const start = Date.parse("2026-01-01T00:00:00Z");
    const closedSince = Date.parse("2026-02-01T00:00:00Z");
    // Closed before the date: not imported.
    for (let i = 0; i < 3; i++)
      world.github.addGitHubIssue(repo, {
        title: `Old ${i}`,
        state: "closed",
        state_reason: "completed",
        at: start - (10 - i) * day,
        closed_at: new Date(start).toISOString(),
      });
    const expected: number[] = [];
    for (let k = 0; k < 40; k++) {
      if (k % 8 === 4)
        world.github.addPull(repo, { title: `PR ${k}`, head: `feature-${k}` });
      const closed = k % 4 === 2;
      const githubIssue = world.github.addGitHubIssue(repo, {
        title: `Issue ${k}`,
        labels: k % 2 ? ["bug"] : [],
        at: start + k * day,
        ...(closed
          ? {
              state: "closed" as const,
              state_reason: k % 8 === 2 ? "not_planned" : "completed",
              closed_at: new Date(closedSince + k * 1000).toISOString(),
            }
          : {}),
      });
      expected.push(githubIssue.number);
    }
    expect(
      repo.issues.filter(
        (githubIssue) =>
          githubIssue.state === "closed" &&
          githubIssue.title.startsWith("Issue"),
      ),
    ).toHaveLength(10);
    expect(
      repo.issues.filter(
        (githubIssue) => githubIssue.state === "open" && !githubIssue.pull,
      ),
    ).toHaveLength(30);
    expect(repo.issues.filter((githubIssue) => githubIssue.pull)).toHaveLength(
      5,
    );

    await world.bind(repo, { importClosedSince: "2026-02-01" });
    await world.settle();

    const tickets = world.tickets();
    expect(tickets).toHaveLength(40);
    expect(
      tickets.map((t) => t.title).filter((title) => title.startsWith("PR")),
    ).toEqual([]);
    for (const ticket of tickets) {
      const githubIssue = repo.issues.find(
        (item) => item.number === ticket.github!.number,
      )!;
      if (githubIssue.state === "open")
        expect(ticket.statusId).toBe("status-backlog");
      else if (githubIssue.state_reason === "not_planned")
        expect(ticket.statusId).toBe("status-canceled");
      else expect(ticket.statusId).toBe("status-done");
    }
    const numbered = world.numbers.map((id) => world.ticket(id).github!.number);
    expect(numbered).toEqual(expected);
    expect(world.projectView().labels.map((label) => label.name)).toContain(
      "bug",
    );
  });

  it("resumes after a crash without a duplicate ticket", async () => {
    world = await World.start();
    await world.workspace();
    await world.project();
    await world.connectGhCli();
    const repo = world.github.addRepo({ owner: "acme", name: "api" });
    for (let i = 0; i < 5; i++)
      world.github.addGitHubIssue(repo, { title: `Issue ${i}` });
    let created = 0;
    world.crashOn = (step) => step === "create" && ++created === 3;
    await world.bind(repo);
    await world.settle();
    world.crashOn = null;
    await world.advance(5 * 60_000);
    expect(world.tickets()).toHaveLength(5);
    expect(new Set(world.tickets().map((t) => t.github!.number)).size).toBe(5);
  });
});
