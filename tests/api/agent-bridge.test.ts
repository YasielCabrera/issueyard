// The issueyard-mcp binary (10 "The bridge") against an in-process
// Switchboard: `pair` approved the way Connect approves, then `serve` driven
// by a scripted MCP client over stdio.
import attachmentsPlugin from "@powerhousedao/switchboard/plugins/attachments";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Issue } from "document-models/issue";
import attachmentGuard from "../../hosts/switchboard/plugins/attachment-guard.js";
import catalog from "../../packages/agent-client/src/tools.json" with { type: "json" };
import { fingerprint } from "../../packages/agent-client/src/index.js";
import type { TestIdentity } from "../harness/renown/index.js";
import {
  approve,
  claimStartedPairing,
  fakeClient,
  memberFetch,
  mcpSession,
  openPairing,
  runBridge,
  serverUrl,
  useRenownDouble,
} from "../harness/agents/index.js";
import { REPO_ROOT } from "../harness/switchboard/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

const anyString: unknown = expect.any(String);
const containing = (text: string): unknown => expect.stringContaining(text);

let tracker: Tracker;
let restore: () => void;
let alice: TestIdentity;
let workspace: TrackerWorkspace;
const scratch = realpathSync(mkdtempSync(join(tmpdir(), "iy-bridge-")));
const configDir = join(scratch, "config");
const BIN = realpathSync(join(REPO_ROOT, "packages/mcp-bridge/bin.mjs"));
const bridges: ReturnType<typeof runBridge>[] = [];
let session: ReturnType<typeof mcpSession>;

const LABEL = "Claude Code on alice-laptop";

/**
 * A home of its own with fake `claude` and `codex` on the only PATH the
 * bridge searches, so `--install` never reaches the real ones.
 */
function fakeHome(name: string) {
  const home = join(scratch, name);
  mkdirSync(home);
  return {
    home,
    config: join(home, "config"),
    claude: fakeClient(home, "claude"),
    codex: fakeClient(home, "codex"),
    env: { PATH: home, HOME: home, ISSUEYARD_MCP_BIN_DIRS: "" },
  };
}

/** The member's view of a pairing once the bridge's key is on it. */
const requested = (pairingId: string) =>
  until(
    async () =>
      (await (
        await memberFetch(tracker, alice, `agents/pairings/${pairingId}`)
      ).json()) as { status: string; fingerprint?: string; did?: string },
    (state) => state.status === "requested",
    10_000,
  );

type ToolAnswer = {
  isError?: boolean;
  structuredContent: Record<string, unknown>;
  _meta?: unknown;
};

function serve(...flags: string[]) {
  return serveIn({}, ...flags);
}

function serveIn(env: NodeJS.ProcessEnv, ...flags: string[]) {
  const bridge = runBridge(
    ["serve", "--workspace", "acme", "--config-dir", configDir, ...flags],
    { env },
  );
  bridges.push(bridge);
  return mcpSession(bridge);
}

beforeAll(async () => {
  tracker = await startTracker({
    plugins: {
      "./hosts/switchboard/plugins/attachment-guard.js": attachmentGuard,
      "@powerhousedao/switchboard/plugins/attachments": attachmentsPlugin,
    },
  });
  restore = useRenownDouble(tracker);
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "acme");
  await tracker.createProject(alice, workspace, "OPS");
  await tracker.createProject(alice, workspace, "IY");
}, 60_000);

afterAll(async () => {
  for (const bridge of bridges) bridge.child.kill();
  rmSync(scratch, { recursive: true, force: true });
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
    const pair = runBridge([
      "pair",
      serverUrl(tracker),
      "--code",
      code,
      "--config-dir",
      configDir,
      "--poll-ms",
      "200",
    ]);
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
    // The bridge names itself as it runs, with the only workspace granted.
    expect(config.mcpServers["issueyard"]).toEqual({
      command: process.execPath,
      args: [BIN, "serve", "--workspace", "acme", "--config-dir", configDir],
    });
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

describe("issueyard-mcp pair without a code", () => {
  // AC 10-27
  // AC 10-28
  // AC 10-30
  it("starts a pairing that the member claims and approves, then adds itself to Claude Code", async () => {
    const fake = fakeHome("claude-home");
    const pair = runBridge(
      [
        "pair",
        serverUrl(tracker),
        "--install",
        "claude",
        "--no-open",
        "--json",
        "--config-dir",
        fake.config,
        "--poll-ms",
        "200",
      ],
      { env: fake.env, cwd: fake.home },
    );
    bridges.push(pair);
    const started = await pair.event("started");
    const code = started.code as string;
    expect(code).toMatch(/^[2-9A-HJ-NP-Z]{10}$/);
    expect(started.approveUrl).toBe(
      `issueyard://pair?server=${encodeURIComponent(tracker.switchboard.url)}&code=${code}&label=${encodeURIComponent(`Claude Code on ${hostname()}`)}`,
    );
    const shown = await pair.event("fingerprint");
    expect(shown.pairingId).toBe(started.pairingId);

    const { pairingId } = await claimStartedPairing(
      tracker,
      alice,
      code,
      LABEL,
    );
    expect(pairingId).toBe(started.pairingId);
    const view = await requested(pairingId);
    expect(view.fingerprint).toBe(shown.fingerprint);
    await approve(tracker, workspace, alice, pairingId, view.did!);

    expect(await pair.exited).toBe(0);
    // stdout carries the events and nothing else.
    expect(pair.events().map((entry) => entry.event)).toEqual([
      "started",
      "fingerprint",
      "paired",
      "installed",
    ]);
    const serve = [
      BIN,
      "serve",
      "--workspace",
      "acme",
      "--config-dir",
      fake.config,
    ];
    expect(pair.events()[2]).toMatchObject({
      agentId: anyString,
      workspaces: [{ slug: "acme", name: anyString, access: "issues" }],
      keychain: false,
      config: {
        mcpServers: { issueyard: { command: process.execPath, args: serve } },
      },
    });
    expect(pair.events()[3]).toEqual({
      event: "installed",
      client: "claude",
      scope: "user",
    });
    expect(fake.claude()).toEqual([
      ["mcp", "remove", "--scope", "user", "issueyard"],
      [
        "mcp",
        "add",
        "--scope",
        "user",
        "issueyard",
        "--",
        process.execPath,
        ...serve,
      ],
    ]);
  }, 30_000);

  // AC 10-28
  it("keeps the key and exits 1 when the client refuses the server", async () => {
    const fake = fakeHome("codex-home");
    writeFileSync(join(fake.home, "codex.fail"), "");
    const { pairingId, code } = await openPairing(tracker, alice);
    const pair = runBridge(
      [
        "pair",
        serverUrl(tracker),
        "--code",
        code,
        "--install",
        "codex",
        "--json",
        "--config-dir",
        fake.config,
        "--poll-ms",
        "200",
      ],
      { env: fake.env, cwd: fake.home },
    );
    bridges.push(pair);
    await pair.event("fingerprint");
    await approve(
      tracker,
      workspace,
      alice,
      pairingId,
      (await requested(pairingId)).did!,
    );
    expect(await pair.exited).toBe(1);
    expect(pair.events().map((entry) => entry.event)).toEqual([
      "fingerprint",
      "paired",
      "install_failed",
    ]);
    expect(pair.events()[2]).toMatchObject({
      client: "codex",
      message: containing("codex mcp add issueyard --"),
    });
    expect(fake.codex().map((call) => call.slice(0, 3))).toEqual([
      ["mcp", "remove", "issueyard"],
      ["mcp", "add", "issueyard"],
    ]);
    expect(existsSync(pair.events()[1].path as string)).toBe(true);
  }, 30_000);

  // AC 10-28
  it("refuses a project scope for Codex before it pairs", async () => {
    const pair = runBridge([
      "pair",
      serverUrl(tracker),
      "--install",
      "codex",
      "--scope",
      "project",
      "--json",
    ]);
    expect(await pair.exited).toBe(2);
    expect(pair.events()).toEqual([
      { event: "failed", message: containing("--scope project") },
    ]);
  });
});

describe("issueyard-mcp with two workspaces", () => {
  let beta: TrackerWorkspace;
  let fake: ReturnType<typeof fakeHome>;
  let pair: ReturnType<typeof runBridge>;

  beforeAll(async () => {
    beta = await tracker.createWorkspace(alice, "beta");
    await tracker.createProject(alice, beta, "BE");
    fake = fakeHome("two-home");
    const { pairingId, code } = await openPairing(tracker, alice);
    pair = runBridge(
      [
        "pair",
        serverUrl(tracker),
        "--code",
        code,
        "--install",
        "claude",
        "--config-dir",
        fake.config,
        "--poll-ms",
        "200",
      ],
      { env: fake.env, cwd: fake.home },
    );
    bridges.push(pair);
    await pair.waitFor(/fingerprint is/);
    await approve(
      tracker,
      workspace,
      alice,
      pairingId,
      (await requested(pairingId)).did!,
      { also: [beta] },
    );
    await pair.exited;
  }, 60_000);

  // AC 10-25
  it("pair --install names both workspaces and says how to reach the other", async () => {
    expect(await pair.exited).toBe(0);
    const added = fake.claude().find((call) => call[1] === "add");
    const slug = added?.[added.indexOf("--workspace") + 1];
    const other = slug === "acme" ? "beta" : "acme";
    expect(pair.stderr()).toContain(
      `Adding the server with --workspace ${slug}`,
    );
    expect(pair.stderr()).toMatch(
      new RegExp(
        `Its tools reach [^\\n]*\\(${other}, issues\\) too: a call names one with the workspace argument`,
      ),
    );
    expect(pair.stderr()).toContain("(acme, issues)");
    expect(pair.stderr()).toContain("(beta, issues)");
  });

  const serveIn = (...flags: string[]) => {
    const bridge = runBridge([
      "serve",
      "--workspace",
      "acme",
      "--config-dir",
      fake.config,
      ...flags,
    ]);
    bridges.push(bridge);
    return mcpSession(bridge);
  };

  // AC 10-25
  it("serve lists the workspace argument and creates in the workspace a call names", async () => {
    const two = serveIn();
    await two.initialize();
    const tools = (await two.tools()) as {
      name: string;
      inputSchema: { properties: Record<string, unknown> };
    }[];
    for (const tool of tools)
      expect(tool.inputSchema.properties, tool.name).toHaveProperty(
        "workspace",
      );
    const created = (await two.call("iy_issue_create", {
      title: "Made in beta from an acme session",
      project: "BE",
      workspace: "beta",
    })) as ToolAnswer;
    expect(created.isError).toBeFalsy();
    const issue = created.structuredContent.issue as {
      id: string;
      ref: string;
    };
    expect(issue.ref).toMatch(/^BE-/);
    const missing = (await two.call("iy_issue_get", {
      issue: issue.ref,
    })) as ToolAnswer;
    expect(missing.structuredContent).toMatchObject({ code: "not_found" });
    expect(missing.structuredContent.message).toContain(
      'BE is a project in beta. If the user means that workspace, pass workspace: "beta".',
    );
    two.close();
  }, 30_000);

  // AC 10-25
  it("serve --lock-workspace hides the argument and refuses it", async () => {
    const locked = serveIn("--lock-workspace");
    await locked.initialize();
    const tools = (await locked.tools()) as {
      name: string;
      inputSchema: { properties: Record<string, unknown> };
    }[];
    expect(tools.length).toBeGreaterThan(20);
    for (const tool of tools)
      expect(tool.inputSchema.properties, tool.name).not.toHaveProperty(
        "workspace",
      );
    const refused = (await locked.call("iy_workspace_get", {
      workspace: "beta",
    })) as ToolAnswer;
    expect(refused.isError).toBe(true);
    expect(refused.structuredContent).toMatchObject({
      code: "invalid_input",
      details: { field: "workspace" },
    });
    locked.close();
  }, 30_000);
});

describe("issueyard-mcp serve on a machine that isn't paired", () => {
  // AC 10-29
  it("offers iy_pair only, and serves the workspace's tools once the member approves", async () => {
    const own = join(scratch, "unpaired");
    const bridge = runBridge([
      "serve",
      "--config-dir",
      own,
      "--server",
      serverUrl(tracker),
      "--no-open",
      "--poll-ms",
      "200",
      "--project",
      "IY",
    ]);
    bridges.push(bridge);
    const unpaired = mcpSession(bridge);
    const init = (await unpaired.initialize()).result as {
      capabilities: { tools: { listChanged: boolean } };
    };
    expect(init.capabilities.tools.listChanged).toBe(true);
    expect((await unpaired.tools()).map((tool) => tool.name)).toEqual([
      "iy_pair",
    ]);

    const answer = (await unpaired.call("iy_pair", {
      label: LABEL,
    })) as ToolAnswer & {
      content: { text: string }[];
    };
    const {
      code,
      fingerprint: shown,
      link,
    } = answer.structuredContent as {
      code: string;
      fingerprint: string;
      link: string;
    };
    expect(link).toBe(
      `issueyard://pair?server=${encodeURIComponent(tracker.switchboard.url)}&code=${code}&label=${encodeURIComponent(LABEL)}`,
    );
    expect(answer.content[0].text).toContain(link);
    expect(answer.content[0].text).toContain(`shows fingerprint ${shown}`);
    // A second call answers the same pairing.
    const again = (await unpaired.call("iy_pair")) as ToolAnswer;
    expect(again.structuredContent).toMatchObject({ status: "waiting", code });

    const { pairingId } = await claimStartedPairing(
      tracker,
      alice,
      code,
      LABEL,
    );
    const view = await requested(pairingId);
    expect(view.fingerprint).toBe(shown);
    await approve(tracker, workspace, alice, pairingId, view.did!);

    await unpaired.notification("notifications/tools/list_changed");
    expect((await unpaired.tools()).map((tool) => tool.name)).toEqual(
      catalog.tools
        .map((tool) => tool.name)
        .filter(
          (name) => name !== "iy_commit" && name !== "iy_attachment_upload",
        ),
    );
    const created = (await unpaired.call("iy_issue_create", {
      title: "Paired from inside the agent",
    })) as ToolAnswer;
    expect(created.isError).toBeFalsy();
    expect(
      (created.structuredContent.issue as { project: { key: string } }).project
        .key,
    ).toBe("IY");
    unpaired.close();
    expect(await bridge.exited).toBe(0);
  }, 30_000);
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
    const { activity } = got.structuredContent.issue as {
      activity: { type: string; summary: string }[];
    };
    const createdEntry = activity.find(
      (entry) => entry.type === "issue_created",
    );
    expect(createdEntry?.summary).toContain(LABEL);
    expect(createdEntry?.summary).toMatch(/\(for [^)]+\)/);
  });

  // AC 10-75, AC 10-77
  it("leaves its agent's session working when the agent's app kills it, and the next bridge of the conversation goes on with it", async () => {
    const conversation = {
      VETRA_THREAD_ID: "thread-1",
      CLAUDE_CODE_SESSION_ID: "claude-1",
    };
    const start = async (env: NodeJS.ProcessEnv) => {
      const agent = serveIn(env, "--project", "IY");
      const bridge = bridges.at(-1)!;
      await agent.initialize();
      return { agent, bridge };
    };
    const first = await start(conversation);
    const created = (await first.agent.call("iy_issue_create", {
      title: "The agent waits for its delegates",
    })) as ToolAnswer;
    const issue = created.structuredContent.issue as {
      id: string;
      ref: string;
    };
    for (const id of ["window-1", "window-2"])
      expect(
        (
          (await first.agent.call("iy_issue_set_agent", {
            issue: issue.ref,
            working: true,
            session: { id },
          })) as ToolAnswer
        ).isError,
      ).toBeFalsy();
    await first.agent.call("iy_issue_set_agent", {
      issue: issue.ref,
      working: false,
      session: { id: "window-2" },
    });
    const sessions = async () =>
      (
        (await tracker.switchboard.client.read.get(issue.id))
          .state as unknown as {
          global: {
            agents: { sessionId: string; state: string; updatedAt: string }[];
          };
        }
      ).global.agents;
    const states = async () =>
      (await sessions()).map((s) => [s.sessionId, s.state]);
    const expected = [
      ["window-1", "WORKING"],
      ["window-2", "FINISHED"],
    ];
    expect(await states()).toEqual(expected);

    // As Claude Code stops a server: SIGINT, SIGTERM, then SIGKILL.
    first.bridge.child.kill("SIGINT");
    await new Promise((done) => setTimeout(done, 100));
    first.bridge.child.kill("SIGTERM");
    await new Promise((done) => setTimeout(done, 400));
    first.bridge.child.kill("SIGKILL");
    await first.bridge.exited;
    expect(await states()).toEqual(expected);

    // Make the last update old enough for a keepalive to write.
    const { agents } = (
      (await tracker.switchboard.client.read.get(issue.id))
        .state as unknown as {
        global: { agents: { agentId: string }[] };
      }
    ).global;
    const old = new Date(Date.now() - 45 * 60_000).toISOString();
    await tracker.switchboard.client.write.execute(issue.id, "main", [
      Issue.actions.setAgent({
        id: "unused",
        agentId: agents[0].agentId,
        sessionId: "window-1",
        at: old,
      }),
    ]);
    const updatedAt = async () => (await sessions())[0].updatedAt;
    expect(await updatedAt()).toBe(old);

    const other = await start({ ...conversation, VETRA_THREAD_ID: "thread-2" });
    await other.agent.call("iy_issue_get", { issue: issue.ref });
    expect(await updatedAt()).toBe(old);

    const next = await start(conversation);
    await until(updatedAt, (at) => at !== old, 10_000);
    expect(await states()).toEqual(expected);

    // The client closes it: still nothing is finished.
    next.agent.close();
    expect(await next.bridge.exited).toBe(0);
    expect(await states()).toEqual(expected);
  }, 30_000);

  // AC 10-29
  it("keeps the machine's key for a workspace the agent wasn't granted, and says where to add it", async () => {
    const bridge = runBridge([
      "serve",
      "--workspace",
      "not-granted",
      "--server",
      serverUrl(tracker),
      "--config-dir",
      configDir,
    ]);
    bridges.push(bridge);
    expect(await bridge.exited).toBe(2);
    expect(bridge.stderr()).toContain("needs no new pairing");
    expect(bridge.stderr()).not.toContain("iy_pair");
  });

  // AC 10-22
  it("refuses an attachment path outside the working and temp directories, names both, and uploads nothing", async () => {
    const result = (await session.call("iy_issue_create", {
      title: "With a file",
      attachments: [{ path: "/etc/hosts" }],
    })) as ToolAnswer;
    expect(result.isError).toBe(true);
    expect(result.structuredContent).toMatchObject({
      code: "invalid_input",
      message: containing(
        `the working directory ${REPO_ROOT}, the temp directory ${tmpdir()}`,
      ),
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

  // AC 10-22
  it("uploads a file under --attachment-dir or a client's root, follows the roots as they change, and never its own configuration", async () => {
    const place = (name: string) => {
      const dir = join(scratch, name);
      mkdirSync(dir, { recursive: true });
      return dir;
    };
    const png = (dir: string, name: string) => {
      const path = join(dir, name);
      writeFileSync(
        path,
        Uint8Array.from([0x89, 0x50, 0x4e, 0x47, name.length]),
      );
      return path;
    };
    const [cwd, temp, attached, first, second] = [
      "agent-cwd",
      "agent-tmp",
      "attached",
      "root-a",
      "root-b",
    ].map(place);
    let roots = [first];
    const bridge = runBridge(
      [
        "serve",
        "--workspace",
        "acme",
        "--config-dir",
        configDir,
        "--project",
        "IY",
        "--attachment-dir",
        attached,
      ],
      { cwd, env: { TMPDIR: temp } },
    );
    bridges.push(bridge);
    const agent = mcpSession(bridge, {
      capabilities: { roots: { listChanged: true } },
      answer: (method) =>
        method === "roots/list"
          ? { roots: roots.map((dir) => ({ uri: pathToFileURL(dir).href })) }
          : undefined,
    });
    await agent.initialize();
    const listed = (await agent.tools()) as unknown as {
      name: string;
      inputSchema: {
        properties: {
          attachments: {
            items: {
              anyOf: { properties: { path?: { description: string } } }[];
            };
          };
        };
      };
    }[];
    const create = listed.find((tool) => tool.name === "iy_issue_create");
    expect(
      create?.inputSchema.properties.attachments.items.anyOf[0].properties.path
        ?.description,
    ).toEqual(
      containing(
        `the working directory ${cwd}, the temp directory ${temp}, the attachment directory ${attached}, the client's root ${first}`,
      ),
    );
    const attach = async (path: string) =>
      (await agent.call("iy_issue_create", {
        title: `With ${path}`,
        attachments: [{ path }],
      })) as ToolAnswer;
    const uploaded = (answer: ToolAnswer) => {
      expect(answer.isError, JSON.stringify(answer.structuredContent)).toBe(
        undefined,
      );
      expect(answer.structuredContent.failed).toEqual([]);
    };

    uploaded(await attach(png(attached, "a.png")));
    uploaded(await attach(png(first, "b.png")));

    roots = [second, configDir];
    agent.notify("notifications/roots/list_changed");
    await agent.notification("notifications/tools/list_changed");
    uploaded(await attach(png(second, "c.png")));
    const left = await attach(png(first, "d.png"));
    expect(left.structuredContent).toMatchObject({ code: "invalid_input" });
    const key = join(
      configDir,
      "servers",
      readdirSync(join(configDir, "servers"))[0],
    );
    const own = await attach(key);
    expect(own.structuredContent).toMatchObject({
      code: "invalid_input",
      message: containing("the bridge's own configuration"),
    });
    expect(agent.strays).toEqual([]);
    agent.close();
  }, 30_000);

  // AC 10-21
  it("answers unavailable for every tool while the Switchboard is stopped", async () => {
    await tracker.switchboard.stop();
    const tools = await session.tools();
    expect(tools.length).toBeGreaterThan(20);
    // The bridge checks this call's shape before it sends anything.
    const args: Record<string, Record<string, unknown>> = {
      iy_issue_create_many: { items: [{ title: "Offline" }] },
    };
    for (const tool of tools) {
      const answer = (await session.call(
        tool.name,
        args[tool.name] ?? {},
      )) as ToolAnswer;
      expect(answer.isError, tool.name).toBe(true);
      expect(answer.structuredContent.code, tool.name).toBe("unavailable");
    }
  }, 30_000);
});
