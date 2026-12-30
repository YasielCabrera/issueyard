// The runner's side of the topology layer: the Renown double that every
// service of tests/topology/compose.yaml reads, the hosted Switchboard's bot
// signed in through `ph login`, and the two desktops claimed and delegated
// through their first-run routes. One world per process, built on first use.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { claimAndDelegate } from "../desktop/switchboard-client.ts";
import {
  CONSOLE_STUB,
  RenownDouble,
  type TestIdentity,
} from "../harness/renown/index.ts";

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
  url: string;
  owner: TestIdentity;
};

export type World = {
  renown: RenownDouble;
  homeUrl: string;
  /** The key the hosted Switchboard was signed in with, from `ph login --show-did`. */
  hostedBotKey: string;
  desktops: { a: Desktop; b: Desktop };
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
  writeFileSync(join(bin, "xdg-open"), CONSOLE_STUB);
  chmodSync(join(bin, "xdg-open"), 0o755);
  const loginEnv = {
    ...process.env,
    BOT_ACCOUNT: botName,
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
  const stack = { switchboardUrl: url, connectUrl: DESKTOP_CONNECT_ORIGIN };
  await claimAndDelegate(stack, renown, owner, name);
  return { url, owner };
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
      `ISSUEYARD_TOKEN_KEY=${randomBytes(32).toString("base64")}`,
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
    desktops: { a, b },
  };
}

let world: Promise<World> | undefined;

/** The topology, built once per process. */
export function topologyWorld(): Promise<World> {
  world ??= build();
  return world;
}
