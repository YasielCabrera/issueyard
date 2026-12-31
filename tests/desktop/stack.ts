// The `desktop` host in CI mode (spec 16): `ph run desktop` headless, with
// PH_USER_DATA_DIR at a fresh folder under .ph/ci-stacks/ and the ports the
// caller chooses. Tests and scripts start the stack only through this module.
//
//   node tests/desktop/stack.ts --switchboard-port 17879 --connect-port 16879
//
// builds once (skipped while the build is newer than the sources), starts the
// stack, prints its URLs, and stops it on Ctrl-C. `--no-build` skips the
// build, `--build-only` builds and exits, `--data-dir <dir>` reuses a data
// dir, `--keep` keeps the fresh data dir after the stack stops, `--keychain`
// lets the bootstrap use the OS keychain instead of its fallback file. It
// uses the real Renown; tests pass `renownUrl` to point at the double.
import { prepareConnectPackage } from "../../scripts/prepare-connect-package.ts";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const projectRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);
const phCli = path.join(projectRoot, "node_modules", ".bin", "ph-cli");

/** The ports the test suites start the stack on. */
export const switchboardPort = Number(
  process.env.ISSUEYARD_TEST_SWITCHBOARD_PORT ?? 17879,
);
export const connectPort = Number(
  process.env.ISSUEYARD_TEST_CONNECT_PORT ?? 16879,
);

export type StackOptions = {
  switchboardPort: number;
  connectPort: number;
  /** Defaults to a fresh folder from `freshDataDir`, removed at `stop`. */
  dataDir?: string;
  /** Path to an independently built release under test. */
  projectDirectory?: string;
  /** Keeps the fresh folder after `stop`. */
  keepDataDir?: boolean;
  /**
   * `file` hides the OS keychain from the bootstrap (the Secret Service on
   * Linux, the login keychain on macOS), so it uses its fallback file as a
   * Linux CI runner does. `system` uses the OS keychain.
   */
  secretStore?: "file" | "system";
  /**
   * The Renown double's URL. Both members read `RENOWN_URL` under `ph run`:
   * Connect's runner writes it into the served `connect.renown.url`, and the
   * Switchboard parses it into `auth.renown.url`. A production start sets
   * neither, so both keep `https://www.renown.id`.
   */
  renownUrl?: string;
  /** Added to the stack's environment; `undefined` removes a variable. */
  env?: Record<string, string | undefined>;
  readyTimeoutMs?: number;
  /** Called with each chunk the stack writes. */
  onOutput?: (chunk: string) => void;
};

export type DesktopStack = RunningHost & {
  switchboardUrl: string;
  connectUrl: string;
};

/** The start ended before the stack was ready. */
export class StackStartError extends Error {
  readonly exitCode: number | null;
  readonly output: string;
  constructor(message: string, exitCode: number | null, output: string) {
    super(message);
    this.exitCode = exitCode;
    this.output = output;
  }
}

/** A new, empty data dir under `.ph/ci-stacks/`, which git ignores. */
export function freshDataDir(label = "stack"): string {
  const dir = path.join(
    projectRoot,
    ".ph",
    "ci-stacks",
    `${label}-${Date.now()}-${randomBytes(3).toString("hex")}`,
  );
  mkdirSync(dir, { recursive: true });
  return dir;
}

const SOURCES = [
  "document-models",
  "editors",
  "hosts/connect",
  "hosts/switchboard",
  "packages/agent-client/src",
  "scripts/prepare-connect-package.ts",
  "style.css",
  "patches",
  "pnpm-workspace.yaml",
  "pnpm-lock.yaml",
  "processors",
  "subgraphs",
  "ui",
  "index.html",
  "index.ts",
  "powerhouse.config.json",
  "powerhouse.manifest.json",
  "package.json",
];
const STAMP = path.join(projectRoot, ".ph", "ci-stacks", "build-stamp");

function newestMtime(target: string): number {
  if (!existsSync(target)) return 0;
  const stat = statSync(target);
  if (!stat.isDirectory()) return stat.mtimeMs;
  let newest = stat.mtimeMs;
  for (const entry of readdirSync(target)) {
    newest = Math.max(newest, newestMtime(path.join(target, entry)));
  }
  return newest;
}

/** Whether a source changed since the last build that finished. */
export function buildIsStale(): boolean {
  if (
    !existsSync(STAMP) ||
    !existsSync(path.join(projectRoot, ".ph/connect-build/dist/index.html")) ||
    !existsSync(path.join(projectRoot, "dist/offline-assets.json"))
  )
    return true;
  const built = statSync(STAMP).mtimeMs;
  return SOURCES.some(
    (source) => newestMtime(path.join(projectRoot, source)) > built,
  );
}

function run(args: string[]): void {
  const result = spawnSync(phCli, args, {
    cwd: projectRoot,
    // Vitest sets NODE_ENV=test, which made the Connect build bundle React's
    // development JSX runtime against the production React of its vendor
    // chunks: every page then failed with "e.getOwner is not a function".
    env: { ...process.env, NODE_ENV: "production" },
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    // A build that stops making progress fails instead of blocking the
    // test worker, whose own timeouts can't run while spawnSync waits.
    timeout: 15 * 60_000,
    killSignal: "SIGKILL",
  });
  if (result.status !== 0) {
    throw new Error(
      `ph-cli ${args.join(" ")} exited ${result.status ?? result.signal ?? result.error}:\n${(result.stdout + result.stderr).slice(-4000)}`,
    );
  }
}

/**
 * `ph run connect build`, then `ph build`, in that order, because a Connect
 * build empties `dist/`. Skipped while the build is fresh, unless forced.
 */
export function buildDesktopStack(force = false): boolean {
  if (!force && !buildIsStale()) return false;
  rmSync(STAMP, { force: true });
  run(["run", "connect", "build"]);
  run(["build"]);
  prepareConnectPackage(projectRoot);
  mkdirSync(path.dirname(STAMP), { recursive: true });
  writeFileSync(STAMP, `${new Date().toISOString()}\n`);
  return true;
}

async function isReady(url: string): Promise<boolean> {
  try {
    return (await fetch(url, { signal: AbortSignal.timeout(2000) })).ok;
  } catch {
    return false;
  }
}

function waitForExit(child: ChildProcess): Promise<number | null> {
  if (child.exitCode !== null || child.signalCode !== null) {
    return Promise.resolve(child.exitCode);
  }
  return new Promise((resolve) => child.once("exit", (code) => resolve(code)));
}

export type RunningHost = {
  dataDir: string;
  /** Everything the process wrote to stdout and stderr so far. */
  log: () => string;
  /** Stops the process group and resolves with its exit code. */
  stop: () => Promise<number | null>;
};

/**
 * Runs `ph-cli run <args>` with PH_USER_DATA_DIR at `dataDir`, and resolves
 * once every URL in `readyUrls` answers 2xx. Rejects with a
 * `StackStartError`, carrying the output, when the process ends first.
 */
export async function startPhRun(
  spec: Omit<StackOptions, "switchboardPort" | "connectPort" | "renownUrl"> & {
    args: string[];
    readyUrls: string[];
  },
): Promise<RunningHost> {
  const dataDir = spec.dataDir ?? freshDataDir();
  const cleanUp = () => {
    if (spec.dataDir === undefined && !spec.keepDataDir) {
      rmSync(dataDir, { recursive: true, force: true });
    }
  };
  const env: NodeJS.ProcessEnv = { ...process.env, PH_USER_DATA_DIR: dataDir };
  if ((spec.secretStore ?? "file") === "file") {
    env.DBUS_SESSION_BUS_ADDRESS = "unix:path=/nonexistent";
    // macOS finds the default keychain through HOME; one without a keychain
    // makes the binding refuse ("A default keychain could not be found").
    if (process.platform === "darwin") {
      env.HOME = path.join(dataDir, "home");
      mkdirSync(env.HOME, { recursive: true });
    }
  }
  for (const [name, value] of Object.entries(spec.env ?? {})) {
    if (value === undefined) delete env[name];
    else env[name] = value;
  }
  const cwd = spec.projectDirectory ?? projectRoot;
  const child = spawn(
    path.join(cwd, "node_modules", ".bin", "ph-cli"),
    ["run", ...spec.args],
    {
      cwd,
      env,
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  const collect = (chunk: Buffer) => {
    output += chunk.toString();
    spec.onOutput?.(chunk.toString());
  };
  child.stdout.on("data", collect);
  child.stderr.on("data", collect);
  const exited = waitForExit(child);
  const state = { ended: false };
  void exited.then(() => (state.ended = true));

  // Signals the whole group. ESRCH means nothing of it is left.
  const signal = (name: NodeJS.Signals) => {
    if (child.pid === undefined) return;
    try {
      process.kill(-child.pid, name);
    } catch {
      // The group is gone.
    }
  };
  const stop = async () => {
    if (!state.ended) signal("SIGTERM");
    const killer = setTimeout(() => signal("SIGKILL"), 30_000);
    const code = await exited;
    clearTimeout(killer);
    // The leader can exit while a server it started still runs, holding
    // the ports and this process's pipes, which keeps a test worker alive
    // after its last test. Nothing of the group may outlive the stop.
    signal("SIGKILL");
    child.stdout.destroy();
    child.stderr.destroy();
    cleanUp();
    return code;
  };

  const deadline = Date.now() + (spec.readyTimeoutMs ?? 120_000);
  while (!state.ended) {
    const ready = await Promise.all(spec.readyUrls.map(isReady));
    if (ready.every(Boolean)) return { dataDir, log: () => output, stop };
    if (Date.now() > deadline) {
      await stop();
      throw new StackStartError(
        `ph run ${spec.args.join(" ")} was not ready in time`,
        null,
        output,
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  const code = await exited;
  cleanUp();
  throw new StackStartError(
    `ph run ${spec.args.join(" ")} exited with code ${code} before it was ready`,
    code,
    output,
  );
}

/**
 * Starts `ph run desktop` headless and resolves once the Switchboard's
 * `/ready` and Connect answer.
 */
export async function startDesktopStack(
  options: StackOptions,
): Promise<DesktopStack> {
  const switchboardUrl = `http://127.0.0.1:${options.switchboardPort}`;
  const connectUrl = `http://127.0.0.1:${options.connectPort}`;
  const host = await startPhRun({
    ...options,
    args: [
      "desktop",
      "--switchboard-port",
      String(options.switchboardPort),
      "--connect-port",
      String(options.connectPort),
    ],
    readyUrls: [`${switchboardUrl}/ready`, `${connectUrl}/`],
    env: {
      ISSUEYARD_CONNECT_PORT: String(options.connectPort),
      RENOWN_URL: options.renownUrl,
      ...options.env,
    },
  });
  return { ...host, switchboardUrl, connectUrl };
}

function argValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  if (args.includes("--build-only")) {
    console.log(
      buildDesktopStack() ? "built Connect and dist/" : "build is fresh",
    );
    process.exit(0);
  }
  const switchboardPort = Number(argValue(args, "--switchboard-port") ?? 17879);
  const connectPort = Number(argValue(args, "--connect-port") ?? 16879);
  if (!args.includes("--no-build") && buildDesktopStack()) {
    console.log("built Connect and dist/");
  }
  const dataDir = argValue(args, "--data-dir");
  const stack = await startDesktopStack({
    switchboardPort,
    connectPort,
    ...(dataDir ? { dataDir: path.resolve(dataDir) } : {}),
    keepDataDir: args.includes("--keep"),
    secretStore: args.includes("--keychain") ? "system" : "file",
    onOutput: (chunk) => process.stdout.write(chunk),
  }).catch((error: unknown) => {
    if (error instanceof StackStartError) console.error(error.message);
    throw error;
  });
  console.log(
    `switchboard ${stack.switchboardUrl}\nconnect     ${stack.connectUrl}\ndata dir    ${stack.dataDir}\nCtrl-C stops the stack.`,
  );
  const shutdown = () =>
    void stack.stop().then((code) => process.exit(code ?? 0));
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}
