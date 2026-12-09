import { afterEach, describe, expect, it } from "vitest";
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

async function restrictedWorld() {
  world = await World.start();
  await world.workspace();
  await world.project("WEB", { readers: [] });
  await world.connectGhCli();
  const repo = world.github.addRepo({ owner: "acme", name: "api" });
  world.github.addGitHubIssue(repo, {
    title: "Secret",
    body: "Body",
    labels: ["new-label"],
  });
  const repositoryId = await world.bind(repo);
  await world.settle();
  return repositoryId;
}

describe("restricted project repositories", () => {
  // AC 08-47
  it("hides a restricted project's repositories and GitHub issues from a member outside its roster, and shows them once the roster holds the member", async () => {
    const repositoryId = await restrictedWorld();
    const status = async (caller: string) =>
      (
        (await world.route("GET", "github/status", caller, {
          query: { workspaceId: WORKSPACE_ID },
        })) as { body: { repositories: unknown[] } }
      ).body.repositories;
    const githubIssue = (caller: string) =>
      world.route("GET", "github/issue", caller, {
        query: { workspaceId: WORKSPACE_ID, repositoryId, number: "1" },
      });
    const prepare = (caller: string) =>
      world.route("POST", "github/issue/prepare", caller, {
        body: { workspaceId: WORKSPACE_ID, repositoryId, number: 1 },
      });
    const labelWrites = () =>
      world.docs.get("project-web") &&
      JSON.stringify(world.docs.get("project-web")!.state);

    expect(await status(ALICE)).toHaveLength(1);
    expect(await status(BOB)).toHaveLength(0);
    expect((await githubIssue(BOB)).status).toBe(404);
    const before = labelWrites();
    expect((await prepare(BOB)).status).toBe(404);
    expect(labelWrites()).toBe(before);

    (
      world.docs.get("roster-project-web")!.state.global as {
        members: string[];
      }
    ).members.push(BOB);
    expect(await status(BOB)).toHaveLength(1);
    expect((await githubIssue(BOB)).status).toBe(200);
    expect((await prepare(BOB)).status).toBe(200);
  });
});
