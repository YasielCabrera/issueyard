/**
 * `issueyard-mcp` (10 "The bridge"): `pair` gives this machine an agent key
 * on a server, which the member lets work in one or more workspaces; `serve`
 * is a stdio MCP server for one of them, which any MCP client starts, and
 * offers `iy_pair` while the machine isn't paired for it.
 */
import { constants } from "node:os";
import { resolve } from "node:path";
import {
  AgentClient,
  apiBase,
  loadConnections,
  loadWorkspace,
  pairedWorkspaces,
  refreshWorkspaces,
  updateRequired,
  type StoreOptions,
} from "../../agent-client/src/index.js";
import {
  approveHint,
  defaultLabel,
  mcpServer,
  openLink,
  openPairing,
  saveApproved,
  waitForApproval,
} from "./flow.js";
import { CLIENTS, install, isClient } from "./install.js";
import { PairingTools } from "./pairing-tools.js";
import { conversationOf, keptStore } from "./kept-store.js";
import {
  clientTools,
  PENDING_WAIT_MS,
  serveStdio,
  type ToolSource,
} from "./serve.js";

type Flags = Record<string, string | true>;
/** Every value of a flag given more than once, such as `--attachment-dir`. */
type Repeated = Record<string, string[]>;

function parse(argv: string[]): {
  positional: string[];
  flags: Flags;
  repeated: Repeated;
} {
  const positional: string[] = [];
  const flags: Flags = {};
  const repeated: Repeated = {};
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
    const value = flags[name];
    if (typeof value === "string") (repeated[name] ??= []).push(value);
  }
  return { positional, flags, repeated };
}

const text = (flags: Flags, name: string) => {
  const value = flags[name];
  return typeof value === "string" ? value : undefined;
};

const USAGE = `Usage:
  issueyard-mcp pair <server URL> [--code <CODE>] [--label <text>]
                     [--install claude|codex|cursor] [--scope user|project]
                     [--workspace <slug>] [--project <key>] [--no-open] [--json]
  issueyard-mcp serve [--workspace <slug>] [--lock-workspace] [--project <key>]
                      [--label <text>] [--server <URL>] [--attachment-dir <dir>]...`;

/** The desktop app's Switchboard, which `serve` pairs with when it names no server. */
const DEFAULT_SERVER = "http://127.0.0.1:7879";

type BridgeEvent = { event: string; [field: string]: unknown };

/** Human text on stderr; with `--json`, one event per line on stdout and nothing else there. */
function reporter(json: boolean) {
  const say = (line: string) => process.stderr.write(`${line}\n`);
  const emit = (event: BridgeEvent) => {
    if (json) process.stdout.write(`${JSON.stringify(event)}\n`);
  };
  return {
    json,
    say,
    emit,
    fail(message: string, code = 1): number {
      say(message);
      emit({ event: "failed", message });
      return code;
    },
  };
}

const describe = (
  workspaces: { name: string; slug: string; access: string }[],
) =>
  workspaces
    .map(
      (workspace) =>
        `${workspace.name} (${workspace.slug}, ${workspace.access})`,
    )
    .join(", ");

async function pair(
  url: string | undefined,
  flags: Flags,
  options: StoreOptions,
): Promise<number> {
  const out = reporter(flags.json === true);
  if (!url) return out.fail(USAGE, 2);
  const client = text(flags, "install");
  const scope = text(flags, "scope") ?? "user";
  if (client !== undefined && !isClient(client))
    return out.fail("--install takes claude, codex or cursor.", 2);
  if (scope !== "user" && scope !== "project")
    return out.fail("--scope takes user or project.", 2);
  if (client === "codex" && scope === "project")
    return out.fail(
      "Codex reads MCP servers from your user configuration only: leave out --scope project.",
      2,
    );
  let base: string;
  try {
    base = apiBase(url);
  } catch (error) {
    return out.fail((error as Error).message);
  }
  const outdated = await updateRequired(url);
  if (outdated) return out.fail(outdated);
  out.say(`Pairing with ${new URL(base).origin}`);
  const label =
    text(flags, "label")?.trim().slice(0, 80) ||
    defaultLabel(client ? CLIENTS[client] : undefined);
  const opened = await openPairing(url, { code: text(flags, "code"), label });
  if ("error" in opened) return out.fail(opened.error);
  const { started } = opened;
  if (started) {
    out.emit({
      event: "started",
      pairingId: opened.pairingId,
      code: started.code,
      expiresAt: started.expiresAt,
      approveUrl: started.link,
      approval: started.approval,
    });
    if (started.approval === "code") out.say(`Pairing code: ${started.code}`);
    out.say(approveHint(started));
  }
  out.emit({
    event: "fingerprint",
    fingerprint: opened.fingerprint,
    pairingId: opened.pairingId,
  });
  out.say(
    `This agent's key fingerprint is ${opened.fingerprint}. Check that Issueyard shows the same before you approve.`,
  );
  if (started?.link && flags["no-open"] !== true) openLink(started.link);
  out.say(
    started?.approval === "device"
      ? "Waiting for approval in Issueyard…"
      : "Waiting for approval in Issueyard (Settings → Your agents)…",
  );
  const poll = await waitForApproval(url, opened.pairingId, {
    intervalMs: Number(text(flags, "poll-ms") ?? 2000),
  });
  if (poll.status === "rejected")
    return out.fail("The member rejected this pairing.");
  if (poll.status !== "approved")
    return out.fail(
      started
        ? "The pairing code expired. Run issueyard-mcp pair again."
        : "The pairing code expired. Start a new pairing in Issueyard.",
    );
  const stored = await saveApproved(options, url, poll, opened.keys);
  const granted = poll.workspaces;
  const named = text(flags, "workspace");
  const only = granted.length === 1 ? granted[0].slug : undefined;
  const project = text(flags, "project");
  const server = (workspace: string | undefined) =>
    mcpServer({ workspace, project, configDir: options.configDir });
  const config = { mcpServers: { issueyard: server(named ?? only) } };
  out.emit({
    event: "paired",
    agentId: poll.agentId,
    workspaces: granted.map(({ slug, name, access }) => ({
      slug,
      name,
      access,
    })),
    keychain: stored.keychain,
    path: stored.path,
    config,
  });
  out.say(
    `Paired. This agent may work in ${describe(granted)}. The key is ${stored.keychain ? "in the OS keychain" : `in ${stored.path}`}.`,
  );
  if (named && !granted.some((workspace) => workspace.slug === named))
    out.say(
      `Issueyard didn't grant this agent ${named}, so serve won't work there.`,
    );
  if (!client || !out.json) {
    out.say(
      `MCP configuration for a project (.mcp.json)${(named ?? only) ? "" : ", with <slug> replaced by the workspace the project uses"}:`,
    );
    if (!out.json) process.stdout.write(`${JSON.stringify(config, null, 2)}\n`);
  }
  if (!client) return 0;
  const workspace = named ?? only ?? granted[0]?.slug;
  const others = granted.filter((entry) => entry.slug !== workspace);
  if (workspace && others.length > 0)
    out.say(
      `Adding the server with --workspace ${workspace}${named ? "" : ", the first workspace granted"}. Its tools reach ${describe(others)} too: a call names one with the workspace argument.`,
    );
  try {
    await install(client, scope, server(workspace));
  } catch (error) {
    const message = (error as Error).message;
    out.say(message);
    out.emit({ event: "install_failed", client, message });
    return 1;
  }
  out.emit({ event: "installed", client, scope });
  out.say(
    `Added issueyard to ${CLIENTS[client]} (${scope} scope). Restart ${CLIENTS[client]}, or reload its MCP servers, to load it.`,
  );
  return 0;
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

async function serve(
  flags: Flags,
  repeated: Repeated,
  options: StoreOptions,
): Promise<number> {
  if (flags["attachment-dir"] === true) {
    process.stderr.write(`--attachment-dir takes a directory.\n${USAGE}\n`);
    return 2;
  }
  const attachmentDirs = (repeated["attachment-dir"] ?? []).map((dir) =>
    resolve(dir),
  );
  const context = {
    project: text(flags, "project"),
    label: text(flags, "label")?.slice(0, 80),
  };
  const named = text(flags, "workspace");
  const settings = {
    lockWorkspace: flags["lock-workspace"] === true,
    attachmentDirs,
  };
  const server = text(flags, "server") ?? DEFAULT_SERVER;
  let origin: string;
  try {
    origin = new URL(apiBase(server)).origin;
  } catch (error) {
    process.stderr.write(`${(error as Error).message}\n`);
    return 1;
  }
  // Pairing again would replace this machine's key for the server, and with
  // it the agent's other workspaces, so iy_pair is only for a server without one.
  const hasKey = loadConnections(options).some(
    (connection) => new URL(connection.serverUrl).origin === origin,
  );
  const pairing = async (reason: string) => {
    process.stderr.write(
      `${reason} Serving iy_pair, which pairs this machine with ${server}.\n`,
    );
    await serveUntilSignal(
      new PairingTools({
        server,
        options,
        workspace: named,
        open: flags["no-open"] !== true,
        pollMs: Number(text(flags, "poll-ms") ?? 2000),
        context,
        settings,
      }),
    );
    return 0;
  };
  const paired = pairedWorkspaces(options);
  if (paired.length === 0)
    return pairing("This machine isn't paired with Issueyard yet.");
  const slug = named ?? (paired.length === 1 ? paired[0] : undefined);
  if (!slug) {
    process.stderr.write(
      `This agent may work in ${paired.join(", ")}: name one with --workspace.\n`,
    );
    return 2;
  }
  const found = await findWorkspace(options, slug);
  if (!found) {
    if (!hasKey)
      return pairing(`This machine's agents may not work in ${slug}.`);
    process.stderr.write(
      `This machine's agent for ${origin} may not work in ${slug}. Add the workspace to the agent in Settings → Your agents; it needs no new pairing.\n`,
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
    settings,
  );
  await serveUntilSignal(clientTools(client, context), (mcpClient) => {
    const conversation = conversationOf({
      env: process.env,
      client: mcpClient,
      serverUrl: found.connection.serverUrl,
      workspace: found.workspace.slug,
    });
    return conversation === null ? undefined : keptStore(options, conversation);
  });
  return 0;
}

const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"] as const;

/** How long a bridge whose client closed it may take to exit by itself. */
const EXIT_GRACE_MS = 500;

/**
 * Serves stdio until the client closes it or a signal stops the bridge. It
 * lets running calls end for PENDING_WAIT_MS. After that no request still
 * open, such as a keepalive to a server that doesn't answer, holds the exit.
 */
async function serveUntilSignal(
  source: ToolSource,
  storeFor?: NonNullable<Parameters<typeof serveStdio>[1]>["keptStore"],
): Promise<void> {
  const stop = new AbortController();
  let caught: (typeof SIGNALS)[number] | undefined;
  const onSignal = (signal: (typeof SIGNALS)[number]) => {
    caught = signal;
    stop.abort();
    setTimeout(
      () => process.exit(128 + constants.signals[signal]),
      PENDING_WAIT_MS + 2_000,
    ).unref();
  };
  for (const signal of SIGNALS) process.once(signal, onSignal);
  await serveStdio(source, { signal: stop.signal, keptStore: storeFor });
  for (const signal of SIGNALS) process.off(signal, onSignal);
  if (caught) process.exit(128 + constants.signals[caught]);
  setTimeout(() => process.exit(), EXIT_GRACE_MS).unref();
}

export async function main(argv: string[]): Promise<number> {
  const { positional, flags, repeated } = parse(argv);
  const options: StoreOptions = { configDir: text(flags, "config-dir") };
  switch (positional[0]) {
    case "pair":
      return pair(positional[1], flags, options);
    case "serve":
      return serve(flags, repeated, options);
    default:
      process.stderr.write(`${USAGE}\n`);
      return positional[0] === "help" || flags.help ? 0 : 2;
  }
}
