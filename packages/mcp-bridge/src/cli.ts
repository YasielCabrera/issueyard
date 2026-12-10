/**
 * `issueyard-mcp` (10 "The bridge"): `pair` gives this machine an agent key
 * on a server, which the member lets work in one or more workspaces; `serve`
 * is a stdio MCP server for one of them, which any MCP client starts.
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
  loadConnections,
  loadWorkspace,
  pairedWorkspaces,
  pollPairing,
  refreshWorkspaces,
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
  issueyard-mcp pair <server URL>
  issueyard-mcp serve [--workspace <slug>] [--project <key>] [--label <text>]`;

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
    text(flags, "code") ?? (await ask("Pairing code from issueyard: "))
  ).toUpperCase();
  const { crypto, keys } = await agentCrypto();
  process.stderr.write(
    `This agent's key fingerprint is ${fingerprint(crypto.did)}. Check that issueyard shows the same before you approve.\n`,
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
    "Waiting for approval in issueyard (Settings → Agents)…\n",
  );
  const interval = Number(text(flags, "poll-ms") ?? 2000);
  const deadline = Date.now() + 10 * 60 * 1000;
  for (;;) {
    const poll = await pollPairing(url, claimed.pairingId).catch(() => ({
      status: "pending" as const,
    }));
    if (poll.status === "approved") {
      const stored = await saveConnection(
        options,
        {
          serverUrl: url,
          agentId: poll.agentId,
          address: poll.address,
          workspaces: poll.workspaces,
          pairedAt: new Date().toISOString(),
        },
        keys,
      );
      const first = poll.workspaces.at(0);
      const project = first?.projects.at(0)?.key;
      const config = {
        mcpServers: {
          issueyard: {
            command: "npx",
            args: [
              "-y",
              "issueyard-mcp",
              "serve",
              "--workspace",
              first?.slug ?? "<slug>",
              ...(project ? ["--project", project] : []),
            ],
          },
        },
      };
      const names = poll.workspaces
        .map(
          (workspace) =>
            `${workspace.name} (${workspace.slug}, ${workspace.access})`,
        )
        .join(", ");
      process.stderr.write(
        `Paired. This agent may work in ${names}. The key is ${stored.keychain ? "in the OS keychain" : `in ${stored.path}`}.\nAdd this to the project's MCP configuration (.mcp.json)${poll.workspaces.length > 1 ? ", with --workspace naming the workspace the project uses" : ""}:\n`,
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
          : "The pairing code expired. Start a new pairing in issueyard.\n",
      );
      return 1;
    }
    await new Promise((resolve) => setTimeout(resolve, interval));
  }
}

/** The paired workspace `slug` names, asking each server again when none lists it. */
async function findWorkspace(options: StoreOptions, slug: string) {
  const known = loadWorkspace(options, slug);
  if (known) return known;
  for (const connection of loadConnections(options)) {
    const fresh = await refreshWorkspaces(options, connection).catch(
      () => connection,
    );
    const workspace = fresh.workspaces.find((entry) => entry.slug === slug);
    if (workspace) return { connection: fresh, workspace };
  }
  return undefined;
}

async function serve(flags: Flags, options: StoreOptions): Promise<number> {
  const paired = pairedWorkspaces(options);
  const slug =
    text(flags, "workspace") ?? (paired.length === 1 ? paired[0] : undefined);
  if (!slug) {
    process.stderr.write(
      paired.length === 0
        ? "This machine isn't paired with a workspace. Run issueyard-mcp pair first.\n"
        : `This agent may work in ${paired.join(", ")}: name one with --workspace.\n`,
    );
    return 2;
  }
  const found = await findWorkspace(options, slug);
  if (!found) {
    process.stderr.write(
      `This machine's agents may not work in ${slug}. Add the workspace to the agent in Settings → Your agents, or run issueyard-mcp pair.\n`,
    );
    return 2;
  }
  const outdated = await updateRequired(found.connection.serverUrl);
  if (outdated) {
    process.stderr.write(`${outdated}\n`);
    return 1;
  }
  const client = await AgentClient.open(
    options,
    found.connection,
    found.workspace,
  );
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
