/**
 * The nightly GitHub suite (16 "CI jobs", `nightly`): github-sync against
 * the sandbox repository, through the `GH_CLI` token source, recording the
 * import, a quiet poll and a title edit for the CI replay in
 * `replay.test.ts`. It runs only under `pnpm test:staging`; CI's other
 * jobs never reach github.com. Locally `gh` must be logged in to an account
 * that can write to the sandbox; the nightly job passes the
 * `TICKET_LANDIA_SANDBOX_TOKEN` secret instead.
 */
import { lookup } from "node:dns/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { GitHubDouble } from "../../../tests/harness/github/index.js";
import {
  newRecording,
  recordingFetch,
  saveRecording,
} from "../../../tests/harness/github/recorder.js";
import { REPO_ROOT } from "../../../tests/harness/switchboard/index.js";
import { execFileText, type ExecFile } from "../sources.js";
import { World, type WorldClock } from "../../../tests/harness/github/world.js";

const OWNER = "YasielCabrera";
const NAME = "ticket-landia-sandbox";
const API = "https://api.github.com";
const SANDBOX_RECORDING = join(REPO_ROOT, "tests/fixtures/github/sandbox.json");

const wall: WorldClock = {
  now: () => new Date(),
  nowMs: () => Date.now(),
  after(delayMs, callback) {
    const timer = setTimeout(callback, delayMs);
    return () => clearTimeout(timer);
  },
  iso: () => new Date().toISOString(),
  advance: () => undefined,
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

let token = "";
let login = "";
let world: World;
let repositoryId = "";
let runGitHubIssue = 0;
let recording = newRecording();
let recordingOn = true;

/** A person acting on GitHub: setup and edits go around the product. */
async function github<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      "user-agent": "ticket-landia-staging",
    },
  });
  if (!response.ok)
    throw new Error(`${init.method ?? "GET"} ${path}: ${response.status}`);
  return (await response.json()) as T;
}

const rateUsed = async () =>
  (await github<{ resources: { core: { used: number } } }>("/rate_limit"))
    .resources.core.used;

beforeAll(async () => {
  token =
    process.env.TICKET_LANDIA_SANDBOX_TOKEN ??
    (await execFileText("gh", ["auth", "token"])).stdout.trim();
  login = (await github<{ login: string }>("/user")).login;
  const repo = await github<{ id: number }>(`/repos/${OWNER}/${NAME}`);
  for (const stale of await github<{ number: number; title: string }[]>(
    `/repos/${OWNER}/${NAME}/issues?state=open&per_page=100`,
  ))
    if (stale.title.startsWith("staging: edit"))
      await github(`/repos/${OWNER}/${NAME}/issues/${stale.number}`, {
        method: "PATCH",
        body: JSON.stringify({ state: "closed", state_reason: "not_planned" }),
      });
  const fixture = (
    await github<{ title: string }[]>(
      `/repos/${OWNER}/${NAME}/issues?state=open&per_page=100`,
    )
  ).some((githubIssue) => githubIssue.title === "staging: import fixture");
  if (!fixture)
    await github(`/repos/${OWNER}/${NAME}/issues`, {
      method: "POST",
      body: JSON.stringify({
        title: "staging: import fixture",
        body: "An open issue the nightly suite imports.",
        labels: ["staging"],
      }),
    });
  runGitHubIssue = (
    await github<{ number: number }>(`/repos/${OWNER}/${NAME}/issues`, {
      method: "POST",
      body: JSON.stringify({
        title: `staging: edit ${new Date().toISOString()}`,
        body: "Its title is edited on GitHub by the nightly suite.",
      }),
    })
  ).number;

  // GitHub's issue list trails a new GitHub issue by a few seconds.
  for (let wait = 0; wait < 30; wait++) {
    const listed = await github<{ number: number; title: string }[]>(
      `/repos/${OWNER}/${NAME}/issues?state=open&per_page=100`,
    );
    if (
      listed.some((githubIssue) => githubIssue.number === runGitHubIssue) &&
      listed.some(
        (githubIssue) => githubIssue.title === "staging: import fixture",
      )
    )
      break;
    await sleep(1_000);
  }

  // The GH_CLI source runs `gh auth token`; the nightly job has no `gh` login, so it answers the secret.
  const exec: ExecFile = process.env.TICKET_LANDIA_SANDBOX_TOKEN
    ? async () => ({ stdout: `${token}\n`, stderr: "" })
    : execFileText;
  recording = newRecording();
  const real = recordingFetch(globalThis.fetch, recording);
  world = new World(wall, new GitHubDouble(), {
    fetch: (input, init) =>
      (recordingOn ? real : globalThis.fetch)(input, init),
    resolveHost: async (host) =>
      (await lookup(host, { all: true })).map((row) => row.address),
    exec,
    clientId: "",
  });
  await world.open();
  await world.workspace();
  await world.project();
  await world.connectGhCli(login);
  repositoryId = await world.bind({ owner: OWNER, name: NAME, id: repo.id });
  await world.settle();
  recording.meta = {
    owner: OWNER,
    name: NAME,
    githubRepoId: repo.id,
    runGitHubIssue,
  };
}, 120_000);

afterAll(async () => {
  if (runGitHubIssue)
    await github(`/repos/${OWNER}/${NAME}/issues/${runGitHubIssue}`, {
      method: "PATCH",
      body: JSON.stringify({ state: "closed", state_reason: "completed" }),
    }).catch(() => undefined);
  await world?.close();
});

describe("the sandbox repository", () => {
  // AC 16-9
  it(
    "imports the sandbox's open issues and polls it",
    { timeout: 120_000 },
    async () => {
      const titles = world.tickets().map((ticket) => ticket.title);
      expect(titles).toContain("staging: import fixture");
      expect(world.ticketOfGitHubIssue(runGitHubIssue)).toBeDefined();
      expect(world.projectView().labels.map((label) => label.name)).toContain(
        "staging",
      );
      const from = recording.exchanges.length;
      await world.service.scheduler.runNow(repositoryId, false);
      await world.settle();
      expect(recording.exchanges.length).toBeGreaterThan(from);
    },
  );

  // AC 08-10
  it(
    "shows a title edited on GitHub on the ticket within 90 s",
    { timeout: 150_000 },
    async () => {
      const title = `staging: edit renamed ${Date.now()}`;
      const ticketId = world.ticketOfGitHubIssue(runGitHubIssue)!.id;
      const started = Date.now();
      await github(`/repos/${OWNER}/${NAME}/issues/${runGitHubIssue}`, {
        method: "PATCH",
        body: JSON.stringify({ title }),
      });
      while (
        world.ticket(ticketId).title !== title &&
        Date.now() - started < 90_000
      ) {
        await world.service.scheduler.runNow(repositoryId, false);
        await world.settle();
        if (world.ticket(ticketId).title !== title) await sleep(5_000);
      }
      expect(world.ticket(ticketId).title).toBe(title);
      expect(Date.now() - started).toBeLessThanOrEqual(90_000);
      recording.meta = { ...recording.meta, editedTitle: title };
      recordingOn = false;
      saveRecording(SANDBOX_RECORDING, recording);
    },
  );

  // AC 08-8
  it.runIf(process.env.CI)(
    "leaves x-ratelimit-used unchanged over ten minutes of polling a quiet repository",
    { timeout: 15 * 60_000 },
    async () => {
      await world.service.scheduler.runNow(repositoryId, false);
      await world.settle();
      const before = await rateUsed();
      for (let minute = 0; minute < 10; minute++) {
        await sleep(60_000);
        await world.service.scheduler.runNow(repositoryId, false);
        await world.settle();
      }
      expect(await rateUsed()).toBe(before);
    },
  );
});
