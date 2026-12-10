// The issueyard-mcp binary (10 "The bridge") against an in-process
// Switchboard: `pair` approved the way Connect approves, then `serve` driven
// by a scripted MCP client over stdio.
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import catalog from "../../packages/agent-client/src/tools.json" with { type: "json" };
import { fingerprint } from "../../packages/agent-client/src/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  approve,
  memberFetch,
  mcpSession,
  openPairing,
  runBridge,
  serverUrl,
  useRenownDouble,
} from "../harness/agents/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

let tracker: Tracker;
let restore: () => void;
let alice: TestIdentity;
let workspace: TrackerWorkspace;
const configDir = mkdtempSync(join(tmpdir(), "iy-bridge-"));
const bridges: ReturnType<typeof runBridge>[] = [];
let session: ReturnType<typeof mcpSession>;

const LABEL = "Claude Code on alice-laptop";

type ToolAnswer = {
  isError?: boolean;
  structuredContent: Record<string, unknown>;
  _meta?: unknown;
};

function serve(...flags: string[]) {
  const bridge = runBridge([
    "serve",
    "--workspace",
    "acme",
    "--config-dir",
    configDir,
    ...flags,
  ]);
  bridges.push(bridge);
  return mcpSession(bridge);
}

beforeAll(async () => {
  tracker = await startTracker();
  restore = useRenownDouble(tracker);
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "acme");
  await tracker.createProject(alice, workspace, "OPS");
  await tracker.createProject(alice, workspace, "IY");
}, 60_000);

afterAll(async () => {
  for (const bridge of bridges) bridge.child.kill();
  rmSync(configDir, { recursive: true, force: true });
  restore?.();
  // The last test stopped the Switchboard already.
  await tracker?.switchboard.stop().catch(() => undefined);
  await tracker?.renown.stop();
}, 30_000);

describe("issueyard-mcp pair", () => {
  // AC 10-15
  it("ends with a stored key and an MCP configuration once the member approves the matching fingerprint", async () => {
    const { pairingId, code } = await openPairing(tracker, alice, {
      label: LABEL,
    });
    const pair = runBridge(
      [
        "pair",
        serverUrl(tracker),
        "--config-dir",
        configDir,
        "--poll-ms",
        "200",
      ],
      { input: `${code}\n` },
    );
    bridges.push(pair);
    const shown = (await pair.waitFor(/fingerprint is (\S{8})\./))[1];
    // Connect polls the pairing and shows the same fingerprint before approving.
    const view = await until(
      async () =>
        (await (
          await memberFetch(tracker, alice, `agents/pairings/${pairingId}`)
        ).json()) as {
          status: string;
          fingerprint?: string;
          did?: string;
        },
      (state) => state.status === "requested",
      10_000,
    );
    expect(view.fingerprint).toBe(shown);
    expect(fingerprint(view.did!)).toBe(shown);
    await approve(tracker, workspace, alice, pairingId, view.did!);
    expect(await pair.exited).toBe(0);
    const config = JSON.parse(pair.stdout()) as {
      mcpServers: { issueyard: { command: string; args: string[] } };
    };
    expect(config.mcpServers["issueyard"].args).toEqual(
      expect.arrayContaining(["issueyard-mcp", "serve", "--workspace", "acme"]),
    );
    const stored = join(
      configDir,
      "servers",
      `${new URL(serverUrl(tracker)).host.replace(/[^a-z0-9]+/g, "-")}.json`,
    );
    expect(statSync(stored).mode & 0o777).toBe(0o600);
  }, 30_000);

  // AC 10-15
  // AC 10-4
  it("serves the tools of the agent's access level, without the protocol tools", async () => {
    session = serve("--project", "IY", "--label", "fix-login session");
    await session.initialize();
    const names = (await session.tools()).map((tool) => tool.name);
    const expected = catalog.tools
      .map((tool) => tool.name)
      .filter(
        (name) => name !== "iy_commit" && name !== "iy_attachment_upload",
      );
    expect(names).toEqual(expected);
    expect(names).not.toContain("iy_commit");
    expect(names).not.toContain("iy_attachment_upload");
  });
});

describe("issueyard-mcp serve", () => {
  // AC 10-2
  // AC 10-4
  it("creates in the --project project, and labels the session's comments", async () => {
    const created = (await session.call("iy_issue_create", {
      title: "Made by the bridge",
    })) as ToolAnswer;
    expect(created.isError).toBeFalsy();
    expect(created._meta).toBeUndefined();
    expect(JSON.stringify(created)).not.toContain("issueyard/sign");
    const issue = created.structuredContent.issue as {
      id: string;
      ref: string;
      project: { key: string };
    };
    expect(issue.project.key).toBe("IY");
    const commented = (await session.call("iy_comment_add", {
      issue: issue.ref,
      body: "Looking",
    })) as ToolAnswer;
    expect(commented.isError).toBeFalsy();
    const state = (await tracker.switchboard.client.read.get(issue.id))
      .state as unknown as {
      global: {
        comments: { author: { label: string | null; appKey: string | null } }[];
      };
    };
    expect(state.global.comments[0].author.label).toBe("fix-login session");
    const got = (await session.call("iy_issue_get", {
      issue: issue.ref,
    })) as ToolAnswer;
    const activity = got.structuredContent.activity as {
      type: string;
      summary: string;
    }[];
    const createdEntry = activity.find(
      (entry) => entry.type === "issue_created",
    );
    expect(createdEntry?.summary).toContain(LABEL);
    expect(createdEntry?.summary).toMatch(/\(for [^)]+\)/);
  });

  // AC 10-22
  it("refuses an attachment path outside the working and temp directories and uploads nothing", async () => {
    const result = (await session.call("iy_issue_create", {
      title: "With a file",
      attachments: [{ path: "/etc/hosts" }],
    })) as ToolAnswer;
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      code: "invalid_input",
      details: { field: "attachments", index: 0 },
    });
    const listed = (await session.call("iy_issue_list", {
      project: "IY",
    })) as ToolAnswer;
    const titles = (listed.structuredContent.issues as { title: string }[]).map(
      (issue) => issue.title,
    );
    expect(titles).not.toContain("With a file");
  });

  // AC 10-21
  it("answers unavailable for every tool while the Switchboard is stopped", async () => {
    await tracker.switchboard.stop();
    const tools = await session.tools();
    expect(tools.length).toBeGreaterThan(20);
    for (const tool of tools) {
      const answer = (await session.call(tool.name, {})) as ToolAnswer;
      expect(answer.isError, tool.name).toBe(true);
      expect(answer.structuredContent.code, tool.name).toBe("unavailable");
    }
  }, 30_000);
});
