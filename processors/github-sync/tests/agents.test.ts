// 08 "Agents and GitHub": github-sync repeats the route's check for
// operations an agent's key signed, and holds what such an agent changed.
import { afterEach, describe, expect, it } from "vitest";
import { Project } from "../../../document-models/project/index.js";
import { Issue } from "../../../document-models/issue/index.js";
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

let world: World;

afterEach(async () => {
  await world?.close();
});

async function imported(
  count = 1,
): Promise<{ repo: RepoState; issue: string; issues: string[] }> {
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
  await world.bind(repo);
  await world.settle();
  const issues = repo.issues.map(
    (githubIssue) => world.issueOfGitHubIssue(githubIssue.number)!.id,
  );
  return { repo, issue: issues[0], issues };
}

async function poll(): Promise<void> {
  world.service.scheduler.noteActivity(WORKSPACE_ID);
  await world.advance(60_000);
}

const at = () => world.clock.iso();
const writes = () =>
  world.github.requests().filter((request) => request.method !== "GET");
const merge = (pr: GitHubIssueState) => {
  world.clock.advance(1_000);
  pr.updated_at = githubTime(world.clock.nowMs());
  pr.pull!.merged_at = pr.updated_at;
  pr.state = "closed";
  pr.closed_at = pr.updated_at;
};
/** The agent's `iy_issue_link`: a placeholder that github-sync fills in. */
const linkPull = (pr: GitHubIssueState) =>
  Issue.actions.addLink({
    id: `link-${pr.number}`,
    kind: "PULL_REQUEST",
    key: `github.com/acme/api#${pr.number}`,
    url: `https://github.com/acme/api/pull/${pr.number}`,
    source: "AGENT",
    closing: true,
    at: at(),
  });
const sendToGitHub = (issueId: string) =>
  world.route("POST", "github/issues/:issueId/retry", ALICE, {
    params: { issueId },
    body: {},
  });
const patches = () =>
  world.github.requests().filter((request) => request.method === "PATCH");
const pushState = async (issueId: string) =>
  (
    (await world.route("GET", "github/issues/:issueId", ALICE, {
      params: { issueId },
    })) as {
      body: {
        push: { heldFields: string[]; heldReason: string | null } | null;
      };
    }
  ).body.push;

describe("an agent's key without the route", () => {
  // AC 08-42
  it("holds a title an agent that may not post changed, until a member sends it", async () => {
    const { repo, issue } = await imported();
    const agent = await world.agent({ mayPostToGitHub: false });
    await world.asAgent(agent, issue, [
      Issue.actions.setTitle({ title: "Renamed by the agent", at: at() }),
    ]);
    await poll();
    expect(patches()).toEqual([]);
    expect(repo.issues[0].title).toBe("Issue 1");
    expect(await pushState(issue)).toMatchObject({
      heldFields: ["title"],
      heldReason: "AGENT",
    });

    const sent = await world.route(
      "POST",
      "github/issues/:issueId/retry",
      ALICE,
      { params: { issueId: issue }, body: {} },
    );
    expect(sent.status).toBe(200);
    await poll();
    expect(repo.issues[0].title).toBe("Renamed by the agent");
    expect(await pushState(issue)).toBeNull();
  });

  // AC 14-20
  it("never pushes a title a read-only agent signed, and records why", async () => {
    const { repo, issue } = await imported();
    const reader = await world.agent({
      access: "READ_ONLY",
      mayPostToGitHub: true,
    });
    await world.asAgent(reader, issue, [
      Issue.actions.setTitle({ title: "Renamed by a reader", at: at() }),
      Issue.actions.addComment({
        id: "agent-comment",
        body: "Posted?",
        parentId: null,
        internal: false,
        actorLabel: null,
        at: at(),
      }),
    ]);
    await poll();
    await poll();
    expect(
      world.github.requests().filter((request) => request.method !== "GET"),
    ).toEqual([]);
    expect(repo.issues[0].title).toBe("Issue 1");
    expect(await pushState(issue)).toMatchObject({
      heldFields: ["title"],
      heldReason: "AGENT",
    });
  });

  it("pushes an agent's change like a member's while it may post", async () => {
    const { repo, issue } = await imported();
    const poster = await world.agent({ mayPostToGitHub: true });
    await world.asAgent(poster, issue, [
      Issue.actions.setTitle({ title: "Renamed by a poster", at: at() }),
    ]);
    await poll();
    expect(repo.issues[0].title).toBe("Renamed by a poster");
  });
});

describe("automation an agent sets off (D29)", () => {
  // AC 08-46
  it("moves an issue for an already-merged PR an agent linked and holds the close until a member sends it", async () => {
    const { repo, issue } = await imported();
    const pr = world.github.addPull(repo, { title: "Old work", head: "old" });
    merge(pr);
    await poll();
    const agent = await world.agent({ mayPostToGitHub: true });
    const before = writes().length;
    await world.asAgent(agent, issue, [linkPull(pr)]);
    await world.advance(6 * 60_000);
    expect(world.issue(issue).statusId).toBe("status-done");
    expect(writes().length).toBe(before);
    expect(repo.issues[0].state).toBe("open");
    expect(await pushState(issue)).toMatchObject({
      heldFields: ["state"],
      heldReason: "AGENT_AUTOMATION",
    });

    expect((await sendToGitHub(issue)).status).toBe(200);
    await poll();
    expect(repo.issues[0].state).toBe("closed");
  });

  // AC 08-46
  it("holds the tracked children an agent's close of a native parent moves", async () => {
    const { repo, issues } = await imported(2);
    await world.as(ALICE, world.projectId, [
      Project.actions.setAutomation({
        automation: {
          agentStartedStatusId: null,
          prOpenedStatusId: "status-in-review",
          prMergedStatusId: "status-done",
          autoArchive: { completedDays: 28, canceledDays: 7 },
          completeParentWhenChildrenDone: false,
          closeChildrenWhenParentCloses: true,
        },
        at: at(),
      }),
    ]);
    const parent = await world.nativeIssue({ title: "Parent" });
    for (const child of issues)
      await world.as(ALICE, child, [
        Issue.actions.setParent({ parentId: parent, at: at() }),
      ]);
    const agent = await world.agent({ mayPostToGitHub: true });
    const before = writes().length;
    await world.asAgent(agent, parent, [
      Issue.actions.setStatus({
        statusId: "status-done",
        sortKey: "a0",
        at: at(),
      }),
    ]);
    await poll();
    for (const child of issues) {
      expect(world.issue(child).statusId).toBe("status-done");
      expect(await pushState(child)).toMatchObject({
        heldFields: ["state"],
        heldReason: "AGENT_AUTOMATION",
      });
    }
    expect(writes().length).toBe(before);
    expect(repo.issues.map((githubIssue) => githubIssue.state)).toEqual([
      "open",
      "open",
    ]);

    await sendToGitHub(issues[0]);
    await poll();
    expect(repo.issues.map((githubIssue) => githubIssue.state)).toEqual([
      "closed",
      "open",
    ]);
  });

  // AC 08-46
  it("closes the GitHub issue with no hold when the PR merges after an agent linked it", async () => {
    const { repo, issue } = await imported();
    const pr = world.github.addPull(repo, { title: "New work", head: "new" });
    await poll();
    const agent = await world.agent({ mayPostToGitHub: false });
    await world.asAgent(agent, issue, [linkPull(pr)]);
    await world.advance(6 * 60_000);
    expect(world.issue(issue).links).toEqual([
      expect.objectContaining({ state: "open" }),
    ]);

    merge(pr);
    await world.advance(6 * 60_000);
    expect(world.issue(issue).statusId).toBe("status-done");
    expect(repo.issues[0].state).toBe("closed");
    expect(await pushState(issue)).toBeNull();
  });
});
