/** @module-tag slow */
// The hosted images (15 "The hosted images"): both targets of
// deploy/Dockerfile are built from this checkout, then inspected and started.
// Slow: two image builds take minutes, so only the nightly job and a local
// `pnpm test` run it. It needs Docker and skips without it.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "../..");
// TICKET_LANDIA_IMAGES_PREBUILT=<prefix> reuses images tagged <prefix>-build,
// <prefix>-switchboard and <prefix>-connect instead of building, for rerunning
// the checks on images a person just built; the default always builds.
const prebuilt = process.env.TICKET_LANDIA_IMAGES_PREBUILT;
const tag = (target: string) =>
  prebuilt
    ? `${prebuilt}-${target}`
    : `ticket-landia-${target}:test-${process.pid}`;
const containers: string[] = [];
const networks: string[] = [];
const images = ["build", "switchboard", "connect"] as const;

function docker(args: string[], timeoutMs = 120_000): string {
  return execFileSync("docker", args, {
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

const dockerAvailable =
  spawnSync("docker", ["version", "--format", "{{.Server.Version}}"], {
    stdio: "ignore",
  }).status === 0 && existsSync(path.join(root, "deploy", "Dockerfile"));

const reactorOf = (text: string) =>
  (JSON.parse(text) as { connect: { reactor: unknown } }).connect.reactor;

/** The file `path` of an image, without running its entrypoint. */
function fileOf(image: string, filePath: string): string {
  return docker(["run", "--rm", "--entrypoint", "cat", image, filePath]);
}

async function waitFor(check: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (check()) return true;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}

const get = (container: string, port: number, urlPath: string) =>
  docker([
    "exec",
    container,
    "node",
    "-e",
    `fetch("http://127.0.0.1:${port}${urlPath}").then(async (r) => console.log(JSON.stringify({ status: r.status, body: await r.text() })), () => console.log(JSON.stringify({ status: 0, body: "" })))`,
  ]);

function started(name: string, args: string[]): string {
  const id = docker(["run", "-d", "--name", name, ...args]).trim();
  containers.push(name);
  return id;
}

describe.skipIf(!dockerAvailable)("the hosted images", () => {
  beforeAll(() => {
    if (prebuilt) return;
    for (const target of images) {
      docker(
        [
          "build",
          "-f",
          "deploy/Dockerfile",
          "--target",
          target,
          "-t",
          tag(target),
          root,
        ],
        90 * 60_000,
      );
    }
  }, 270 * 60_000);

  afterAll(() => {
    for (const name of containers) {
      spawnSync("docker", ["rm", "-f", "-v", name], { stdio: "ignore" });
    }
    for (const network of networks) {
      spawnSync("docker", ["network", "rm", network], { stdio: "ignore" });
    }
    if (prebuilt) return;
    for (const target of images) {
      spawnSync("docker", ["rmi", "-f", tag(target)], { stdio: "ignore" });
    }
  }, 10 * 60_000);

  // AC 14-3
  it("carry the connect.reactor block of the desktop build in the Switchboard's host and the Connect build", () => {
    const desktop = reactorOf(
      fileOf(
        tag("build"),
        "/app/.ph/connect-build/dist/powerhouse.config.json",
      ),
    );
    const switchboardConfig = reactorOf(
      fileOf(tag("switchboard"), "/app/powerhouse.config.json"),
    );
    const hostProtocol = JSON.parse(
      docker([
        "run",
        "--rm",
        "--entrypoint",
        "node",
        tag("switchboard"),
        "--input-type=module",
        "-e",
        "const host = (await import('/app/hosts/switchboard/host.js')).default; console.log(JSON.stringify(host.reactor.protocol));",
      ]),
    ) as unknown;
    const connectConfig = reactorOf(
      fileOf(tag("connect"), "/site/powerhouse.config.json"),
    );

    expect(desktop).toMatchObject({ featureFlags: { authEnforcement: true } });
    expect(switchboardConfig).toEqual(desktop);
    expect(hostProtocol).toEqual(desktop);
    expect(connectConfig).toEqual(desktop);
  }, 120_000);

  // AC 15-5
  it("serves the Connect image's merged config and a home.json, and the desktop build has no home.json", () => {
    const name = `tl-connect-${process.pid}`;
    started(name, [
      "-e",
      `PH_CONNECT_CONFIG_JSON=${JSON.stringify({ connect: { renown: { url: "https://renown.example" }, app: { logLevel: "debug" } } })}`,
      "-e",
      "TICKET_LANDIA_HOME_URL=https://home.example/",
      tag("connect"),
    ]);
    let answered: { status: number; body: string } = { status: 0, body: "" };
    const up = () => {
      answered = JSON.parse(
        get(name, 8080, "/powerhouse.config.json"),
      ) as typeof answered;
      return answered.status === 200;
    };
    return waitFor(up, 30_000).then((ok) => {
      expect(ok).toBe(true);
      const config = JSON.parse(answered.body) as {
        connect: {
          renown: { url: string; networkId: string };
          app: { logLevel: string };
        };
      };
      expect(config.connect.renown.url).toBe("https://renown.example");
      expect(config.connect.renown.networkId).toBe("eip155");
      expect(config.connect.app.logLevel).toBe("debug");
      const home = JSON.parse(get(name, 8080, "/home.json")) as {
        status: number;
        body: string;
      };
      expect(home.status).toBe(200);
      expect(JSON.parse(home.body)).toEqual({
        homeUrl: "https://home.example",
      });
      const desktopBuild = spawnSync(
        "docker",
        [
          "run",
          "--rm",
          "--entrypoint",
          "ls",
          tag("build"),
          "/app/.ph/connect-build/dist",
        ],
        { encoding: "utf8" },
      );
      expect(desktopBuild.stdout).toContain("powerhouse.config.json");
      expect(desktopBuild.stdout).not.toContain("home.json");
    });
  }, 120_000);

  it("start the Switchboard image against Postgres as a non-root user on a read-only file system", async () => {
    const suffix = String(process.pid);
    const network = `tl-images-${suffix}`;
    const database = `tl-images-pg-${suffix}`;
    const name = `tl-switchboard-${suffix}`;
    docker(["network", "create", network]);
    networks.push(network);
    started(database, [
      "--network",
      network,
      "-e",
      "POSTGRES_USER=images",
      "-e",
      "POSTGRES_PASSWORD=images",
      "postgres:16-alpine",
    ]);
    expect(
      await waitFor(
        () =>
          spawnSync("docker", [
            "exec",
            database,
            "pg_isready",
            "-h",
            "127.0.0.1",
            "-U",
            "images",
          ]).status === 0,
        60_000,
      ),
    ).toBe(true);
    for (const created of ["reactor", "readmodel"]) {
      docker([
        "exec",
        database,
        "psql",
        "-U",
        "images",
        "-d",
        "postgres",
        "-c",
        `create database ${created}`,
      ]);
    }
    const url = (db: string) =>
      `postgres://images:images@${database}:5432/${db}`;
    started(name, [
      "--network",
      network,
      "--read-only",
      "--tmpfs",
      "/tmp",
      "-e",
      `PH_REACTOR_DATABASE_URL=${url("reactor")}`,
      "-e",
      `DATABASE_URL=${url("readmodel")}`,
      "-e",
      "TICKET_LANDIA_ALLOWED_ORIGINS=https://app.images.test",
      tag("switchboard"),
    ]);
    const ready = await waitFor(() => {
      const state = docker([
        "inspect",
        "-f",
        "{{.State.Running}}",
        name,
      ]).trim();
      if (state !== "true")
        throw new Error(`the container stopped:
${docker(["logs", name])}`);
      return (
        (JSON.parse(get(name, 7879, "/ready")) as { status: number }).status ===
        200
      );
    }, 300_000);
    expect(ready).toBe(true);
    expect(docker(["exec", name, "id", "-u"]).trim()).not.toBe("0");
  }, 420_000);
});
