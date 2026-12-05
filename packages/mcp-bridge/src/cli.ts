/**
 * `ticket-landia-mcp` (10 "The bridge"): `pair` authorizes this machine for
 * one workspace, `serve` is a stdio MCP server any MCP client starts.
 */
import { createInterface } from "node:readline";
import {
  agentCrypto,
  AgentClient,
  claimPairing,
  CLIENT_NAME,
  CLIENT_VERSION,
  apiBase,
  fingerprint,
  loadConnection,
  pairedWorkspaces,
  pollPairing,
  saveConnection,
  updateRequired,
  type StoreOptions,
} from "../../agent-client/src/index.js";
import { serveStdio } from "./serve.js";

type Flags = Record<string, string | true>;

function parse(argv: string[]): { positional: string[]; flags: Flags } {
  const positional: string[] = [];
  const flags: Flags = {};
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (!arg.startsWith("--")) {
      positional.push(arg);
      continue;
    }
    const equals = arg.indexOf("=");
    const name = equals < 0 ? arg.slice(2) : arg.slice(2, equals);
    const next = argv[index + 1];
    if (equals >= 0) flags[name] = arg.slice(equals + 1);
    else if (next !== undefined && !next.startsWith("--")) {
      flags[name] = next;
      index++;
    } else flags[name] = true;
  }
  return { positional, flags };
}

const text = (flags: Flags, name: string) => {
  const value = flags[name];
  return typeof value === "string" ? value : undefined;
};

const USAGE = `Usage:
  ticket-landia-mcp pair <server URL> [--workspace <slug>]
  ticket-landia-mcp serve [--workspace <slug>] [--project <key>] [--label <text>]`;

async function ask(question: string): Promise<string> {
  const lines = createInterface({ input: process.stdin, terminal: false });
  process.stderr.write(question);
  for await (const line of lines) {
    lines.close();
    return line.trim();
  }
  return "";
}

async function pair(
  url: string | undefined,
  flags: Flags,
  options: StoreOptions,
): Promise<number> {
  if (!url) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  let base: string;
  try {
    base = apiBase(url);
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    return 1;
  }
  const outdated = await updateRequired(url);
  if (outdated) {
    process.stderr.write(`${outdated}\n`);
    return 1;
  }
  process.stderr.write(`Pairing with ${new URL(base).origin}\n`);
  const code = (
    text(flags, "code") ?? (await ask("Pairing code from ticket-landia: "))
  ).toUpperCase();
  const { crypto, keys } = await agentCrypto();
  process.stderr.write(
    `This agent's key fingerprint is ${fingerprint(crypto.did)}. Check that ticket-landia shows the same before you approve.\n`,
  );
  const claimed = await claimPairing(url, {
    code,
    did: crypto.did,
    client: CLIENT_NAME,
    clientVersion: CLIENT_VERSION,
  }).catch(() => ({ error: `Can't reach ${url}.`, status: 0 }));
  if ("error" in claimed) {
    process.stderr.write(`${claimed.error}\n`);
    return 1;
  }
  process.stderr.write(
    "Waiting for approval in ticket-landia (Settings → Agents)…\n",
  );
  const interval = Number(text(flags, "poll-ms") ?? 2000);
  const deadline = Date.now() + 10 * 60 * 1000;
  for (;;) {
    const poll = await pollPairing(url, claimed.pairingId).catch(() => ({
      status: "pending" as const,
    }));
    if (poll.status === "approved") {
      if (
        text(flags, "workspace") &&
        poll.workspace.slug !== text(flags, "workspace")
      ) {
        process.stderr.write(
          `The approved workspace is ${poll.workspace.slug}, not ${text(flags, "workspace")}.\n`,
        );
        return 1;
      }
      const stored = await saveConnection(
        options,
        {
          serverUrl: url,
          workspace: poll.workspace,
          agentId: poll.agentId,
          address: poll.address,
          access: poll.access,
          projects: poll.projects,
          pairedAt: new Date().toISOString(),
        },
        keys,
      );
      const project = poll.projects[0]?.key;
      const config = {
        mcpServers: {
          "ticket-landia": {
            command: "npx",
            args: [
              "-y",
              "ticket-landia-mcp",
              "serve",
              "--workspace",
              poll.workspace.slug,
              ...(project ? ["--project", project] : []),
            ],
          },
        },
      };
      process.stderr.write(
        `Paired with ${poll.workspace.name} as a ${poll.access} agent. The key is ${stored.keychain ? "in the OS keychain" : `in ${stored.path}`}.\nAdd this to the project's MCP configuration (.mcp.json):\n`,
      );
      process.stdout.write(`${JSON.stringify(config, null, 2)}\n`);
      return 0;
    }
    if (
      poll.status === "rejected" ||
      poll.status === "expired" ||
      Date.now() > deadline
    ) {
      process.stderr.write(
        poll.status === "rejected"
          ? "The member rejected this pairing.\n"
          : "The pairing code expired. Start a new pairing in ticket-landia.\n",
      );
      return 1;
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

async function serve(flags: Flags, options: StoreOptions): Promise<number> {
  const paired = pairedWorkspaces(options);
  const slug =
    text(flags, "workspace") ?? (paired.length === 1 ? paired[0] : undefined);
  if (!slug) {
    process.stderr.write(
      paired.length === 0
        ? "This machine isn't paired with a workspace. Run ticket-landia-mcp pair first.\n"
        : `Paired with ${paired.join(", ")}: name one with --workspace.\n`,
    );
    return 2;
  }
  const connection = loadConnection(options, slug);
  if (!connection) {
    process.stderr.write(
      `This machine isn't paired with ${slug}. Run ticket-landia-mcp pair.\n`,
    );
    return 2;
  }
  const outdated = await updateRequired(connection.serverUrl);
  if (outdated) {
    process.stderr.write(`${outdated}\n`);
    return 1;
  }
  const client = await AgentClient.open(options, connection);
  await serveStdio(client, {
    project: text(flags, "project"),
    label: text(flags, "label")?.slice(0, 80),
  });
  return 0;
}

export async function main(argv: string[]): Promise<number> {
  const { positional, flags } = parse(argv);
  const options: StoreOptions = { configDir: text(flags, "config-dir") };
  switch (positional[0]) {
    case "pair":
      return pair(positional[1], flags, options);
    case "serve":
      return serve(flags, options);
    default:
      process.stderr.write(`${USAGE}\n`);
      return positional[0] === "help" || flags.help ? 0 : 2;
  }
}
