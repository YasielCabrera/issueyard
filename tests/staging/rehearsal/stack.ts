// The rehearsal: the reference deployment of deploy/compose.yaml on this
// machine, with Caddy's own CA, a local S3 API for the bucket and the Renown double
// (run in this process, reached by the containers as host.docker.internal).
// It is what stands in for B2-B5 until a real deployment exists, so the world
// it builds is a rehearsal and a pass on it is never recorded as staging.
import { randomBytes } from "node:crypto";
import dns from "node:dns";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createServer } from "node:http";
import tls from "node:tls";
import {
  RenownDouble,
  testWallet,
  type TestIdentity,
} from "../../harness/renown/index.ts";
import { run, type Run } from "../env.ts";
import { composeArgs } from "./compose-line.ts";

const root = path.resolve(import.meta.dirname, "../../..");
const DOMAINS = ["home", "app", "s3"].map((name) => `${name}.rehearsal.test`);
const RENOWN_PORT = 3100;
const ALERT_PORT = 3101;
const RENOWN_URL = `http://host.docker.internal:${RENOWN_PORT}`;

export const compose = (args: string[], timeoutMs = 600_000): Promise<Run> =>
  run("docker", [...composeArgs, ...args], {
    timeoutMs,
    env: { COMPOSE_ANSI: "never" },
  });

function mustSucceed(what: string, result: Run): string {
  if (result.code !== 0) {
    throw new Error(
      `${what} failed (${result.code}): ${result.output.slice(-2000)}`,
    );
  }
  return result.output;
}

/** The names of the rehearsal resolve to this machine, where Caddy publishes 443. */
function resolveRehearsalNames() {
  const original = dns.lookup;
  const local = new Set([...DOMAINS, "host.docker.internal"]);
  dns.lookup = ((host: string, options: unknown, callback?: unknown) => {
    const done = (typeof options === "function" ? options : callback) as (
      error: Error | null,
      address: unknown,
      family?: number,
    ) => void;
    const all =
      typeof options === "object" && (options as { all?: boolean }).all;
    if (!local.has(host)) {
      return (original as (...args: unknown[]) => unknown)(
        host,
        options,
        callback,
      );
    }
    if (all) done(null, [{ address: "127.0.0.1", family: 4 }]);
    else done(null, "127.0.0.1", 4);
    return undefined;
  }) as typeof dns.lookup;
}

/** `deploy/.env.example`, filled in as an operator would: every blank answered. */
function writeEnv(
  values: Record<string, string>,
  extra: Record<string, string>,
) {
  const lines = readFileSync(
    path.join(root, "deploy/.env.example"),
    "utf8",
  ).split("\n");
  const used = new Set<string>();
  const filled = lines.map((line) => {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!match) return line;
    const [, key, current] = match;
    used.add(key);
    if (key in values) return `${key}=${values[key]}`;
    if (current === "")
      throw new Error(
        `deploy/.env.example leaves ${key} blank and the rehearsal doesn't set it`,
      );
    return line;
  });
  for (const [key, value] of Object.entries(extra))
    filled.push(`${key}=${value}`);
  writeFileSync(path.join(root, "deploy/.env"), `${filled.join("\n")}\n`);
}

const STUB = `#!/bin/sh
exec node -e '
const u = new URL(process.argv[1]);
fetch(u.origin + "/console", { method: "POST", body: new URLSearchParams({
  session: u.searchParams.get("session") ?? "",
  connect: u.searchParams.get("connect") ?? "",
  account: process.env.BOT_ACCOUNT,
}) }).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1));
' "$1"
`;

/**
 * 15 "Signing in a hosted bot", as the operator does it, except that the
 * browser is a stub that approves the CLI's key for `account` on the double.
 * With `fresh`, the volume's keypair is deleted first, so the bot is new.
 */
export async function signInBot(
  account: string,
  fresh: boolean,
): Promise<string> {
  const script = `
set -e
export HOME=/tmp PH_USER_DATA_DIR=/data
${fresh ? "rm -rf /data/.ph" : ""}
mkdir -p /data/.stub /data/.ph
printf '%s' "$STUB" > /data/.stub/xdg-open
chmod +x /data/.stub/xdg-open
cd /data
export PATH=/data/.stub:$PATH BROWSER=/data/.stub/xdg-open
grep -q credential /data/.ph/.renown.json 2>/dev/null || /app/node_modules/.bin/ph-cli login --renown-url "$RENOWN" --timeout 90
/app/node_modules/.bin/ph-cli login --show-did --renown-url "$RENOWN"
rm -rf /data/.stub
chown -R 1000:1000 /data/.ph
chmod 600 /data/.ph/.keypair.json /data/.ph/.renown.json
`;
  const output = mustSucceed(
    `ph login as ${account}`,
    await compose([
      "run",
      "--rm",
      "--no-deps",
      "--user",
      "root",
      "--entrypoint",
      "sh",
      "-e",
      `BOT_ACCOUNT=${account}`,
      "-e",
      `RENOWN=${RENOWN_URL}`,
      "-e",
      `STUB=${STUB}`,
      "switchboard",
      "-c",
      script,
    ]),
  );
  const did = /did:key:\S+/.exec(output)?.[0];
  if (!did)
    throw new Error(
      `ph login --show-did printed no key: ${output.slice(-500)}`,
    );
  return did;
}

export type RehearsalWorld = {
  homeUrl: string;
  renown: RenownDouble;
  identities: Record<"operator" | "allowed" | "other", TestIdentity>;
  botKey: string;
  /** The alerts the destination received (B5's stand-in: a listener in this process). */
  delivered: { rule: string; at: string; detail: string }[];
};

export async function eventually<T>(
  what: string,
  read: () => Promise<T | undefined | null | false>,
  ms = 60_000,
): Promise<T> {
  const deadline = Date.now() + ms;
  let last = "";
  while (Date.now() < deadline) {
    try {
      const value = await read();
      if (value) return value;
    } catch (error) {
      last = (error as Error).message;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`${what} did not happen in ${ms} ms ${last}`);
}

export async function startRehearsal(): Promise<RehearsalWorld> {
  resolveRehearsalNames();
  const renown = await RenownDouble.start({
    host: "0.0.0.0",
    port: RENOWN_PORT,
    publicUrl: RENOWN_URL,
  });
  renown.account("staging-bot");
  const identities = {
    operator: await renown.identity("staging-operator", "user"),
    allowed: await renown.identity("staging-allowed", "user"),
    other: await renown.identity("staging-other", "user"),
  };
  const delivered: RehearsalWorld["delivered"] = [];
  createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString()));
    request.on("end", () => {
      try {
        delivered.push(JSON.parse(body) as RehearsalWorld["delivered"][number]);
      } catch {
        // not an alert
      }
      response.end("ok");
    });
  }).listen(ALERT_PORT, "0.0.0.0");
  const homeUrl = `https://${DOMAINS[0]}`;
  const secret = (bytes: number) => randomBytes(bytes).toString("base64");
  writeEnv(
    {
      POSTGRES_PASSWORD: "rehearsal",
      HOME_DOMAIN: DOMAINS[0],
      APP_DOMAIN: DOMAINS[1],
      PUBLIC_URL: homeUrl,
      PH_SWITCHBOARD_PUBLIC_URL: homeUrl,
      ADMINS: identities.operator.address,
      PH_ATTACHMENT_S3_ENDPOINT: `https://${DOMAINS[2]}`,
      PH_ATTACHMENT_S3_BUCKET: "ticket-landia",
      PH_ATTACHMENT_S3_ACCESS_KEY_ID: "rehearsal",
      PH_ATTACHMENT_S3_SECRET_ACCESS_KEY: randomBytes(12).toString("hex"),
      PH_PRIVACY_DEPLOYMENT_SECRET: secret(32),
      TICKET_LANDIA_ALLOWED_ACCOUNTS: identities.allowed.address,
      TICKET_LANDIA_ALLOWED_ORIGINS: `https://${DOMAINS[1]}`,
      TICKET_LANDIA_TOKEN_KEY: secret(32),
      TICKET_LANDIA_CONNECT_URL: `https://${DOMAINS[1]}`,
    },
    {
      S3_DOMAIN: DOMAINS[2],
      CADDY_GLOBAL_OPTION: "local_certs",
      NODE_EXTRA_CA_CERTS: "/ca/root.crt",
      CADDY_ROOT_CERT: "./rehearsal/caddy-root.crt",
      PH_ATTACHMENT_S3_FORCE_PATH_STYLE: "true",
      RENOWN_URL,
      ALERT_WEBHOOK_URL: `http://host.docker.internal:${ALERT_PORT}/alerts`,
    },
  );

  mustSucceed(
    "compose up (services without the Switchboard)",
    await compose([
      "up",
      "-d",
      "--no-build",
      "--no-deps",
      "postgres",
      "caddy",
      "s3",
    ]),
  );
  const rootCrt = path.join(root, "deploy/rehearsal/caddy-root.crt");
  await eventually(
    "Caddy's root certificate",
    async () =>
      (
        await compose(
          ["cp", "caddy:/data/caddy/pki/authorities/local/root.crt", rootCrt],
          30_000,
        )
      ).code === 0,
    60_000,
  );
  tls.setDefaultCACertificates([
    ...tls.getCACertificates("default"),
    readFileSync(rootCrt, "utf8"),
  ]);

  const botKey = await signInBot("staging-bot", false);
  // A double that started after the login has no credential for the key the volume holds.
  await renown.issue(testWallet("staging-bot"), botKey, "ticket-landia-bot");
  mustSucceed(
    "compose up",
    await compose([
      "up",
      "-d",
      "--no-build",
      "switchboard",
      "connect",
      "caddy",
      "s3",
      "backup",
      "monitor",
    ]),
  );
  await eventually(
    "the hosted Switchboard ready behind Caddy",
    async () => (await fetch(`${homeUrl}/ready`)).ok,
    300_000,
  );
  return { homeUrl, renown, identities, botKey, delivered };
}
