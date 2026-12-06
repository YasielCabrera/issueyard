// The runner's side of the topology layer: the Renown double that every
// service of tests/topology/compose.yaml reads, the hosted Switchboard's bot
// signed in through `ph login`, and the two desktops claimed and delegated
// through their first-run routes. One world per process, built on first use.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostKeyRoute } from "../desktop/switchboard-client.ts";
import {
  RenownDouble,
  testWallet,
  type TestIdentity,
} from "../harness/renown/index.ts";
import {
  CLIENT_VERSION,
  CLIENT_VERSION_HEADER,
} from "../../packages/agent-client/src/version.ts";

const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set; run tests/topology/run.sh`);
  return value;
};

const RENOWN_PORT = 3100;
const HOSTED_DATA = "/hosted";
const PH_CLI = "/work/node_modules/.bin/ph-cli";
const DESKTOP_CONNECT_ORIGIN = "http://127.0.0.1:6879";

export type Desktop = {
  name: string;
  url: string;
  owner: TestIdentity;
};

export type World = {
  renown: RenownDouble;
  homeUrl: string;
  /** The key the hosted Switchboard was signed in with, from `ph login --show-did`. */
  hostedBotKey: string;
  operator: TestIdentity;
  desktops: { a: Desktop; b: Desktop };
  /** The index subgraph of the hosted Switchboard, called with `caller`'s token. */
  hosted<T = Record<string, unknown>>(
    caller: TestIdentity,
    query: string,
    variables?: Record<string, unknown>,
  ): Promise<{ data: T | null; errors: { message: string }[] }>;
};

/** Polls `read` until it returns a value, or throws with `what` after `ms`. */
export async function eventually<T>(
  what: string,
  read: () => Promise<T | undefined | null | false>,
  ms = 60_000,
): Promise<T> {
  const deadline = Date.now() + ms;
  let last: Error | undefined;
  while (Date.now() < deadline) {
    try {
      const value = await read();
      if (value) return value;
    } catch (error) {
      last = error as Error;
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${what} did not happen in ${ms} ms: ${last?.message ?? ""}`);
}

function run(
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(PH_CLI, args, options);
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    child.stderr.on("data", (chunk: Buffer) => (output += chunk.toString()));
    const timer = setTimeout(() => child.kill("SIGTERM"), 90_000);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output });
    });
  });
}

/**
 * `ph login` for the hosted bot, as 15 "Signing in a hosted bot" has the
 * operator run it: the stub browser is the person who opens the console page
 * and approves the CLI's key with the bot's wallet.
 */
async function signInHostedBot(renown: RenownDouble, botName: string) {
  const bin = "/tmp/topology-bin";
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    join(bin, "xdg-open"),
    `#!/bin/sh
exec node -e '
const u = new URL(process.argv[1]);
fetch(u.origin + "/console", { method: "POST", body: new URLSearchParams({
  session: u.searchParams.get("session") ?? "",
  connect: u.searchParams.get("connect") ?? "",
  account: ${JSON.stringify(botName)},
}) }).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1));
' "$1"
`,
  );
  chmodSync(join(bin, "xdg-open"), 0o755);
  const loginEnv = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH ?? ""}`,
    PH_USER_DATA_DIR: HOSTED_DATA,
  };
  const login = await run(
    ["login", "--renown-url", renown.url, "--timeout", "60"],
    { cwd: HOSTED_DATA, env: loginEnv },
  );
  if (login.code !== 0) {
    throw new Error(`ph login failed (${login.code}): ${login.output}`);
  }
  const shown = await run(["login", "--show-did", "--renown-url", renown.url], {
    cwd: HOSTED_DATA,
    env: loginEnv,
  });
  const did = /did:key:\S+/.exec(shown.output)?.[0];
  if (!did)
    throw new Error(`ph login --show-did printed no key: ${shown.output}`);
  return did;
}

async function claimDesktop(
  renown: RenownDouble,
  name: string,
  url: string,
  owner: TestIdentity,
): Promise<Desktop> {
  await eventually(
    `${name} ready`,
    async () => (await fetch(`${url}/ready`)).ok,
    240_000,
  );
  const token = await owner.bearerToken();
  const claimed = await fetch(`${url}/api/ticket-landia/bootstrap/claim`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      origin: DESKTOP_CONNECT_ORIGIN,
    },
  });
  if (claimed.status !== 200) {
    throw new Error(`${name} claim answered ${claimed.status}`);
  }
  const started = await hostKeyRoute(
    url,
    token,
    "start",
    DESKTOP_CONNECT_ORIGIN,
  );
  await renown.approveConsole(started.body.approveUrl ?? "", owner.name);
  await eventually(
    `${name} host key delegated`,
    async () =>
      (await hostKeyRoute(url, token, "status")).body.state === "delegated",
    60_000,
  );
  return { name, url, owner };
}

async function build(): Promise<World> {
  const homeUrl = env("TOPOLOGY_HOME_URL");
  const renown = await RenownDouble.start({
    host: "0.0.0.0",
    port: RENOWN_PORT,
    publicUrl: `http://renown:${RENOWN_PORT}`,
  });
  const botName = "topology-bot";
  renown.account(botName);
  renown.account("alice");
  const operator = await renown.identity("topology-operator", "user");
  const owner = await renown.identity("alice", "user");

  const hostedBotKey = await signInHostedBot(renown, botName);
  writeFileSync(
    join(HOSTED_DATA, "provision.env"),
    [
      `ADMINS=${operator.address}`,
      `PH_PRIVACY_DEPLOYMENT_SECRET=${randomBytes(32).toString("base64")}`,
      `TICKET_LANDIA_TOKEN_KEY=${randomBytes(32).toString("base64")}`,
      `PH_ATTACHMENT_URL_SIGNING_SECRET=${randomBytes(48).toString("base64")}`,
      "",
    ].join("\n"),
  );
  await eventually(
    "the hosted Switchboard ready behind Caddy",
    async () => (await fetch(`${homeUrl}/ready`)).ok,
    300_000,
  );

  const [a, b] = await Promise.all([
    claimDesktop(renown, "desktop-a", env("TOPOLOGY_DESKTOP_A_URL"), owner),
    claimDesktop(renown, "desktop-b", env("TOPOLOGY_DESKTOP_B_URL"), owner),
  ]);

  return {
    renown,
    homeUrl,
    hostedBotKey,
    operator,
    desktops: { a, b },
    async hosted<T>(caller: TestIdentity, query: string, variables = {}) {
      const response = await fetch(`${homeUrl}/graphql/ticket-landia`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [CLIENT_VERSION_HEADER]: CLIENT_VERSION,
          authorization: `Bearer ${await caller.bearerToken()}`,
        },
        body: JSON.stringify({ query, variables }),
      });
      const body = (await response.json()) as {
        data?: unknown;
        errors?: { message: string }[];
      };
      return {
        data: (body.data ?? null) as T | null,
        errors: body.errors ?? [],
      };
    },
  };
}

let world: Promise<World> | undefined;

/** The topology, built once per process. */
export function topologyWorld(): Promise<World> {
  world ??= build();
  return world;
}

export { testWallet };
