import { afterEach, describe, expect, it } from "vitest";
import { Ticket } from "../../../document-models/ticket/index.js";
import {
  githubTime,
  type GitHubIssueState,
  type RepoState,
} from "../../../tests/harness/github/index.js";
import {
  ALICE,
  WORKSPACE_ID,
  World,
} from "../../../tests/harness/github/world.js";
import { parseReferences } from "../pulls.js";

let world: World;

afterEach(async () => {
  await world?.close();
});

/** Project IY bound to acme/api, with tickets IY-1 to IY-`count`. */
async function setup(
  count = 3,
): Promise<{ repo: RepoState; tickets: string[] }> {
  world = await World.start();
  await world.workspace();
  await world.project("IY");
  await world.connectGhCli();
  const repo = world.github.addRepo({ owner: "acme", name: "api" });
  await world.bind(repo);
  await world.settle();
  const tickets: string[] = [];
  for (let n = 1; n <= count; n++) {
    const id = await world.nativeTicket({ title: `Ticket ${n}` });
    await world.assignNumber(id, n);
    tickets.push(id);
  }
  return { repo, tickets };
}

async function poll(): Promise<void> {
  world.service.scheduler.noteActivity(WORKSPACE_ID);
  await world.advance(60_000);
}

const touch = (pr: GitHubIssueState) => {
  world.clock.advance(1_000);
  pr.updated_at = githubTime(world.clock.nowMs());
};
const ready = (pr: GitHubIssueState) => {
  pr.pull!.draft = false;
  touch(pr);
};
const merge = (pr: GitHubIssueState, into?: string) => {
  touch(pr);
  pr.pull!.merged_at = pr.updated_at;
  pr.state = "closed";
  pr.closed_at = pr.updated_at;
  if (into) pr.pull!.base.ref = into;
};
const close = (pr: GitHubIssueState) => {
  touch(pr);
  pr.state = "closed";
  pr.closed_at = pr.updated_at;
};
const status = (id: string) => world.ticket(id).statusId;
const pullLinks = (id: string) =>
  world.ticket(id).links.filter((link) => link.kind === "PULL_REQUEST");

describe("references", () => {
  it("reads branch keys, magic-word lists, GitHub issue refs and skip words", () => {
    expect(
      parseReferences({
        head: "alice/iy-42-fix-login",
        text: "Fixes IY-1, IY-2 and IY-3\nRefs: IY-7\nskip IY-9\nCloses acme/api#12 and #4\nrefs #5",
      }),
    ).toEqual([
      { kind: "closing", type: "key", projectKey: "iy", number: 42 },
      { kind: "closing", type: "key", projectKey: "IY", number: 1 },
      { kind: "closing", type: "key", projectKey: "IY", number: 2 },
      { kind: "closing", type: "key", projectKey: "IY", number: 3 },
      { kind: "nonclosing", type: "key", projectKey: "IY", number: 7 },
      { kind: "skip", type: "key", projectKey: "IY", number: 9 },
      {
        kind: "closing",
        type: "githubIssue",
        owner: "acme",
        name: "api",
        number: 12,
      },
      {
        kind: "closing",
        type: "githubIssue",
        owner: null,
        name: null,
        number: 4,
      },
    ]);
    expect(parseReferences({ head: "main", text: "IY-5 mentioned" })).toEqual(
      [],
    );
  });
});

describe("pull-request automation", () => {
  // AC 08-35
  it("links a PR from a ticket branch, moves the ticket when it opens and merges, and leaves a move back alone", async () => {
    const { repo, tickets } = await setup(1);
    const ticket = tickets[0];
    const pr = world.github.addPull(repo, {
      title: "Fix login",
      head: "alice/iy-1-login",
      draft: true,
    });
    await poll();
    expect(pullLinks(ticket)).toEqual([
      expect.objectContaining({
        key: "github.com/acme/api#1",
        state: "draft",
        closing: true,
        source: "AUTOMATION",
      }),
    ]);
    expect(status(ticket)).toBe("status-todo");

    ready(pr);
    await poll();
    expect(status(ticket)).toBe("status-in-review");

    merge(pr);
    await poll();
    expect(status(ticket)).toBe("status-done");

    await world.as(ALICE, ticket, [
      Ticket.actions.setStatus({
        statusId: "status-in-progress",
        sortKey: "a0",
        at: world.clock.iso(),
      }),
    ]);
    touch(pr);
    await poll();
    await poll();
    expect(status(ticket)).toBe("status-in-progress");
  });

  // AC 08-36
  it("moves on the last closing PR's merge into the default branch, and not for other branches or non-closing PRs", async () => {
    const { repo, tickets } = await setup(4);
    const [both, closed, branch, refs] = tickets;
    const first = world.github.addPull(repo, { title: "A", head: "iy-1-a" });
    const second = world.github.addPull(repo, { title: "B", head: "iy-1-b" });
    const merges = world.github.addPull(repo, { title: "C", head: "iy-2-c" });
    const abandoned = world.github.addPull(repo, {
      title: "D",
      head: "iy-2-d",
    });
    const release = world.github.addPull(repo, { title: "E", head: "iy-3-e" });
    const fixes = world.github.addPull(repo, {
      title: "F",
      head: "work",
      body: "Fixes IY-4",
    });
    world.github.addPull(repo, {
      title: "G",
      head: "other",
      body: "Refs IY-4",
    });
    await poll();
    for (const id of tickets) expect(status(id)).toBe("status-in-review");

    merge(first);
    merge(merges);
    merge(release, "release");
    merge(fixes);
    await poll();
    expect(status(both)).toBe("status-in-review");
    expect(status(closed)).toBe("status-in-review");
    expect(status(branch)).toBe("status-in-review");
    expect(status(refs)).toBe("status-done");

    merge(second);
    close(abandoned);
    await poll();
    expect(status(both)).toBe("status-done");
    expect(status(closed)).toBe("status-done");
    expect(status(branch)).toBe("status-in-review");
  });

  // AC 08-37
  it("links without moving for Refs, drops the link and every move for skip, and links Fixes #n to the GitHub issue's ticket", async () => {
    const { repo, tickets } = await setup(1);
    const ticket = tickets[0];
    const pr = world.github.addPull(repo, {
      title: "Touches IY-1",
      head: "feature",
      body: "Refs IY-1",
    });
    await poll();
    expect(pullLinks(ticket)).toEqual([
      expect.objectContaining({ closing: false }),
    ]);
    expect(status(ticket)).toBe("status-todo");

    pr.body = "skip IY-1";
    touch(pr);
    await poll();
    expect(pullLinks(ticket)).toEqual([]);

    pr.body = "Fixes IY-1";
    merge(pr);
    await poll();
    expect(pullLinks(ticket)).toEqual([
      expect.objectContaining({ state: "merged", source: "AUTOMATION" }),
    ]);
    expect(status(ticket)).toBe("status-todo");

    world.github.addGitHubIssue(repo, { title: "Tracked issue" });
    await poll();
    const tracked = world.ticketOfGitHubIssue(
      world.github.repo("acme", "api").issues.at(-1)!.number,
    )!;
    world.github.addPull(repo, {
      title: "Issue fix",
      head: "fix",
      body: `Fixes #${tracked.github!.number}`,
    });
    await poll();
    expect(pullLinks(tracked.id)).toEqual([
      expect.objectContaining({ closing: true, source: "AUTOMATION" }),
    ]);
  });

  it("adds back an auto link it removed when the reference comes back", async () => {
    const { repo, tickets } = await setup(1);
    const ticket = tickets[0];
    const pr = world.github.addPull(repo, {
      title: "Work",
      head: "feature",
      body: "Fixes IY-1",
    });
    await poll();
    expect(pullLinks(ticket)).toEqual([
      expect.objectContaining({ source: "AUTOMATION", closing: true }),
    ]);

    pr.body = "Work in progress";
    touch(pr);
    await poll();
    expect(pullLinks(ticket)).toEqual([]);
    expect(world.ticket(ticket).linkTombstones).toEqual([]);

    pr.body = "Fixes IY-1 after all";
    touch(pr);
    await poll();
    expect(pullLinks(ticket)).toEqual([
      expect.objectContaining({ source: "AUTOMATION", closing: true }),
    ]);
  });

  // AC 05-17
  it("doesn't add back an auto-linked PR the user removed, and lets the user add it by hand", async () => {
    const { repo, tickets } = await setup(1);
    const ticket = tickets[0];
    const pr = world.github.addPull(repo, { title: "Work", head: "iy-1-work" });
    await poll();
    const link = pullLinks(ticket)[0];
    await world.as(ALICE, ticket, [
      Ticket.actions.removeLink({ id: link.id, at: world.clock.iso() }),
    ]);
    expect(world.ticket(ticket).linkTombstones).toEqual([
      expect.objectContaining({ kind: "PULL_REQUEST", key: link.key }),
    ]);
    touch(pr);
    await poll();
    await poll();
    expect(pullLinks(ticket)).toEqual([]);

    await world.as(ALICE, ticket, [
      Ticket.actions.addLink({
        id: "manual",
        kind: "PULL_REQUEST",
        key: link.key,
        url: link.url,
        source: "USER",
        closing: true,
        at: world.clock.iso(),
      }),
    ]);
    expect(pullLinks(ticket)).toEqual([
      expect.objectContaining({ id: "manual", source: "USER" }),
    ]);
    expect(world.ticket(ticket).linkTombstones).toEqual([]);
  });
});

describe("the pull-request pass", () => {
  // AC 08-38
  it("reads 120 PRs in three pages, applies them oldest first, moves the watermark once and survives a crash in the apply", async () => {
    const { repo, tickets } = await setup(6);
    for (let i = 0; i < 120; i++) {
      world.clock.advance(1_000);
      world.github.addPull(repo, {
        title: `PR ${i + 1}`,
        head: `iy-${(i % 6) + 1}-work-${i}`,
      });
    }
    const pages = () =>
      world.github
        .requests({ method: "GET", path: /\/pulls$/ })
        .map((request) => Number(request.query.page));
    const watermark = async () =>
      (
        await world.service.tables.db
          .selectFrom("repository_cursors")
          .select("pr_watermark")
          .executeTakeFirst()
      )?.pr_watermark;
    const before = await watermark();
    const fromPages = pages().length;
    let links = 0;
    world.crashOn = (step, id) =>
      step === "execute" && tickets.includes(id) && ++links > 60;
    await poll();
    world.crashOn = null;
    expect(pages().slice(fromPages)).toEqual([1, 2, 3, 1]);
    expect(await watermark()).toEqual(before);

    await world.open();
    await world.advance(3 * 60_000, 5_000);
    const added = world.delivered
      .filter((entry) => entry.operation.action.type === "ADD_LINK")
      .map((entry) =>
        Number(
          (entry.operation.action.input as { key: string }).key.split("#")[1],
        ),
      );
    expect(added).toHaveLength(120);
    expect(added).toEqual([...added].sort((a, b) => a - b));
    expect(new Set(added).size).toBe(120);
    for (const id of tickets) expect(pullLinks(id)).toHaveLength(20);
    const after = await watermark();
    expect(new Date(after!).toISOString()).toBe(
      new Date(repo.issues.at(-1)!.updated_at).toISOString(),
    );
  });

  // AC 08-39
  it("updates a linked PR in an unbound repository of a bound owner within 5 minutes, and sends nothing under the background threshold", async () => {
    const { tickets } = await setup(2);
    const web = world.github.addRepo({ owner: "acme", name: "web" });
    const pr = world.github.addPull(web, { title: "Web fix", head: "x" });
    const other = world.github.addPull(web, { title: "Later", head: "y" });
    for (const [index, id] of tickets.entries())
      await world.as(ALICE, id, [
        Ticket.actions.addLink({
          id: `link-${index}`,
          kind: "PULL_REQUEST",
          key: `github.com/acme/web#${index + 1}`,
          url: `https://github.com/acme/web/pull/${index + 1}`,
          state: "open",
          source: "USER",
          closing: true,
          at: world.clock.iso(),
        }),
      ]);
    merge(pr);
    world.service.scheduler.noteActivity(WORKSPACE_ID);
    await world.advance(5 * 60_000, 5_000);
    expect(pullLinks(tickets[0])[0].state).toBe("merged");
    expect(status(tickets[0])).toBe("status-done");

    world.github.rate.remaining = 900;
    await poll();
    const from = world.github.log.length;
    merge(other);
    await world.advance(10 * 60_000, 5_000);
    expect(
      world.github.log
        .slice(from)
        .filter((request) => /\/acme\/web\/pulls\//.test(request.path)),
    ).toEqual([]);
    expect(pullLinks(tickets[1])[0].state).toBe("open");
  });

  // AC 08-40
  it("sends nothing for a PR link no workspace connection can read, and moves nothing", async () => {
    const { tickets } = await setup(1);
    const elsewhere = world.github.addRepo({ owner: "evil", name: "lib" });
    const pr = world.github.addPull(elsewhere, { title: "Theirs", head: "z" });
    await world.as(ALICE, tickets[0], [
      Ticket.actions.addLink({
        id: "theirs",
        kind: "PULL_REQUEST",
        key: "github.com/evil/lib#1",
        url: "https://github.com/evil/lib/pull/1",
        title: "Theirs",
        state: "open",
        source: "USER",
        closing: true,
        at: world.clock.iso(),
      }),
    ]);
    const status0 = status(tickets[0]);
    merge(pr);
    world.service.scheduler.noteActivity(WORKSPACE_ID);
    await world.advance(15 * 60_000, 5_000);
    expect(
      world.github.requests().filter((r) => r.path.includes("/evil/")),
    ).toEqual([]);
    expect(pullLinks(tickets[0])[0]).toEqual(
      expect.objectContaining({ state: "open", title: "Theirs" }),
    );
    expect(status(tickets[0])).toBe(status0);
  });
});
