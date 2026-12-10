// The bridge the desktop app carries (10 "The bridge"): `pnpm bridge:build`'s
// single file, run by Node from a folder with no node_modules, pairs with an
// in-process Switchboard and serves the tools, as the installed app runs it.
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import catalog from "../../packages/agent-client/src/tools.json" with { type: "json" };
import type { TestIdentity } from "../harness/renown/index.js";
import {
  approve,
  mcpSession,
  memberFetch,
  openPairing,
  serverUrl,
  useRenownDouble,
  type runBridge,
} from "../harness/agents/index.js";
import { REPO_ROOT } from "../harness/switchboard/index.js";
import {
  startTracker,
  until,
  type Tracker,
  type TrackerWorkspace,
} from "../harness/tracker/index.js";

const dir = realpathSync(mkdtempSync(join(tmpdir(), "iy-bundle-")));
const bundle = join(dir, "issueyard-mcp.mjs");
const configDir = join(dir, "config");
const children: ReturnType<typeof spawn>[] = [];
/** The release the checkout is, which the release workflow stamps. */
const release = (
  JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
    version: string;
  }
).version;

let tracker: Tracker;
let restore: () => void;
let alice: TestIdentity;
let workspace: TrackerWorkspace;

type BridgeEvent = { event: string; [key: string]: unknown };

/** Runs the bundle from `dir`, where no node_modules resolves anything. */
function runBundle(args: string[]) {
  const child = spawn(process.execPath, [bundle, ...args], {
    cwd: dir,
    stdio: "pipe",
  });
  children.push(child);
  let out = "";
  let err = "";
  child.stdout.on("data", (chunk: Buffer) => (out += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (err += chunk.toString()));
  const exited = new Promise<number>((resolve) =>
    child.on("exit", (code) => resolve(code ?? -1)),
  );
  const events = () =>
    out
      .split("\n")
      .filter((line) => line.trim())
      .map((line) => JSON.parse(line) as BridgeEvent);
  return {
    child,
    exited,
    events,
    stderr: () => err,
    async event(name: string, ms = 20_000): Promise<BridgeEvent> {
      const deadline = Date.now() + ms;
      for (;;) {
        const found = events().find((entry) => entry.event === name);
        if (found) return found;
        if (Date.now() > deadline)
          throw new Error(`no ${name} event in ${ms} ms:\n${out}\n${err}`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    },
  };
}

beforeAll(async () => {
  const built = spawnSync(
    process.execPath,
    [join(REPO_ROOT, "scripts/build-bridge.mjs"), bundle],
    { encoding: "utf8" },
  );
  if (built.status !== 0) throw new Error(`bridge:build: ${built.stderr}`);
  tracker = await startTracker();
  restore = useRenownDouble(tracker);
  alice = await tracker.identity("alice");
  workspace = await tracker.createWorkspace(alice, "acme");
  await tracker.createProject(alice, workspace, "IY");
}, 60_000);

afterAll(async () => {
  for (const child of children) child.kill();
  rmSync(dir, { recursive: true, force: true });
  restore?.();
  await tracker?.switchboard.stop();
  await tracker?.renown.stop();
}, 30_000);

describe("the bundled issueyard-mcp", () => {
  it("prints its usage", async () => {
    const help = runBundle(["--help"]);
    expect(await help.exited).toBe(0);
    expect(help.stderr()).toContain("issueyard-mcp pair");
  });

  // AC 10-31
  it("pairs with --json and serves the tools, naming itself in the MCP configuration", async () => {
    const { pairingId, code } = await openPairing(tracker, alice);
    const pair = runBundle([
      "pair",
      serverUrl(tracker),
      "--code",
      code,
      "--config-dir",
      configDir,
      "--poll-ms",
      "200",
      "--json",
    ]);
    const shown = await pair.event("fingerprint");
    const view = await until(
      async () =>
        (await (
          await memberFetch(tracker, alice, `agents/pairings/${pairingId}`)
        ).json()) as { status: string; fingerprint?: string; did?: string },
      (state) => state.status === "requested",
      10_000,
    );
    expect(view.fingerprint).toBe(shown.fingerprint);
    await approve(tracker, workspace, alice, pairingId, view.did!);
    expect(await pair.exited).toBe(0);
    const paired = await pair.event("paired");
    const server = (
      paired.config as {
        mcpServers: { issueyard: { command: string; args: string[] } };
      }
    ).mcpServers.issueyard;
    expect(server.command).toBe(process.execPath);
    expect(server.args.slice(0, 4)).toEqual([
      bundle,
      "serve",
      "--workspace",
      "acme",
    ]);

    const bridge = runBundle([
      "serve",
      "--workspace",
      "acme",
      "--config-dir",
      configDir,
    ]);
    const session = mcpSession(
      bridge as unknown as ReturnType<typeof runBridge>,
    );
    const init = await session.initialize();
    expect(
      (init.result as { serverInfo: { version: string } }).serverInfo.version,
    ).toBe(release);
    const names = (await session.tools()).map((tool) => tool.name);
    const known = new Set(catalog.tools.map((tool) => tool.name));
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((name) => !known.has(name))).toEqual([]);
    session.close();
    expect(await bridge.exited).toBe(0);
  }, 30_000);

  // AC 10-59
  it("sends the release version, so a server whose minimum is above it refuses the bundle", async () => {
    // Serves with the key the previous test paired.
    expect(existsSync(configDir), "AC 10-31 pairs the bundle first").toBe(true);
    const before = process.env.ISSUEYARD_MIN_CLIENT_VERSION;
    const [major, minor, patch] = release.split(/[.+-]/).map(Number);
    const next = `${major}.${minor}.${patch + 1}`;
    const bridge = runBundle([
      "serve",
      "--workspace",
      "acme",
      "--config-dir",
      configDir,
    ]);
    const session = mcpSession(
      bridge as unknown as ReturnType<typeof runBridge>,
    );
    try {
      // At the minimum, the bundle's header passes.
      process.env.ISSUEYARD_MIN_CLIENT_VERSION = release;
      await session.initialize();
      const served = await session.call("iy_workspace_get");
      expect(served.isError).toBeFalsy();

      // One patch above, the running bundle is refused on its next call...
      process.env.ISSUEYARD_MIN_CLIENT_VERSION = next;
      const refused = await session.call("iy_workspace_get");
      expect(refused.isError).toBe(true);
      expect(refused.structuredContent).toMatchObject({
        code: "denied",
        details: { reason: "outdated_client" },
      });
      const write = await session.call("iy_issue_create", {
        title: "From an outdated bridge",
      });
      expect(write.structuredContent).toMatchObject({
        code: "denied",
        details: { reason: "outdated_client" },
      });

      // ...and a new one says so before it serves.
      const late = runBundle([
        "serve",
        "--workspace",
        "acme",
        "--config-dir",
        configDir,
      ]);
      expect(await late.exited).toBe(1);
      expect(late.stderr()).toContain(
        `needs issueyard-mcp ${next} or newer and this is ${release}.`,
      );
    } finally {
      if (before === undefined) delete process.env.ISSUEYARD_MIN_CLIENT_VERSION;
      else process.env.ISSUEYARD_MIN_CLIENT_VERSION = before;
      session.close();
      await bridge.exited;
    }
  }, 30_000);
});
