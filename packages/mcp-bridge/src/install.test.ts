// `pair --install` (10 "The bridge"): what each MCP client's configuration
// holds afterwards, with fake `claude` and `codex` on a PATH of their own
// and a home of their own, so the real ones are never touched.
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeClient } from "../../../tests/harness/agents/fake-client.js";
import { install, spawnArgs } from "./install.js";

const SERVER = {
  command: "/opt/node/bin/node",
  args: ["/apps/Issueyard/bridge.mjs", "serve", "--workspace", "acme"],
};

let dir: string;
const KEYS = ["PATH", "HOME", "ISSUEYARD_MCP_BIN_DIRS"] as const;
const saved = Object.fromEntries(KEYS.map((key) => [key, process.env[key]]));

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), "iy-install-")));
  for (const key of KEYS) process.env[key] = "";
  process.env.PATH = dir;
  process.env.HOME = dir;
  expect(homedir()).toBe(dir);
});

afterEach(() => {
  for (const key of KEYS)
    if (saved[key] === undefined) delete process.env[key];
    else process.env[key] = saved[key];
  rmSync(dir, { recursive: true, force: true });
});

const cursorFile = (root: string) =>
  JSON.parse(readFileSync(join(root, ".cursor", "mcp.json"), "utf8")) as {
    mcpServers: Record<string, unknown>;
  };

describe("--install", () => {
  it("adds the server to Codex's user configuration, replacing an earlier one", async () => {
    const calls = fakeClient(dir, "codex");
    await install("codex", "user", SERVER, dir);
    expect(calls()).toEqual([
      ["mcp", "remove", "issueyard"],
      ["mcp", "add", "issueyard", "--", SERVER.command, ...SERVER.args],
    ]);
  });

  it("merges the server into ~/.cursor/mcp.json and keeps the other servers", async () => {
    mkdirSync(join(dir, ".cursor"));
    writeFileSync(
      join(dir, ".cursor", "mcp.json"),
      JSON.stringify({ mcpServers: { other: { command: "x" } }, theme: 1 }),
    );
    await install("cursor", "user", SERVER, join(dir, "elsewhere"));
    expect(cursorFile(dir)).toEqual({
      mcpServers: { other: { command: "x" }, issueyard: SERVER },
      theme: 1,
    });
  });

  it("writes <project>/.cursor/mcp.json for a project scope", async () => {
    const project = join(dir, "project");
    mkdirSync(project);
    await install("cursor", "project", SERVER, project);
    expect(cursorFile(project)).toEqual({
      mcpServers: { issueyard: SERVER },
    });
  });

  it("leaves a Cursor file that isn't JSON as it is", async () => {
    mkdirSync(join(dir, ".cursor"));
    writeFileSync(join(dir, ".cursor", "mcp.json"), "{ not json");
    await expect(install("cursor", "user", SERVER, dir)).rejects.toThrow(
      "isn't JSON",
    );
    expect(readFileSync(join(dir, ".cursor", "mcp.json"), "utf8")).toBe(
      "{ not json",
    );
  });

  it("names the command to run by hand when the client isn't installed", async () => {
    await expect(install("claude", "user", SERVER, dir)).rejects.toThrow(
      `Can't find claude on this machine. Add the server yourself: claude mcp add --scope user issueyard -- ${SERVER.command} ${SERVER.args.join(" ")}`,
    );
  });
});

describe("starting a client's shim", () => {
  it("quotes a .cmd target and a path with a space for the shell", () => {
    expect(
      spawnArgs("C:\\Program Files\\nodejs\\claude.cmd", [
        "mcp",
        "add",
        "--",
        "C:\\Program Files\\nodejs\\node.exe",
        "--workspace",
        "<slug>",
      ]),
    ).toEqual({
      file: '"C:\\Program Files\\nodejs\\claude.cmd"',
      args: [
        "mcp",
        "add",
        "--",
        '"C:\\Program Files\\nodejs\\node.exe"',
        "--workspace",
        '"<slug>"',
      ],
      shell: true,
    });
  });

  it("runs an executable as it is", () => {
    expect(spawnArgs("/usr/bin/claude", ["a b"])).toEqual({
      file: "/usr/bin/claude",
      args: ["a b"],
      shell: false,
    });
  });
});
