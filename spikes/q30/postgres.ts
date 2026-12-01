import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { startSwitchboard } from "@powerhousedao/switchboard/server";
import type { SwitchboardConfigInput } from "@powerhousedao/switchboard/config";
import { enableNativeTs } from "../../tests/harness/native-ts.js";
import {
  freshDataDir,
  projectFeatureFlags,
} from "../../tests/harness/switchboard/index.js";

export type Postgres = { url: string; stop(): void };

const IMAGE = "postgres:16-alpine";

/**
 * A throwaway Postgres in a container on a loopback port, from the image
 * already cached on this machine. Throws when Docker or the image is missing.
 */
export async function startPostgres(port: number): Promise<Postgres> {
  const name = `q30-postgres-${process.pid}`;
  execFileSync(
    "docker",
    [
      "run",
      "-d",
      "--rm",
      "--name",
      name,
      "--pull",
      "never",
      "-p",
      `127.0.0.1:${port}:5432`,
      "-e",
      "POSTGRES_PASSWORD=q30",
      "-e",
      "POSTGRES_DB=q30",
      IMAGE,
    ],
    { stdio: "pipe" },
  );
  const stop = () => {
    try {
      execFileSync("docker", ["stop", name], { stdio: "pipe" });
    } catch {
      // already gone
    }
  };
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      execFileSync(
        "docker",
        [
          "exec",
          name,
          "pg_isready",
          "-U",
          "postgres",
          "-d",
          "q30",
          "-h",
          "127.0.0.1",
        ],
        { stdio: "pipe" },
      );
      return { url: `postgres://postgres:q30@127.0.0.1:${port}/q30`, stop };
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  stop();
  throw new Error("Postgres didn't become ready within 60 s");
}

/**
 * The in-process Switchboard of tests/harness/switchboard with both stores
 * on `url`. The harness fixes its stores to PGlite, so this copies its
 * config and package loading with the one difference.
 */
export async function startPostgresSwitchboard(options: {
  url: string;
  renownUrl: string;
  package: { processors: string; subgraphs: string };
}) {
  enableNativeTs();
  const dataDir = freshDataDir("q30-postgres");
  const configFile = join(dataDir, "powerhouse.config.json");
  writeFileSync(configFile, "{}\n");
  const root = join(dataDir, "test-package");
  for (const [entry, source] of [
    ["processors", options.package.processors],
    ["subgraphs", options.package.subgraphs],
  ] as const) {
    const target = join(root, "dist/node", entry);
    mkdirSync(target, { recursive: true });
    writeFileSync(
      join(target, "index.mjs"),
      `export * from ${JSON.stringify(pathToFileURL(source).href)};\n`,
    );
  }
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "ticket-landia-test-package", type: "module" }),
  );
  const config: SwitchboardConfigInput = {
    logLevel: "error",
    configFile,
    server: { port: 0, host: "127.0.0.1" },
    storage: {
      userDataDir: dataDir,
      reactor: { url: options.url },
      readModel: { url: options.url },
    },
    protocol: { featureFlags: projectFeatureFlags() },
    auth: { enabled: false, renown: { url: options.renownUrl } },
    packages: { disableLocal: true, list: [root] },
    features: { mcp: false, workflows: false },
  };
  const handle = await startSwitchboard(config, { signalHandlers: false });
  const url = `http://127.0.0.1:${handle.port}`;
  return {
    url,
    graphqlUrl: `${url}/graphql`,
    async stop() {
      await handle.shutdown();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}
