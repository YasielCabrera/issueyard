import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { TestClock } from "../../../tests/harness/clock/index.js";
import { GitHubDouble } from "../../../tests/harness/github/index.js";
import { loadRecording } from "../../../tests/harness/github/recorder.js";
import { REPO_ROOT } from "../../../tests/harness/switchboard/index.js";
import { World } from "../../../tests/harness/github/world.js";

let world: World;

afterEach(async () => {
  await world?.close();
});

describe("the sandbox recording", () => {
  // AC 16-9
  it("replays the nightly suite's import, quiet poll and title edit without network", async () => {
    const recording = loadRecording(
      join(REPO_ROOT, "tests/fixtures/github/sandbox.json"),
    );
    const meta = recording.meta as {
      owner: string;
      name: string;
      githubRepoId: number;
      runGitHubIssue: number;
      editedTitle: string;
    };
    const clock = new TestClock(recording.startedAt);
    const github = new GitHubDouble({ now: () => clock.nowMs(), recording });
    world = new World(clock, github);
    await world.open();
    await world.workspace();
    await world.project();
    await world.connectGhCli("sandbox-owner");
    const repositoryId = await world.bind({
      owner: meta.owner,
      name: meta.name,
      id: meta.githubRepoId,
    });
    await world.settle();
    expect(world.tickets().map((ticket) => ticket.title)).toContain(
      "staging: import fixture",
    );
    const ticketId = world.ticketOfGitHubIssue(meta.runGitHubIssue)!.id;
    for (
      let run = 0;
      run < 30 && world.ticket(ticketId).title !== meta.editedTitle;
      run++
    ) {
      clock.advance(5_000);
      await world.service.scheduler.runNow(repositoryId, false);
      await world.settle();
    }
    expect(world.ticket(ticketId).title).toBe(meta.editedTitle);
    expect(github.misses).toEqual([]);
    expect(github.log.every((entry) => entry.host === "api.github.com")).toBe(
      true,
    );
  });
});
