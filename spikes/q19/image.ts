// Spike Q19, image part: does an image that runs `ph run switchboard` with
// this repository's host files and plugins start and serve /graphql?
// Run: pnpm spike:q19-image   (see README.md)
import { spawn, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { RenownDouble } from "../../tests/harness/renown/index.js";
import { REPO_ROOT } from "../../tests/harness/switchboard/index.js";
import { powerhouseVersion, shorten } from "../q02/enforced.js";
import { waitFor } from "../q03/lib.js";

const IMAGE = "ticket-landia-q19-switchboard:spike";
const VOLUME = `ticket-landia-q19-data-${process.pid}`;
const CONTAINER = `ticket-landia-q19-${process.pid}`;

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() =>
        typeof address === "object" && address
          ? resolve(address.port)
          : reject(new Error("no port")),
      );
    });
  });
}

function docker(args: string[], timeoutMs = 600_000) {
  const result = spawnSync("docker", args, {
    encoding: "utf8",
    timeout: timeoutMs,
    env: { ...process.env, DOCKER_BUILDKIT: "1" },
  });
  return {
    status: result.status,
    output: `${result.stdout}${result.stderr}`.trim(),
  };
}

const tail = (text: string, lines = 15) =>
  text.split("\n").slice(-lines).join("\n");

async function graphql(url: string, token: string | null, query: string) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
  };
  if (token) headers.authorization = `Bearer ${token}`;
  const res = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ query }),
  });
  return `${res.status} ${(await res.text()).slice(0, 200)}`;
}

const report: Record<string, unknown> = {
  question: "Q19",
  part: "image",
  powerhouse: powerhouseVersion(),
  ranAt: new Date().toISOString(),
};
const renown = await RenownDouble.start();
let log = "";
try {
  const operator = await renown.identity("q19-operator", "user");
  const member = await renown.identity("q19-member", "user");

  const phBuild = spawnSync(
    join(REPO_ROOT, "node_modules/.bin/ph-cli"),
    ["build"],
    {
      cwd: REPO_ROOT,
      encoding: "utf8",
      timeout: 600_000,
    },
  );
  report.phBuild = {
    status: phBuild.status,
    output: tail(`${phBuild.stdout}${phBuild.stderr}`, 2),
  };
  if (phBuild.status !== 0) throw new Error("ph build failed");

  const started = Date.now();
  const build = docker([
    "build",
    "--quiet",
    "-f",
    "spikes/q19/Dockerfile",
    "-t",
    IMAGE,
    REPO_ROOT,
  ]);
  report.build = {
    status: build.status,
    seconds: Math.round((Date.now() - started) / 1000),
    output: tail(build.output, 5),
  };
  if (build.status !== 0) throw new Error("docker build failed");
  const size = docker(["image", "inspect", IMAGE, "--format", "{{.Size}}"]);
  report.imageBytes = Number(size.output);

  const port = await freePort();
  // The hosted column of 15's environment table, with the Renown double for
  // Renown. The container shares the host's network so it reaches the double
  // on loopback; the Switchboard binds every interface inside it.
  const env = {
    RENOWN_URL: renown.url,
    AUTH_ENABLED: "true",
    RESOLVE_CALLER_IDENTITY: "true",
    DOCUMENT_PERMISSIONS_ENABLED: "true",
    DEFAULT_PROTECTION: "false",
    REQUIRE_AUTHENTICATED_CALLER: "true",
    REQUIRE_AUTHENTICATED_CALLER_EXEMPT_PATHS: "/health,/ready",
    ADMINS: operator.address,
    LOG_LEVEL: "info",
  };
  report.env = { ...env, RENOWN_URL: "the double", ADMINS: "the operator" };
  const envArgs = Object.entries(env).flatMap(([k, v]) => ["-e", `${k}=${v}`]);

  const migrate = docker(
    [
      "run",
      "--rm",
      "--network",
      "host",
      "-v",
      `${VOLUME}:/data`,
      ...envArgs,
      IMAGE,
      "migrate",
    ],
    300_000,
  );
  report.migrate = { status: migrate.status, output: tail(migrate.output) };

  const child = spawn("docker", [
    "run",
    "--rm",
    "--name",
    CONTAINER,
    "--network",
    "host",
    "-v",
    `${VOLUME}:/data`,
    ...envArgs,
    IMAGE,
    "--port",
    String(port),
    "--strictPort",
  ]);
  child.stdout.on("data", (chunk: Buffer) => (log += chunk.toString()));
  child.stderr.on("data", (chunk: Buffer) => (log += chunk.toString()));
  const base = `http://127.0.0.1:${port}`;
  const runStarted = Date.now();
  const ready = await waitFor(async () => {
    if (child.exitCode !== null) return `exited ${child.exitCode}`;
    const res = await fetch(`${base}/ready`).catch(() => undefined);
    return res?.status === 200 ? "ready" : undefined;
  }, 180_000);
  report.ready = {
    result: ready ?? "not ready in 180 s",
    seconds: Math.round((Date.now() - runStarted) / 1000),
  };

  if (ready === "ready") {
    const operatorToken = await operator.bearerToken();
    const memberToken = await member.bearerToken();
    const createDrive = `mutation { createEmptyDocument(documentType: "powerhouse/document-drive") { id } }`;
    report.graphql = {
      anonymous: await graphql(`${base}/graphql`, null, "{ __typename }"),
      operator: await graphql(
        `${base}/graphql`,
        operatorToken,
        "{ __typename }",
      ),
      memberWriteMutation: await graphql(
        `${base}/graphql/r`,
        memberToken,
        createDrive,
      ),
      operatorWriteMutation: await graphql(
        `${base}/graphql/r`,
        operatorToken,
        createDrive,
      ),
    };
    report.health = (await fetch(`${base}/health`)).status;
  }
  const composition = /composition: .*/.exec(log)?.[0] ?? null;
  report.pluginComposition = composition;
  report.pluginAndPackageLines = log
    .split("\n")
    .filter((line) =>
      /package|protected|refused to callers|plugin\(s\)/i.test(line),
    )
    .slice(0, 12);
} catch (error) {
  report.fatal =
    error instanceof Error ? (error.stack ?? error.message) : String(error);
} finally {
  docker(["stop", "-t", "10", CONTAINER], 60_000);
  docker(["volume", "rm", "-f", VOLUME], 60_000);
  report.logTail = tail(log, 25);
  const text = shorten(report);
  writeFileSync(join(REPO_ROOT, "spikes/q19/image-last-run.json"), `${text}\n`);
  console.log(text);
  await renown.stop().catch(() => undefined);
}
process.exit(0);
