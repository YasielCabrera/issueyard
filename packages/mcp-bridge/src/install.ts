/**
 * `pair --install`: adds this bridge to an MCP client's configuration,
 * through the client's own `mcp add` where it has one (Claude Code, Codex)
 * and by merging `mcp.json` where it doesn't (Cursor).
 */
import { spawn } from "node:child_process";
import {
  accessSync,
  constants,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import type { McpServer } from "./flow.js";

export const CLIENTS = {
  claude: "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
} as const;
export type Client = keyof typeof CLIENTS;
export type Scope = "user" | "project";

export const isClient = (value: string): value is Client => value in CLIENTS;

const NAME = "issueyard";

/**
 * Where an executable may be besides PATH: an app started from the Dock has
 * a minimal PATH. `ISSUEYARD_MCP_BIN_DIRS` replaces the list, so a test sees
 * only its own fakes.
 */
function extraDirs(env: NodeJS.ProcessEnv): string[] {
  if (env.ISSUEYARD_MCP_BIN_DIRS !== undefined)
    return env.ISSUEYARD_MCP_BIN_DIRS.split(delimiter);
  const home = homedir();
  return [
    join(home, ".local", "bin"),
    join(home, ".claude", "local"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ];
}

function executable(path: string): boolean {
  try {
    if (!statSync(path).isFile()) return false;
    accessSync(path, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findExecutable(
  name: string,
  env: NodeJS.ProcessEnv = process.env,
): string | undefined {
  const names =
    process.platform === "win32"
      ? [
          name,
          ...(env.PATHEXT ?? ".EXE;.CMD;.BAT")
            .split(";")
            .map((ext) => `${name}${ext.toLowerCase()}`),
        ]
      : [name];
  for (const dir of [...(env.PATH ?? "").split(delimiter), ...extraDirs(env)])
    if (dir)
      for (const candidate of names)
        if (executable(join(dir, candidate))) return join(dir, candidate);
  return undefined;
}

/** POSIX shell quoting, for the command a member runs by hand. */
const quote = (arg: string) =>
  /^[\w@%+=:,./-]+$/.test(arg) ? arg : `'${arg.replace(/'/g, `'\\''`)}'`;

const cmdQuote = (arg: string) =>
  /^[\w@+=:,./\\-]+$/.test(arg) ? arg : `"${arg.replace(/"/g, '""')}"`;

/** How `run` starts `file`: a `.cmd` or `.bat` shim through the shell, with each part quoted. */
export function spawnArgs(
  file: string,
  args: string[],
): { file: string; args: string[]; shell: boolean } {
  if (!/\.(cmd|bat)$/i.test(file)) return { file, args, shell: false };
  return { file: cmdQuote(file), args: args.map(cmdQuote), shell: true };
}

function run(
  file: string,
  args: string[],
  cwd: string,
): Promise<{ code: number; output: string }> {
  return new Promise((resolve) => {
    const command = spawnArgs(file, args);
    const child = spawn(command.file, command.args, {
      cwd,
      stdio: ["ignore", "pipe", "pipe"],
      shell: command.shell,
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.on("error", (error) => resolve({ code: -1, output: error.message }));
    child.on("close", (code) => resolve({ code: code ?? -1, output }));
  });
}

function addArgs(client: "claude" | "codex", scope: Scope, server: McpServer) {
  return [
    "mcp",
    "add",
    ...(client === "claude" ? ["--scope", scope] : []),
    NAME,
    "--",
    server.command,
    ...server.args,
  ];
}

async function viaCli(
  client: "claude" | "codex",
  scope: Scope,
  server: McpServer,
  cwd: string,
): Promise<void> {
  const add = addArgs(client, scope, server);
  const byHand = [client, ...add].map(quote).join(" ");
  const file = findExecutable(client);
  if (!file)
    throw new Error(
      `Can't find ${client} on this machine. Add the server yourself: ${byHand}`,
    );
  // A server of the same name from an earlier pairing would make `add` fail.
  await run(
    file,
    ["mcp", "remove", ...(client === "claude" ? ["--scope", scope] : []), NAME],
    cwd,
  );
  const added = await run(file, add, cwd);
  if (added.code !== 0)
    throw new Error(
      `${client} mcp add failed${added.output.trim() ? `: ${added.output.trim().split("\n").slice(-3).join(" ")}` : ""}. Add the server yourself: ${byHand}`,
    );
}

/** Merges the server into `~/.cursor/mcp.json`, or `<cwd>/.cursor/mcp.json` for a project, keeping other entries. */
function intoCursor(scope: Scope, server: McpServer, cwd: string): void {
  const file = join(
    scope === "project" ? cwd : homedir(),
    ".cursor",
    "mcp.json",
  );
  let config: { mcpServers?: Record<string, unknown> } = {};
  let text: string | undefined;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    text = undefined;
  }
  if (text?.trim()) {
    try {
      config = JSON.parse(text) as typeof config;
    } catch {
      throw new Error(
        `${file} isn't JSON, so it was left as it is. Add the issueyard server to it yourself.`,
      );
    }
  }
  config.mcpServers = {
    ...config.mcpServers,
    [NAME]: { command: server.command, args: server.args },
  };
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
}

/** Adds the bridge to the client's configuration; throws with what to run by hand. */
export async function install(
  client: Client,
  scope: Scope,
  server: McpServer,
  cwd = process.cwd(),
): Promise<void> {
  if (client === "cursor") intoCursor(scope, server, cwd);
  else await viaCli(client, scope, server, cwd);
}
